// L06-access: access, `.foo`, `."foo"`, `.[e]` and slices `.[a:b]` on arrays, strings and null, each
// optional with a `?` straight after it. Its row is in DESIGN.md "Leaves". jq-1.8.2's behaviour, verified
// against the jq-1.8.2 binary: a missing object key reads null; a number key on an array truncates toward
// zero, wraps from the end when negative, and reads null out of range; an array key on an array reads the
// indices of that sub-array; an object key is a slice object `{start, end}`; a slice's start floors and its
// end ceils, an open (null) end is 0 or the length, and a bound that is neither a number nor null raises
// `Array/string slice indices must be integers` on an array or a string. An optional step drops only its
// own error: errors of the target, the key or the bounds still propagate.

import { JqError } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { dumpTrunc } from '../core/dump.js';
import { hasKey, isObject, objectOf, typeOf } from '../core/value.js';
import { parseTemplate } from './basics.js';

// ---------------------------------------------------------------------------
// Shared exports (DESIGN.md "Shared exports"): the value-level operations
// later leaves build on. `indexValue(value, key)` is jq's `.[key]` on one
// value; `sliceValue(value, from, to)` is jq's `.[from:to]`, `null` an open end.
// ---------------------------------------------------------------------------

/** `Cannot index <type> with <type> (<key>)`, jq's jv_get message. */
function cannotIndex(value, key) {
  return new JqError(`Cannot index ${typeOf(value)} with ${typeOf(key)} (${dumpTrunc(key)})`);
}

/** jq's `==` over JSON values, for the sub-array search of an array key. */
function valuesEqual(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => valuesEqual(item, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => hasKey(b, k) && valuesEqual(a[k], b[k]));
  }
  return false;
}

/** The start positions at which `key` occurs as a consecutive run in `value` (none for an empty key). */
function subarrayIndices(value, key) {
  if (key.length === 0) return [];
  const found = [];
  for (let i = 0; i + key.length <= value.length; i += 1) {
    if (key.every((item, j) => valuesEqual(item, value[i + j]))) found.push(i);
  }
  return found;
}

/** A slice bound as an index into a value of length `len`: floor for a start, ceil for an end, wrapped, clamped. */
function sliceBound(bound, fallback, len, isStart) {
  if (bound === null) return fallback;
  let at = isStart ? Math.floor(bound) : Math.ceil(bound);
  if (Number.isNaN(at)) at = 0;
  if (at < 0) at += len;
  if (at < 0) return 0;
  return at > len ? len : at;
}

/**
 * The slice of `value` between `from` and `to` (numbers, or `null` for an open end). `raw` is the object
 * a `Cannot index ... with object (...)` error quotes: the slice's own `{start, end}` object, or the
 * object key that was used as a slice. A missing bound (undefined, from an object key without it) is
 * neither a number nor null, so it fails the check below, as jq does.
 */
function sliceOn(value, from, to, raw) {
  if (value === null) return null;
  if (Array.isArray(value) || typeof value === 'string') {
    const ok = (bound) => bound === null || typeof bound === 'number';
    if (!ok(from) || !ok(to)) throw new JqError('Array/string slice indices must be integers');
    const len = Array.isArray(value) ? value.length : Array.from(value).length;
    const start = sliceBound(from, 0, len, true);
    const end = sliceBound(to, len, len, false);
    if (start >= end) return Array.isArray(value) ? [] : '';
    return Array.isArray(value) ? value.slice(start, end) : Array.from(value).slice(start, end).join('');
  }
  const quoted = raw === null ? objectOf([['start', from], ['end', to]]) : raw;
  throw new JqError(`Cannot index ${typeOf(value)} with object (${dumpTrunc(quoted)})`);
}

/** jq's `.[from:to]` on one value, `null` for an open end. */
export function sliceValue(value, from, to) {
  return sliceOn(value, from, to, null);
}

/** jq's `.[key]` on one value (an array key on an array gives the indices of that sub-array). */
export function indexValue(value, key) {
  if (typeof key === 'string') {
    if (isObject(value)) return hasKey(value, key) ? value[key] : null;
    if (value === null) return null;
    throw cannotIndex(value, key);
  }
  if (typeof key === 'number') {
    if (Array.isArray(value)) {
      let at = Math.trunc(key);
      if (Number.isNaN(at)) return null;
      if (at < 0) at += value.length;
      return at < 0 || at >= value.length ? null : value[at];
    }
    if (value === null) return null;
    throw cannotIndex(value, key);
  }
  if (Array.isArray(key)) {
    if (Array.isArray(value)) return subarrayIndices(value, key);
    throw cannotIndex(value, key);
  }
  if (isObject(key)) {
    const from = hasKey(key, 'start') ? key.start : undefined;
    const to = hasKey(key, 'end') ? key.end : undefined;
    return sliceOn(value, from, to, key);
  }
  throw cannotIndex(value, key);
}

