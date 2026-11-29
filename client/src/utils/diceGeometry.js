// The dice as real polyhedra — shapes, numbering, and how a result is read off a die at rest.
// Pure math, no three.js / cannon: components/Dice3D.jsx builds its meshes, physics bodies and
// number labels from these definitions, and READS THE RESULT from them too.
//
// The rule this file exists to keep: **the number recorded is the number showing.** The old dice
// drew a d10 as a stretched d8 numbered 0-7 and then picked the result with Math.random(), so the
// face on screen and the roll history disagreed nine times out of ten.
//
// Vectors are [x, y, z]; quaternions are [x, y, z, w]; +Y is up.

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a) => Math.sqrt(dot(a, a));
const normalize = (a) => { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Rotate vector `v` by unit quaternion `q` ([x, y, z, w]). */
export function rotateVec(v, q) {
  const u = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
}

// ─── Corner coordinates ─────────────────────────────────────────────────────
// A die is defined by its corners alone; the faces are found from them (facesOf).

const PHI = (1 + Math.sqrt(5)) / 2;

/** Scale a corner list so the farthest corner is `radius` from the centre. */
function fit(verts, radius) {
  const r = Math.max(...verts.map(length));
  return verts.map(v => scale(v, radius / r));
}

const cyclic = (x, y, z) => [[x, y, z], [z, x, y], [y, z, x]];
const signs = (v) => {
  const out = [];
  for (const sx of v[0] ? [1, -1] : [1]) for (const sy of v[1] ? [1, -1] : [1]) for (const sz of v[2] ? [1, -1] : [1]) {
    out.push([v[0] * sx, v[1] * sy, v[2] * sz]);
  }
  return out;
};

const tetrahedron = () => fit([[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]], 0.6);
const cube = () => fit(signs([1, 1, 1]), 0.31 * Math.sqrt(3));           // 0.62 on an edge
const octahedron = () => fit(cyclic(1, 0, 0).flatMap(signs), 0.52);
const dodecahedron = () => fit([...signs([1, 1, 1]), ...cyclic(0, 1 / PHI, PHI).flatMap(signs)], 0.52);
const icosahedron = () => fit(cyclic(0, 1, PHI).flatMap(signs), 0.54);

/**
 * The d10: a pentagonal trapezohedron — two pointed ends and a zig-zag belt of ten corners, giving
 * ten kite-shaped faces. The belt's zig-zag height `e` is fixed by the pole height `h`: only at
 * e = h(1 - cos36°)/(1 + cos36°) are the kites flat.
 */
function trapezohedron() {
  const r = 0.5, h = 0.5;
  const c = Math.cos(Math.PI / 5);
  const e = h * (1 - c) / (1 + c);
  const verts = [[0, h, 0], [0, -h, 0]];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    verts.push([r * Math.cos(a), i % 2 === 0 ? e : -e, r * Math.sin(a)]);
  }
  return verts;
}

// ─── Faces from corners ─────────────────────────────────────────────────────

/**
 * The faces of a convex solid given only its corners: every plane through three corners that has
 * all the other corners on one side is a face; the corners lying in it, ordered counter-clockwise
 * seen from outside, are that face. (Brute force — at most 20 corners, done once per die type.)
 */
function facesOf(verts) {
  const EPS = 1e-6;
  const found = new Map();
  const n = verts.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    let normal = cross(sub(verts[j], verts[i]), sub(verts[k], verts[i]));
    if (length(normal) < EPS) continue;
    normal = normalize(normal);
    let d = dot(normal, verts[i]);
    if (d < 0) { normal = scale(normal, -1); d = -d; }   // the centre is the origin → outward
    if (verts.some(v => dot(normal, v) > d + EPS)) continue;
    const on = [];
    for (let m = 0; m < n; m++) if (Math.abs(dot(normal, verts[m]) - d) < EPS) on.push(m);
    const key = on.join(',');
    if (found.has(key)) continue;
    const center = scale(on.reduce((s, m) => add(s, verts[m]), [0, 0, 0]), 1 / on.length);
    // Order around the centre, counter-clockwise when looking at the face from outside.
    const ax = normalize(sub(verts[on[0]], center));
    const ay = cross(normal, ax);
    const angle = (m) => { const p = sub(verts[m], center); return Math.atan2(dot(p, ay), dot(p, ax)); };
    const indices = [...on].sort((a, b) => angle(a) - angle(b));
    found.set(key, { indices, normal, center });
  }
  return [...found.values()];
}

/** In-face direction from the face centre toward `point` — which way is "up" for a number there. */
const upToward = (face, point) => {
  const p = sub(point, face.center);
  return normalize(sub(p, scale(face.normal, dot(p, face.normal))));
};

