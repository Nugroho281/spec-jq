# L06-access

`.foo`, `."foo"`, `.[e]` and slices `.[a:b]` on arrays, strings and null, each
optional with a `?` straight after it. All semantics were verified against the
jq 1.8.2 binary.

## Parsing (`src/eval/access.js`)

- Prefix `field` (`.foo` at the start of a term) and postfix `field` build
  `Index {target, key: Literal "foo"}`; postfix `dotstring` builds an `Index`
  whose key is the string's `Template` node, so `."a\(1)"` interpolates.
  The target of the prefix form is `Identity`.
- Postfix `[` reads one whole query as the key, or two whole queries around a
  `:` as the bounds of a `Slice {target, from, to}`; `from`/`to` are `null`
  for an open end. `.[ : ]` (both ends open) is a compile error, as in jq.
  A `?` consumed straight after the access sets `optional: true`.
- The key/bounds are whole queries, so `.[1, 2]`, `.[1, 2:3]` and `.[.a:.b]`
  read as jq reads them.

## Evaluation

- `Index`: the key's outputs are outermost, the target's fastest (both run on
  the term's input). `Slice`: the start bound outermost, then the end bound,
  then the target. Each bound/target is re-evaluated per combination, because
  an evaluator is a one-pass generator.
- `optional` drops only the access's own error, per combination; errors of the
  target, the key or a bound propagate (e.g. `1 | .a.b?` still raises
  `Cannot index number with string ("a")`).

## `indexValue(value, key)` / `sliceValue(value, from, to)`

- String key: object field (missing reads `null`); `null` reads `null`;
  anything else raises `Cannot index <type> with string ("key")`.
- Number key: on an array, truncate toward zero, wrap negatives from the end,
  out of range reads `null`; on `null` reads `null`; otherwise
  `Cannot index <type> with number (<key>)`.
- Array key: on an array, the start indices of that sub-array (deep equality,
  `[]` gives `[]`); otherwise `Cannot index <type> with array (<key>)`.
- Object key: a slice object `{start, end}` — extra keys ignored, a missing
  `start`/`end` counts as a non-integer bound. Bool/`null` keys raise
  `Cannot index <type> with <type> (<key>)`. On `null`, string/number/object
  keys read `null`; bool/null/array keys raise.
- Slice: `null` reads `null` whatever the bounds. On an array or a string the
  bounds must be numbers or `null`, else
  `Array/string slice indices must be integers`; the start floors, the end
  ceils, an open end is 0 / the length, negatives wrap, out-of-range clamps,
  `from >= to` gives `[]`/`""`. Strings slice by code point. On any other
  type it raises `Cannot index <type> with object ({"start":<from>,"end":<to>})`
  quoting the raw bounds.
- Error messages are built with `dumpTrunc`, per DESIGN.md "Errors". Number
  literals keep their text only from wave 4 (L85 refines `Index` for that),
  so in waves 1–3 a key spelled `1.0` is quoted `(1)`.

## Testing

- `node tools/run.mjs --cases examples`: all 7 `L06-access` examples pass;
  444 cases, 12 outputs (5 at baseline), no previously-passing case regressed.
- Differential battery (outside the repo, `/tmp/diff-l06/`): 3,254
  filter+input cases against the jq 1.8.2 binary — 0 in-scope mismatches
  (the remaining differences all need unlanded leaves L08/L09/L12/L15, or
  are wave-4 literal spellings in messages). A direct unit battery over
  `indexValue`/`sliceValue`: 6,834 value/key/bound combinations, 0
  mismatches after normalising only literal-text number spellings.
