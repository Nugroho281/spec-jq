# L10-multiplicative

`*`, `/` and `%`: string repetition and division, object deep merge, and jq's
integer modulo. All semantics were verified against the jq 1.8.2 binary.

## `multiply(a, b)` — `a * b`

- number × number: the product.
- string × number, either way round: the string repeated `trunc(n)` times.
  A negative or NaN count gives `null`. A repetition whose result would pass
  2147483638 UTF-8 bytes raises `Repeat string result too long` (the binary's
  exact limit: 2147483638 bytes pass, 2147483639 raise; the empty string
  repeats to itself at any count).
- object × object: deep merge — the right object's keys win, except that two
  objects under one key merge in turn, at every depth. Arrays and scalars are
  replaced whole, never merged. Overwritten keys keep their first position.
- Every other pair raises `<a> and <b> cannot be multiplied`.

## `divide(a, b)` — `a / b`

- number ÷ number: the quotient. A divisor of zero (including `-0`) raises
  `<a> and <b> cannot be divided because the divisor is zero`, checked before
  any NaN propagation, as in jq.
- string ÷ string: split on the separator, keeping empty pieces. The empty
  text splits to `[]` (not `[""]`); an empty separator splits into code
  points.
- Every other pair raises `<a> and <b> cannot be divided`.

## `modulo(a, b)` — `a % b`

- Both operands are taken as integers the way jq takes them: clamped to the
  int64 range, then truncated toward zero (`5.9 % 2.1` is `5 % 2`; a value
  past the range saturates, so `1e20 % 7` is `9223372036854775807 % 7`).
  The result is the C remainder — its sign is the dividend's.
- A divisor whose integer is zero raises `<a> and <b> cannot be divided
  (remainder) because the divisor is zero`, quoting the original operands.
- A NaN on either side gives NaN. A non-number on either side raises
  `<a> and <b> cannot be divided (remainder)`.

## Testing

- `node tools/run.mjs --cases examples`: the 5 `L10-multiplicative` examples
  whose `needs` have all landed pass (the other 11 also need L08-collections,
  not yet landed); no previously passing case regressed.
- A differential battery against the jq 1.8.2 binary: 14,930 filter+input
  cases through `src/index.js` covering every type pair for all three
  operators, fractional/negative/huge repeat counts, the repetition byte
  limit, deep-merge nesting, split edge cases and integer-clamping modulo —
  no in-scope mismatches. (The only differences seen: number spellings inside
  error messages, which come from `src/core/dump.js` and are identical for
  the landed leaves, e.g. L09's `-`; and repetitions past V8's maximum string
  length, which no JavaScript implementation can build.)
