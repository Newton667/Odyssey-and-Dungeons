import { describe, it, expect } from 'vitest';
import { getDieDef, physicalDice, readDie, combineParts, rotateVec, STANDARD_SIDES } from './diceGeometry';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.sqrt(dot(a, a));
const UP = [0, 1, 0];

// The quaternion that turns unit vector `from` onto +Y.
function quatToUp(from) {
  const d = dot(from, UP);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) return [1, 0, 0, 0];
  const axis = [from[1] * UP[2] - from[2] * UP[1], from[2] * UP[0] - from[0] * UP[2], from[0] * UP[1] - from[1] * UP[0]];
  const q = [axis[0], axis[1], axis[2], 1 + d];
  const n = Math.sqrt(q[0] ** 2 + q[1] ** 2 + q[2] ** 2 + q[3] ** 2);
  return q.map(x => x / n);
}

const SHAPES = { 4: [4, 4, 3], 6: [8, 6, 4], 8: [6, 8, 3], 10: [12, 10, 4], 12: [20, 12, 5], 20: [12, 20, 3] };

describe('die shapes are the real polyhedra', () => {
  for (const [sides, [nVerts, nFaces, perFace]] of Object.entries(SHAPES)) {
    it(`d${sides}: ${nVerts} corners, ${nFaces} faces of ${perFace} corners each`, () => {
      const def = getDieDef(Number(sides));
      expect(def.vertices).toHaveLength(nVerts);
      expect(def.faces).toHaveLength(nFaces);
      for (const f of def.faces) expect(f.indices).toHaveLength(perFace);
    });
  }

  it('every face is flat, faces outward, and is wound counter-clockwise seen from outside', () => {
    for (const sides of STANDARD_SIDES) {
      const def = getDieDef(sides);
      for (const f of def.faces) {
        expect(len(f.normal)).toBeCloseTo(1, 6);
        expect(dot(f.normal, f.center)).toBeGreaterThan(0);           // outward
        const d0 = dot(f.normal, def.vertices[f.indices[0]]);
        for (const i of f.indices) expect(dot(f.normal, def.vertices[i])).toBeCloseTo(d0, 6); // planar
        // winding: (v1-v0) x (v2-v0) points along the normal
        const [a, b, c] = f.indices.map(i => def.vertices[i]);
        const e1 = sub(b, a), e2 = sub(c, a);
        const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        expect(dot(cross, f.normal)).toBeGreaterThan(0);
        // convex: no corner of the die lies outside this face's plane
        for (const v of def.vertices) expect(dot(f.normal, v)).toBeLessThanOrEqual(d0 + 1e-6);
      }
    }
  });

  it('the d10 is a ten-sided kite die, not a stretched d8: two long and two short edges per face', () => {
    const def = getDieDef(10);
    for (const f of def.faces) {
      const pts = f.indices.map(i => def.vertices[i]);
      const edges = pts.map((p, i) => len(sub(pts[(i + 1) % 4], p))).sort((a, b) => a - b);
      expect(edges[0]).toBeCloseTo(edges[1], 6);
      expect(edges[2]).toBeCloseTo(edges[3], 6);
      expect(edges[2]).toBeGreaterThan(edges[0] * 1.2);
    }
  });

  it('each face has a unit "up" direction lying in the face (so numbers sit square on it)', () => {
    for (const sides of STANDARD_SIDES) {
      for (const f of getDieDef(sides).faces) {
        expect(len(f.up)).toBeCloseTo(1, 6);
        expect(dot(f.up, f.normal)).toBeCloseTo(0, 6);
      }
    }
  });
});

