// L10-multiplicative: `*`, `/` and `%`, with string repetition, string division, object deep merge and jq's integer
// modulo. Its row is in DESIGN.md "Leaves". Every behaviour below was verified against the jq 1.8.2 binary.

import { JqError } from '../core/errors.js';
import { typeError2 } from '../core/messages.js';
import { defineOperator } from '../core/registry.js';
import { isObject, newObject } from '../core/value.js';

// The longest repetition `*` may build, in UTF-8 bytes: past it jq raises "Repeat string result too long"
// (2^31 - 10, measured against the binary: a result of 2147483638 bytes passes, 2147483639 raises).
const MAX_REPEAT_BYTES = 2147483638;

/** The number of bytes `text` takes in UTF-8, jq's own measure of a string. */
function utf8Length(text) {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** jq's `text * n` (either way round): `text` repeated trunc(n) times; a negative or NaN count gives null. */
function repeat(text, n) {
  if (Number.isNaN(n) || n < 0) return null;
  if (text === '') return '';
  const count = Math.trunc(n);
  if (utf8Length(text) * count > MAX_REPEAT_BYTES) {
    throw new JqError('Repeat string result too long');
  }
  return text.repeat(count);
}

/** jq's deep merge of two objects: `b`'s keys win, except that two objects under one key merge in turn. */
function deepMerge(a, b) {
  const out = newObject();
  for (const k of Object.keys(a)) out[k] = a[k];
  for (const k of Object.keys(b)) {
    out[k] = isObject(out[k]) && isObject(b[k]) ? deepMerge(out[k], b[k]) : b[k];
  }
  return out;
}

// multiply(a, b): jq's a * b.
export function multiply(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a * b;
  if (typeof a === 'string' && typeof b === 'number') return repeat(a, b);
  if (typeof a === 'number' && typeof b === 'string') return repeat(b, a);
  if (isObject(a) && isObject(b)) return deepMerge(a, b);
  throw typeError2(a, b, 'cannot be multiplied');
}

// divide(a, b): jq's a / b. A string divided by a string splits on it; the empty text splits to no pieces,
// and an empty separator splits into code points.
export function divide(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (b === 0) throw typeError2(a, b, 'cannot be divided because the divisor is zero');
    return a / b;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (a === '') return [];
    return b === '' ? Array.from(a) : a.split(b);
  }
  throw typeError2(a, b, 'cannot be divided');
}

const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;

/** jq's integer of a number for `%`: the double clamped to the int64 range, then truncated toward zero. */
function int64Of(x) {
  if (x >= 9223372036854775808) return INT64_MAX;
  if (x <= -9223372036854775808) return INT64_MIN;
  return BigInt(Math.trunc(x));
}

// modulo(a, b): jq's a % b, the C remainder of the two integers above (its sign is the dividend's);
// a NaN on either side gives NaN, as with jq.
export function modulo(a, b) {
  if (typeof a !== 'number' || typeof b !== 'number') {
    throw typeError2(a, b, 'cannot be divided (remainder)');
  }
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  const divisor = int64Of(b);
  if (divisor === 0n) {
    throw typeError2(a, b, 'cannot be divided (remainder) because the divisor is zero');
  }
  return Number(int64Of(a) % divisor);
}

defineOperator('*', multiply);
defineOperator('/', divide);
defineOperator('%', modulo);
