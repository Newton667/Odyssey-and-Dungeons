// NumInput's single parse/clamp step, kept pure so it can be tested without a DOM.
//
// commitNumber(raw, opts) → { raw, emit, value }:
//   raw   — what the box should show after the commit;
//   emit  — whether onChange should be called;
//   value — what to pass to onChange (a number, or null for an empty allowEmpty box).
// opts: { value (the current prop), min, max, allowEmpty, revertOnEmpty }.
//   allowEmpty    — a blank box is a real answer (null) instead of snapping to 0.
//   revertOnEmpty — a blank box means "never mind": show `value` again and emit nothing. For a box
//                   whose parent cannot store "empty" (a creature's HP once it has one).
// parseInt('0') is 0 (falsy) and must not fall through to `min`, or a 0 entry would snap to the
// minimum (e.g. -10 on a bonus box). Only NaN counts as "empty → 0".
export function commitNumber(raw, { value, min, max, allowEmpty = false, revertOnEmpty = false } = {}) {
  if (String(raw ?? '').trim() === '') {
    if (revertOnEmpty) return { raw: String(value ?? ''), emit: false, value };
    if (allowEmpty) return { raw: '', emit: true, value: null };
  }
  let v = parseInt(raw, 10);
  if (Number.isNaN(v)) v = 0;
  if (min != null) v = Math.max(min, v);
  if (max != null) v = Math.min(max, v);
  return { raw: String(v), emit: true, value: v };
}