describe('numbering follows real dice', () => {
  const opposite = (def, f) => def.faces.find(g => dot(g.normal, f.normal) < -0.999);

  it('d6, d8, d12, d20: each number once, opposite faces add up to sides + 1', () => {
    for (const sides of [6, 8, 12, 20]) {
      const def = getDieDef(sides);
      expect(def.faces.map(f => f.value).sort((a, b) => a - b)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
      for (const f of def.faces) expect(f.value + opposite(def, f).value).toBe(sides + 1);
    }
  });

  it('d10: shows 0-9 (0 counts as 10), opposite faces add up to 9, odds on one end and evens on the other', () => {
    const def = getDieDef(10);
    expect(def.faces.map(f => f.label).sort()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(def.faces.find(f => f.label === '0').value).toBe(10);
    for (const f of def.faces) expect(Number(f.label) + Number(opposite(def, f).label)).toBe(9);
    const topEnd = def.faces.filter(f => f.normal[1] > 0).map(f => Number(f.label) % 2);
    expect(new Set(topEnd).size).toBe(1);
  });

  it('6 and 9 are marked on every die past the d6, so they cannot be read upside down', () => {
    for (const sides of [8, 10, 12, 20]) {
      const def = getDieDef(sides);
      expect(def.faces.find(f => f.label === '6').underline).toBe(true);
      if (sides > 8) expect(def.faces.find(f => f.label === '9').underline).toBe(true);
      expect(def.faces.find(f => f.label === '8').underline).toBe(false);
    }
    expect(getDieDef(6).faces.find(f => f.label === '6').underline).toBe(false);
    // the tens die has no ambiguous pair: "60" upside down is "09", which is not one of its faces
    expect(physicalDice(100)[0].faces.some(f => f.underline)).toBe(false);
  });

  it('d4: a number at every corner, each face showing the three it touches', () => {
    const def = getDieDef(4);
    expect(def.readBy).toBe('vertex');
    expect(def.vertexValues.slice().sort()).toEqual([1, 2, 3, 4]);
    for (const f of def.faces) {
      expect(f.corners).toHaveLength(3);
      expect(f.corners.map(c => c.value).sort()).toEqual(f.indices.map(i => def.vertexValues[i]).sort());
      for (const c of f.corners) {
        expect(dot(c.up, f.normal)).toBeCloseTo(0, 6);                      // lies in the face
        expect(dot(sub(c.position, f.center), f.normal)).toBeCloseTo(0, 6);
      }
    }
  });
});

describe('readDie: the number recorded is the one facing up', () => {
  it('face dice: turning any face up reads that face', () => {
    for (const sides of [6, 8, 10, 12, 20]) {
      const def = getDieDef(sides);
      for (let i = 0; i < def.faces.length; i++) {
        const r = readDie(def, quatToUp(def.faces[i].normal));
        expect(r.faceIndex).toBe(i);
        expect(r.value).toBe(def.faces[i].value);
      }
    }
  });

  it('d4: reads the corner pointing up — the die rests on the opposite face', () => {
    const def = getDieDef(4);
    for (let v = 0; v < 4; v++) {
      const dir = def.vertices[v].map(x => x / len(def.vertices[v]));
      const r = readDie(def, quatToUp(dir));
      expect(r.vertexIndex).toBe(v);
      expect(r.value).toBe(def.vertexValues[v]);
    }
  });

  it('rotateVec agrees with a known quarter turn', () => {
    const s = Math.SQRT1_2;
    const v = rotateVec([1, 0, 0], [0, 0, s, s]); // 90° about Z: x → y
    expect(v[0]).toBeCloseTo(0, 6); expect(v[1]).toBeCloseTo(1, 6); expect(v[2]).toBeCloseTo(0, 6);
  });
});

describe('odd sizes and percentile dice', () => {
  it('d2, d3 and d5 are fair: every number appears on the same count of faces', () => {
    for (const [sides, faceCount] of [[2, 6], [3, 6], [5, 10]]) {
      const def = getDieDef(sides);
      expect(def.faces).toHaveLength(faceCount);
      const counts = {};
      for (const f of def.faces) counts[f.value] = (counts[f.value] || 0) + 1;
      expect(Object.keys(counts).map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: sides }, (_, i) => i + 1));
      expect(new Set(Object.values(counts)).size).toBe(1);
      for (const f of def.faces) expect(f.label).toBe(String(f.value));
    }
  });

  it('a size with no fair shape (d7) shows its pre-rolled result on every face', () => {
    const def = getDieDef(7, () => 0.5);
    expect(new Set(def.faces.map(f => f.value))).toEqual(new Set([4]));
    expect(getDieDef(7, () => 0).faces[0].value).toBe(1);
    expect(getDieDef(7, () => 0.9999).faces[0].value).toBe(7);
  });

  it('standard dice are cached; one-off dice are not', () => {
    expect(getDieDef(20)).toBe(getDieDef(20));
    expect(getDieDef(7, () => 0.1)).not.toBe(getDieDef(7, () => 0.9));
  });

  it('d100 is two ten-sided dice: tens (00-90) and ones (0-9)', () => {
    const parts = physicalDice(100);
    expect(parts).toHaveLength(2);
    expect(parts[0].faces.map(f => f.label).sort()).toEqual(['00', '10', '20', '30', '40', '50', '60', '70', '80', '90']);
    expect(parts[0].faces.find(f => f.label === '70').value).toBe(70);
    expect(parts[0].faces.find(f => f.label === '00').value).toBe(0);
    expect(parts[1].faces.map(f => f.label).sort()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(parts[1].faces.find(f => f.label === '0').value).toBe(0);
    expect(physicalDice(20)).toHaveLength(1);
  });

  it('combineParts: tens + ones, and 00 + 0 is 100', () => {
    expect(combineParts(100, [70, 3])).toBe(73);
    expect(combineParts(100, [0, 5])).toBe(5);
    expect(combineParts(100, [90, 9])).toBe(99);
    expect(combineParts(100, [0, 0])).toBe(100);
    expect(combineParts(100, [10, 0])).toBe(10);
    expect(combineParts(20, [17])).toBe(17);
  });

  it('every d100 result 1-100 is reachable exactly once', () => {
    const [tens, ones] = physicalDice(100);
    const seen = new Map();
    for (const t of tens.faces) for (const o of ones.faces) {
      const v = combineParts(100, [t.value, o.value]);
      seen.set(v, (seen.get(v) || 0) + 1);
    }
    expect(seen.size).toBe(100);
    expect([...seen.values()].every(n => n === 1)).toBe(true);
    expect(Math.min(...seen.keys())).toBe(1);
    expect(Math.max(...seen.keys())).toBe(100);
  });
});
