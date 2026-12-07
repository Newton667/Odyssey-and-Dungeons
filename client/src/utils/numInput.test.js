import { describe, it, expect } from 'vitest';
import { commitNumber } from './numInput';

describe('commitNumber', () => {
  it('parses and clamps', () => {
    expect(commitNumber('12', { min: 0, max: 10 })).toEqual({ raw: '10', emit: true, value: 10 });
    expect(commitNumber('-5', { min: 0 })).toEqual({ raw: '0', emit: true, value: 0 });
  });
  it('0 is a real value and does not snap to min', () => {
    expect(commitNumber('0', { min: -10, max: 10 })).toEqual({ raw: '0', emit: true, value: 0 });
  });
  it('an empty box without options becomes 0 (clamped)', () => {
    expect(commitNumber('', {})).toEqual({ raw: '0', emit: true, value: 0 });
    expect(commitNumber('  ', { min: 1 })).toEqual({ raw: '1', emit: true, value: 1 });
  });
  it('allowEmpty: an empty box emits null', () => {
    expect(commitNumber('', { allowEmpty: true, value: 7 })).toEqual({ raw: '', emit: true, value: null });
  });
  it('revertOnEmpty: an empty box shows the current value again and emits nothing', () => {
    expect(commitNumber('', { revertOnEmpty: true, allowEmpty: true, value: 7 })).toEqual({ raw: '7', emit: false, value: 7 });
    expect(commitNumber('', { revertOnEmpty: true, value: null })).toEqual({ raw: '', emit: false, value: null });
    expect(commitNumber('3', { revertOnEmpty: true, value: 7, min: 0 })).toEqual({ raw: '3', emit: true, value: 3 });
  });
});
