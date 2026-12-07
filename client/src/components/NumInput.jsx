import { useState, useRef, useEffect } from 'react';
import { commitNumber } from '../utils/numInput';

// `allowEmpty`: a blank box is a real answer (onChange(null)) instead of snapping to 0 — for values
// that can be "not set yet", like an initiative nobody has rolled.
// `revertOnEmpty`: a blank box means "never mind" — the box shows `value` again and onChange is not
// called. For values the parent cannot store as empty (a creature's HP once it has one).
export default function NumInput({ value, onChange, min, max, style, onKeyDown, allowEmpty = false, revertOnEmpty = false, ...props }) {
  const [raw, setRaw] = useState(String(value ?? ''));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setRaw(String(value ?? '')); }, [value]);

  // The single parse/clamp path, shared by blur and Enter (commitNumber, utils/numInput.js).
  const commit = () => {
    const r = commitNumber(raw, { value, min, max, allowEmpty, revertOnEmpty });
    setRaw(r.raw);
    if (r.emit) onChange(r.value);
  };

  return (
    <input {...props} type="number" min={min} max={max} style={style}
      value={raw}
      onChange={e => setRaw(e.target.value)}
      onFocus={() => { focused.current = true; }}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={e => {
        // The value is only committed on blur, so Enter used to submit the enclosing
        // form with the PREVIOUS value (the parent's state had not been updated yet).
        // Commit here instead and swallow the implicit submit; the submit button (or Enter
        // in a text field) still submits, now with the committed value.
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
        if (onKeyDown) onKeyDown(e);
      }}
    />
  );
}