// ─── Numbering ──────────────────────────────────────────────────────────────

/**
 * Numbers 1..N with opposite faces adding up to N + 1, as on every real d6/d8/d12/d20.
 * Pairs take 1, 2, 3… in face order; which side of a pair gets the low number alternates, so the
 * high numbers do not all end up on one half of the die.
 */
function numberOpposites(faces) {
  const n = faces.length;
  const values = new Array(n).fill(0);
  let low = 1;
  for (let i = 0; i < n; i++) {
    if (values[i]) continue;
    const opp = faces.findIndex((f, j) => j !== i && dot(f.normal, faces[i].normal) < -0.999);
    const high = n + 1 - low;
    const lowHere = low % 2 === 1;
    values[i] = lowHere ? low : high;
    if (opp >= 0) values[opp] = lowHere ? high : low;
    low++;
  }
  return values;
}

/** d10 digits 0-9: opposite faces add up to 9, odd digits around one point, even around the other. */
function numberD10(faces) {
  const digits = new Array(10).fill(-1);
  // Top-end faces in order around the die; real d10s scatter the digits rather than run 1-3-5-7-9.
  const top = faces.map((f, i) => ({ i, a: Math.atan2(f.center[2], f.center[0]) }))
    .filter(x => faces[x.i].normal[1] > 0).sort((p, q) => p.a - q.a);
  const ODD = [1, 7, 3, 9, 5];
  top.forEach((x, k) => {
    digits[x.i] = ODD[k];
    const opp = faces.findIndex(f => dot(f.normal, faces[x.i].normal) < -0.999);
    digits[opp] = 9 - ODD[k];
  });
  return digits;
}

// ─── Die definitions ────────────────────────────────────────────────────────

export const STANDARD_SIDES = [4, 6, 8, 10, 12, 20];

const face = (f, verts, value, label, up, extra = {}) => ({
  indices: f.indices, normal: f.normal, center: f.center, up,
  value, label, underline: false, ...extra,
});

/**
 * Bar under 6 and 9, as printed on real dice: a die lands any way up, and the two are each other
 * upside down. Every die past the d6 gets it — a d8 has no 9, but its 6 seen from the far side
 * still reads as one.
 */
function markSixNine(faces) {
  if (faces.length <= 6) return;
  for (const f of faces) f.underline = f.label === '6' || f.label === '9';
}

function buildD4() {
  const vertices = tetrahedron();
  const vertexValues = [1, 2, 3, 4];
  // A d4 never lands with a face up: it rests on one face with a corner pointing at the ceiling.
  // So the numbers live at the corners — each face shows the three corners it touches, each
  // number upright when its own corner is at the top — and the result is the top corner.
  const faces = facesOf(vertices).map(f => face(f, vertices, 0, '', upToward(f, vertices[f.indices[0]]), {
    corners: f.indices.map(vi => ({
      vertexIndex: vi,
      value: vertexValues[vi],
      label: String(vertexValues[vi]),
      position: add(f.center, scale(sub(vertices[vi], f.center), 0.5)),
      up: upToward(f, vertices[vi]),
    })),
  }));
  return { sides: 4, shape: 'd4', readBy: 'vertex', vertices, vertexValues, faces, labelSize: 0.32 };
}

function buildFaced(sides, shape, vertices, labelSize, valuesOf) {
  const raw = facesOf(vertices);
  const values = valuesOf(raw);
  const faces = raw.map((f, i) => face(f, vertices, values[i].value, values[i].label, upToward(f, vertices[f.indices[0]])));
  markSixNine(faces);
  return { sides, shape, readBy: 'face', vertices, faces, labelSize };
}

const plain = (numbers) => numbers.map(v => ({ value: v, label: String(v) }));

function buildD10Like(sides, labelOf) {
  const vertices = trapezohedron();
  const raw = facesOf(vertices);
  const digits = numberD10(raw);
  const faces = raw.map((f, i) => {
    // The number's top points at the die's pointed end, as printed on real d10s.
    const pole = vertices[f.normal[1] > 0 ? 0 : 1];
    const { value, label } = labelOf(digits[i]);
    // The kite's centroid sits toward its wide end; nudge the number toward the middle of the face.
    const center = add(f.center, scale(upToward(f, pole), -0.02));
    return face({ ...f, center }, vertices, value, label, upToward(f, pole));
  });
  markSixNine(faces);
  return { sides, shape: 'd10', readBy: 'face', vertices, faces, labelSize: 0.36 };
}