// ---------------------------------------------------------------------------
// Parsing. A trailing `?` straight after the access belongs to the access
// (DESIGN.md "The parser", step 3) and sets `optional` on its node.
// ---------------------------------------------------------------------------

/** One optional `?` after an access, or false. */
function takeOptional(p) {
  return p.accept('?') !== null;
}

function indexNode(target, key, optional) {
  const node = { kind: 'Index', target, key };
  if (optional) node.optional = true;
  return node;
}

function sliceNode(target, from, to, optional) {
  const node = { kind: 'Slice', target, from, to };
  if (optional) node.optional = true;
  return node;
}

/** `.foo` at the start of a term: an Index of the identity on the literal field name. */
function parseFieldPrefix(p, token) {
  return indexNode({ kind: 'Identity' }, { kind: 'Literal', value: token.value }, takeOptional(p));
}

/** `.foo` after a term. */
function parseFieldPostfix(p, left, token) {
  return indexNode(left, { kind: 'Literal', value: token.value }, takeOptional(p));
}

/** `."s"` after a term (or after a bare `.`): the key is the string's Template, so interpolation works. */
function parseDotstring(p, left, token) {
  return indexNode(left, parseTemplate(p, token, (node) => node), takeOptional(p));
}

/**
 * `.[e]` or `.[a:b]` after a term. The key and the bounds are whole queries, so `.[1, 2]`, `.[1, 2:3]`
 * and `.[.a:.b]` all read as jq reads them; a `:` after the first query makes it a slice, and `.[ : ]`
 * (both ends open) does not compile, as in jq.
 */
function parseBracket(p, left) {
  let from = null;
  let to = null;
  let isSlice = false;
  if (p.at(':')) {
    isSlice = true;
    p.next();
    if (!p.at(']')) to = p.parseExpr(0);
  } else {
    from = p.parseExpr(0);
    if (p.at(':')) {
      isSlice = true;
      p.next();
      if (!p.at(']')) to = p.parseExpr(0);
    }
  }
  if (isSlice && from === null && to === null) p.fail('a slice needs at least one bound');
  p.expect(']');
  const optional = takeOptional(p);
  return isSlice ? sliceNode(left, from, to, optional) : indexNode(left, from, optional);
}

defineSyntax('prefix', 'field', parseFieldPrefix);
defineSyntax('postfix', 'field', parseFieldPostfix);
defineSyntax('postfix', '[', parseBracket);
defineSyntax('postfix', 'dotstring', parseDotstring);

// ---------------------------------------------------------------------------
// Evaluation. The key (or the start bound, then the end bound) runs on the
// term's input before the term, so its outputs are outermost and the term's
// fastest (DESIGN.md "Evaluation"). Only the access's own error is dropped
// by `optional`: an error of the target, the key or a bound propagates.
// ---------------------------------------------------------------------------

function* evaluateIndex(node, input, env) {
  for (const key of evaluate(node.key, input, env)) {
    for (const target of evaluate(node.target, input, env)) {
      try {
        yield indexValue(target, key);
      } catch (err) {
        if (node.optional && err instanceof JqError) continue;
        throw err;
      }
    }
  }
}

function* evaluateSlice(node, input, env) {
  // Each bound and the target are re-evaluated for every combination: an evaluator is a one-pass
  // generator, so a bound read once outside the loop would run dry after its first outer value.
  const froms = node.from === null ? [null] : evaluate(node.from, input, env);
  for (const from of froms) {
    const tos = node.to === null ? [null] : evaluate(node.to, input, env);
    for (const to of tos) {
      for (const target of evaluate(node.target, input, env)) {
        try {
          yield sliceValue(target, from, to);
        } catch (err) {
          if (node.optional && err instanceof JqError) continue;
          throw err;
        }
      }
    }
  }
}

defineNode('Index', evaluateIndex);
defineNode('Slice', evaluateSlice);