/** Repeat 1..n around a cube so each number is on the same count of faces (a fair d2 / d3). */
const repeated = (n) => (raw) => {
  const values = new Array(raw.length).fill(0);
  let next = 0;
  raw.forEach((f, i) => {
    if (values[i]) return;
    const v = (next++ % n) + 1;
    const opp = raw.findIndex((g, j) => j !== i && dot(g.normal, f.normal) < -0.999);
    values[i] = v;
    // d3: opposite faces match (1-1, 2-2, 3-3), as on real d3s. d2: opposite faces differ.
    if (opp >= 0) values[opp] = n === 2 ? 3 - v : v;
  });
  return plain(values);
};

function build(sides, rng) {
  switch (sides) {
    case 4: return buildD4();
    case 6: return buildFaced(6, 'd6', cube(), 0.52, (raw) => plain(numberOpposites(raw)));
    case 8: return buildFaced(8, 'd8', octahedron(), 0.44, (raw) => plain(numberOpposites(raw)));
    case 10: return buildD10Like(10, (d) => ({ value: d === 0 ? 10 : d, label: String(d) }));
    case 12: return buildFaced(12, 'd12', dodecahedron(), 0.42, (raw) => plain(numberOpposites(raw)));
    case 20: return buildFaced(20, 'd20', icosahedron(), 0.38, (raw) => plain(numberOpposites(raw)));
    // Sizes with no solid of their own, made the way real ones are: a cube or d10 with each
    // number repeated on equally many faces.
    case 2: return buildFaced(2, 'd6', cube(), 0.52, repeated(2));
    case 3: return buildFaced(3, 'd6', cube(), 0.52, repeated(3));
    case 5: return buildD10Like(5, (d) => ({ value: (d % 5) + 1, label: String((d % 5) + 1) }));
    default: {
      // No fair shape exists (d7, d30…). Roll it fairly up front and print that one number on
      // every face of a d20 body: still true that what you see is what is recorded.
      const n = Math.max(1, Math.floor(sides) || 1);
      const value = Math.min(n, Math.floor(rng() * n) + 1);
      const d20 = buildFaced(n, 'd20', icosahedron(), 0.38, (raw) => raw.map(() => ({ value, label: String(value) })));
      d20.faces.forEach(f => { f.underline = false; });
      return d20;
    }
  }
}

const CACHED = new Set([2, 3, 4, 5, 6, 8, 10, 12, 20]);
const cache = new Map();

/**
 * The definition of one physical die:
 *   { sides, shape, readBy: 'face'|'vertex', vertices, labelSize,
 *     faces: [{ indices, normal, center, up, value, label, underline, corners? }],
 *     vertexValues? }
 * `faces[].indices` are counter-clockwise seen from outside (what cannon-es wants).
 * Treat the result as read-only — standard dice are shared between rolls.
 */
export function getDieDef(sides, rng = Math.random) {
  if (!CACHED.has(sides)) return build(sides, rng);
  if (!cache.has(sides)) cache.set(sides, build(sides, rng));
  return cache.get(sides);
}

/**
 * The physical dice thrown for one requested die. Everything is a single die except the d100,
 * which is rolled the way it is at the table: a tens die (00-90) and a ones die (0-9).
 */
export function physicalDice(sides, rng = Math.random) {
  if (sides !== 100) return [getDieDef(sides, rng)];
  if (!cache.has('tens')) {
    cache.set('tens', buildD10Like(100, (d) => ({ value: d * 10, label: d === 0 ? '00' : String(d * 10) })));
    cache.set('ones', buildD10Like(10, (d) => ({ value: d, label: String(d) })));
  }
  return [cache.get('tens'), cache.get('ones')];
}

/** One result from the values its physical dice show. Percentile: tens + ones, and 00 + 0 = 100. */
export function combineParts(sides, values) {
  if (sides !== 100) return values[0];
  const sum = (values[0] || 0) + (values[1] || 0);
  return sum === 0 ? 100 : sum;
}

/**
 * Read a die at rest. `quaternion` is its orientation ([x, y, z, w]).
 *  - face dice: the face whose normal points most nearly straight up → { value, faceIndex }
 *  - d4: the corner that points most nearly straight up → { value, vertexIndex }
 */
export function readDie(def, quaternion) {
  if (def.readBy === 'vertex') {
    let best = 0, bestY = -Infinity;
    def.vertices.forEach((v, i) => { const y = rotateVec(v, quaternion)[1]; if (y > bestY) { bestY = y; best = i; } });
    return { value: def.vertexValues[best], vertexIndex: best, faceIndex: -1 };
  }
  let best = 0, bestY = -Infinity;
  def.faces.forEach((f, i) => { const y = rotateVec(f.normal, quaternion)[1]; if (y > bestY) { bestY = y; best = i; } });
  return { value: def.faces[best].value, faceIndex: best, vertexIndex: -1 };
}
