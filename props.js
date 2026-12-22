// Procedural New York City street props.
//
// Every export returns { solid?, metal?, glow? } of merged, non-indexed BufferGeometry with
// position, normal, uv and linear-rgb color. Units are metres, Y is up, the origin is on the
// ground at the base centre and the front faces +Z. Colours carry jitter, grime, rust and a
// small ray-cast ambient occlusion bake. UVs are planar and in metres, so a tiling detail map
// can be laid over any prop at one scale.

import * as THREE from 'three';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/* ------------------------------------------------------------------ */
/* Small maths                                                         */
/* ------------------------------------------------------------------ */

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Seeded random generator returning 0..1. */
function randomFrom(seed) {
  let s = (Math.floor(seed * 7919) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1. */
function noise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = smoothstep(0, 1, x - xi), v = smoothstep(0, 1, y - yi), w = smoothstep(0, 1, z - zi);
  const row = (j, k) => lerp(hash3(xi, yi + j, zi + k), hash3(xi + 1, yi + j, zi + k), u);
  return lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w);
}

/** sRGB hex to linear rgb triple. */
const C = (hex) => new THREE.Color(hex).toArray();

/** Placement matrix: position, then Euler rotation in degrees, then scale. */
function T(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * RAD, ry * RAD, rz * RAD)),
    new THREE.Vector3(s, s, s),
  );
}

/* ------------------------------------------------------------------ */
/* Mesh: a triangle soup with normals and face ids                     */
/* ------------------------------------------------------------------ */

class Mesh {
  constructor() {
    this.pos = []; // one [x,y,z] per corner
    this.nor = [];
    this.face = []; // one id per triangle; quads share an id so jitter covers both halves
    this.faceCount = 0;
    this.round = false; // curved surfaces get one jitter value instead of one per face
  }

  /** Winding follows the given normals. Without normals it is a, b, c counter-clockwise. */
  tri(a, b, c, na, nb, nc, face = this.faceCount++) {
    const g = cross(sub(b, a), sub(c, a));
    if (len(g) < 1e-9) return this;
    if (!na) {
      na = nb = nc = norm(g);
    } else if (dot(g, add(add(na, nb), nc)) < 0) {
      [b, c, nb, nc] = [c, b, nc, nb];
    }
    this.pos.push(a, b, c);
    this.nor.push(na, nb, nc);
    this.face.push(face);
    return this;
  }

  quad(a, b, c, d, na, nb, nc, nd) {
    const f = this.faceCount++;
    this.tri(a, b, c, na, nb, nc, f);
    return this.tri(a, c, d, na, nc, nd, f);
  }

  apply(m) {
    const n3 = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    this.pos = this.pos.map((p) => v.fromArray(p).applyMatrix4(m).toArray());
    this.nor = this.nor.map((n) => v.fromArray(n).applyMatrix3(n3).normalize().toArray());
    return this;
  }

  at(x, y, z) { return this.apply(T(x, y, z)); }
  turn(rx, ry = 0, rz = 0) { return this.apply(T(0, 0, 0, rx, ry, rz)); }
  size(x, y, z) { return this.apply(new THREE.Matrix4().makeScale(x, y, z)); }

  /** Appends another mesh. */
  join(other) {
    this.pos.push(...other.pos);
    this.nor.push(...other.nor);
    for (const f of other.face) this.face.push(f + this.faceCount);
    this.faceCount += other.faceCount;
    return this;
  }

  /** Appends a reversed copy, for thin open shells seen from both sides. */
  twoSided() {
    const back = new Mesh();
    for (let i = 0; i < this.pos.length; i += 3) {
      const [a, b, c] = this.pos.slice(i, i + 3);
      const [na, nb, nc] = this.nor.slice(i, i + 3).map((n) => mul(n, -1));
      back.tri(a, c, b, na, nc, nb, this.face[i / 3]);
    }
    back.faceCount = this.faceCount;
    return this.join(back);
  }

  /** Moves every point through fn, then rebuilds the normals. */
  warp(fn, crease = 60) {
    this.pos = this.pos.map((p) => fn(p));
    return this.shade(crease);
  }

  /** Recomputes normals, smoothing across edges flatter than `crease` degrees. */
  shade(crease) {
    const limit = Math.cos(crease * RAD);
    const key = (p) => p.map((v) => Math.round(v * 5e3)).join();
    const flat = [];
    const groups = new Map();
    for (let i = 0; i < this.pos.length; i += 3) {
      const [a, b, c] = this.pos.slice(i, i + 3);
      const g = cross(sub(b, a), sub(c, a));
      flat.push({ g, n: norm(g) });
      for (const p of [a, b, c]) {
        const k = key(p);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(i / 3);
      }
    }
    this.nor = this.pos.map((p, i) => {
      const own = flat[Math.floor(i / 3)];
      let sum = [0, 0, 0];
      for (const t of groups.get(key(p))) {
        if (dot(flat[t].n, own.n) >= limit) sum = add(sum, flat[t].g);
      }
      return len(sum) > 0 ? norm(sum) : own.n;
    });
    return this;
  }

  /** Tilts normals with noise so glossy plastic breaks its highlights up. */
  crumple(amount, scale) {
    this.nor = this.nor.map((n, i) => {
      const [x, y, z] = mul(this.pos[i], scale);
      const bump = [noise(x, y, z), noise(x + 31, y, z), noise(x, y + 57, z)];
      return norm(add(n, mul(sub(bump, [0.5, 0.5, 0.5]), amount * 2)));
    });
    return this;
  }
}

/* ------------------------------------------------------------------ */
/* Primitives. Boxes, cylinders and lathes stand on y = 0.             */
/* ------------------------------------------------------------------ */

/** One-sided rectangle facing +Z, centred on the origin. 2 triangles. */
function panel(w, h) {
  const n = [0, 0, 1];
  return new Mesh().quad(
    [-w / 2, -h / 2, 0], [w / 2, -h / 2, 0], [w / 2, h / 2, 0], [-w / 2, h / 2, 0], n, n, n, n,
  );
}

/** One-sided disc facing +Z. */
const disc = (r, seg) => lathe([[r, 0], [0, 0]], seg).turn(90);

/**
 * Box with chamfered edges. Chamfer normals blend from face to face, so the bevel shades as a
 * rounded edge. 44 triangles, or 30 with `open` (no underside, for boxes that sit on something).
 */
function chamferBox(w, h, d, c = 0.01, { open = false } = {}) {
  const m = new Mesh();
  const half = [w / 2, h / 2, d / 2];
  // Corner point lying on the face of `axis`.
  const corner = (axis, s) => half.map((e, i) => {
    const keepsEdge = i === axis || (open && i === 1 && s[1] < 0);
    return s[i] * (keepsEdge ? e : e - c) + (i === 1 ? h / 2 : 0);
  });
  const axisNormal = (axis, s) => [0, 1, 2].map((i) => (i === axis ? s[i] : 0));
  const signs = [-1, 1];
  const setSigns = (a, sa, b, sb, e, se) => {
    const s = [0, 0, 0];
    s[a] = sa; s[b] = sb; s[e] = se;
    return s;
  };
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, e = (a + 2) % 3;
    for (const sa of signs) {
      if (!(open && a === 1 && sa < 0)) {
        const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => corner(a, setSigns(a, sa, b, u, e, v)));
        const n = axisNormal(a, setSigns(a, sa, b, 1, e, 1));
        m.quad(...pts, n, n, n, n);
      }
      for (const sb of signs) {
        if (open && ((a === 1 && sa < 0) || (b === 1 && sb < 0))) continue;
        const s0 = setSigns(a, sa, b, sb, e, -1), s1 = setSigns(a, sa, b, sb, e, 1);
        const na = axisNormal(a, s0), nb = axisNormal(b, s0);
        m.quad(corner(a, s0), corner(a, s1), corner(b, s1), corner(b, s0), na, na, nb, nb);
      }
    }
  }
  for (const x of signs) for (const y of signs) for (const z of signs) {
    if (open && y < 0) continue;
    const s = [x, y, z];
    m.tri(corner(0, s), corner(1, s), corner(2, s), axisNormal(0, s), axisNormal(1, s), axisNormal(2, s));
  }
  return m;
}

/** Straight square-section bar from a to b. 12 triangles, or 8 without caps. */
function beam(a, b, w, h = w, caps = true) {
  const dir = norm(sub(b, a));
  const hint = Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
  const side = norm(cross(hint, dir));
  const up = cross(dir, side);
  const ring = (p) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(
    ([u, v]) => add(p, add(mul(side, (u * w) / 2), mul(up, (v * h) / 2))),
  );
  const A = ring(a), B = ring(b);
  const normals = [mul(up, -1), side, up, mul(side, -1)];
  const m = new Mesh();
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, n = normals[i];
    m.quad(A[i], A[j], B[j], B[i], n, n, n, n);
  }
  if (caps) {
    const n = mul(dir, -1);
    m.quad(...A, n, n, n, n);
    m.quad(...B, dir, dir, dir, dir);
  }
  return m;
}

/** Plain box standing on y = 0. 12 triangles. */
const box = (w, h, d) => beam([-w / 2, h / 2, 0], [w / 2, h / 2, 0], d, h);

/**
 * Round tube along points. `radius` is a number or one value per point; a zero radius closes the
 * end to a tip. 2 * sides triangles per span.
 */
function tube(points, radius, sides = 6, { caps = false, flat = false, spin = 0 } = {}) {
  const m = new Mesh();
  m.round = !flat;
  const last = points.length - 1;
  const rAt = (i) => (Array.isArray(radius) ? radius[i] : radius);
  const tangent = (i) => norm(sub(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)]));
  let t = tangent(0);
  let u = norm(cross(Math.abs(t[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], t));
  const rings = points.map((p, i) => {
    t = tangent(i);
    u = norm(sub(u, mul(t, dot(u, t)))); // carry the frame along without twisting
    const v = cross(t, u);
    const spoke = (a) => add(mul(u, Math.cos(a)), mul(v, Math.sin(a)));
    const angle = (k) => spin + (k / sides) * TAU;
    return {
      p, t,
      pts: Array.from({ length: sides + 1 }, (_, k) => add(p, mul(spoke(angle(k % sides)), rAt(i)))),
      nor: Array.from({ length: sides + 1 }, (_, k) => spoke(angle(k % sides))),
      mid: Array.from({ length: sides }, (_, k) => spoke(angle(k + 0.5))),
    };
  });
  for (let i = 0; i < last; i++) {
    const A = rings[i], B = rings[i + 1];
    for (let k = 0; k < sides; k++) {
      const n = flat ? [A.mid[k], A.mid[k], B.mid[k], B.mid[k]]
        : [A.nor[k], A.nor[k + 1], B.nor[k + 1], B.nor[k]];
      m.quad(A.pts[k], A.pts[k + 1], B.pts[k + 1], B.pts[k], ...n);
    }
  }
  if (caps) {
    for (const [ring, s] of [[rings[0], -1], [rings[last], 1]]) {
      const n = mul(ring.t, s);
      for (let k = 1; k < sides - 1; k++) m.tri(ring.pts[0], ring.pts[k], ring.pts[k + 1], n, n, n);
    }
  }
  return m;
}

/**
 * Surface of revolution around Y. `profile` is [radius, y] listed bottom to top along the outside;
 * listed the other way it makes an inside surface. `flat` gives a faceted polygon column.
 */
function lathe(profile, seg, { flat = false, start = 0, arc = TAU, crease = 40 } = {}) {
  const m = new Mesh();
  m.round = !flat;
  const slopes = profile.slice(1).map(([r, y], i) => {
    const dr = r - profile[i][0], dy = y - profile[i][1], l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l];
  });
  const blend = (i, j) => {
    const a = slopes[i], b = slopes[j];
    if (!b || a[0] * b[0] + a[1] * b[1] < Math.cos(crease * RAD)) return a;
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]);
    return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
  };
  const point = ([r, y], a) => [r * Math.sin(a), y, r * Math.cos(a)];
  for (let i = 0; i < slopes.length; i++) {
    const lo = blend(i, i - 1), hi = blend(i, i + 1);
    for (let k = 0; k < seg; k++) {
      const a0 = start + (k / seg) * arc, a1 = start + ((k + 1) / seg) * arc;
      const am = (a0 + a1) / 2;
      const [n0, n1] = flat ? [am, am] : [a0, a1];
      m.quad(
        point(profile[i], a0), point(profile[i], a1), point(profile[i + 1], a1), point(profile[i + 1], a0),
        point(lo, n0), point(lo, n1), point(hi, n1), point(hi, n0),
      );
    }
  }
  return m;
}

/** Cylinder or cone frustum standing on y = 0. */
function cylinder(r0, r1, h, seg, { top = true, bottom = false, ...options } = {}) {
  const profile = [[r0, 0], [r1, h]];
  if (bottom) profile.unshift([0, 0]);
  if (top) profile.push([0, h]);
  return lathe(profile, seg, options);
}

/** Skin over a list of closed point rings. */
function loft(rings, { crease = 40, caps = false } = {}) {
  const m = new Mesh();
  m.round = crease > 30;
  const centre = (ring) => mul(ring.reduce(add), 1 / ring.length);
  const count = rings[0].length;
  const probe = cross(sub(rings[0][1], rings[0][0]), sub(rings[1][0], rings[0][0]));
  const outward = dot(probe, sub(mul(add(rings[0][0], rings[0][1]), 0.5), centre(rings[0]))) > 0;
  const face = (a, b, c, d) => (outward ? m.quad(a, b, c, d) : m.quad(d, c, b, a));
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < count; k++) {
      const j = (k + 1) % count;
      face(rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]);
    }
  }
  if (caps) {
    const axis = norm(sub(centre(rings[rings.length - 1]), centre(rings[0])));
    for (const [ring, n] of [[rings[0], mul(axis, -1)], [rings[rings.length - 1], axis]]) {
      for (let k = 1; k < count - 1; k++) m.tri(ring[0], ring[k], ring[k + 1], n, n, n);
    }
  }
  return m.shade(crease);
}

/** Extrudes a counter-clockwise XY outline along Z, centred, with optional rounded-looking bevel. */
function extrude(outline, depth, { bevel = 0, crease = 40 } = {}) {
  const m = new Mesh();
  const n = outline.length;
  const edge = outline.map((p, i) => {
    const q = outline[(i + 1) % n];
    return norm([q[1] - p[1], p[0] - q[0], 0]);
  });
  const meet = (i, j) => (dot(edge[i], edge[j]) > Math.cos(crease * RAD) ? norm(add(edge[i], edge[j])) : edge[i]);
  const inset = outline.map((p, i) => {
    const a = edge[(i + n - 1) % n], b = edge[i];
    const k = bevel / Math.max(0.3, 1 + dot(a, b));
    return [p[0] - (a[0] + b[0]) * k, p[1] - (a[1] + b[1]) * k];
  });
  const z = depth / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const na = meet(i, (i + n - 1) % n), nb = meet(i, j);
    const at = (list, k, zz) => [list[k][0], list[k][1], zz];
    m.quad(at(outline, i, -z + bevel), at(outline, j, -z + bevel), at(outline, j, z - bevel), at(outline, i, z - bevel), na, nb, nb, na);
    if (bevel) {
      for (const s of [1, -1]) {
        const cap = [0, 0, s];
        m.quad(at(outline, i, s * (z - bevel)), at(outline, j, s * (z - bevel)), at(inset, j, s * z), at(inset, i, s * z), na, nb, cap, cap);
      }
    }
  }
  const flat = inset.map(([x, y]) => new THREE.Vector2(x, y));
  const f = m.faceCount;
  m.faceCount += 2;
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    for (const s of [1, -1]) {
      const cap = [0, 0, s];
      const v = (k) => [inset[k][0], inset[k][1], s * z];
      m.tri(v(a), v(b), v(c), cap, cap, cap, s > 0 ? f : f + 1);
    }
  }
  return m;
}

/** Lumpy ball centred on the origin. */
function blob(r, seg, rings, amount, offset, crease = 60) {
  const profile = Array.from({ length: rings + 1 }, (_, i) => {
    const a = (i / rings) * Math.PI;
    return [i === 0 || i === rings ? 0 : r * Math.sin(a), -r * Math.cos(a)];
  });
  return lathe(profile, seg).warp((p) => {
    const q = mul(p, 1.7 / r);
    return mul(p, 1 + (noise(q[0] + offset, q[1], q[2] - offset) - 0.5) * 2 * amount);
  }, crease);
}

/** Letters as strokes on a 4 x 6 grid; each stroke is one flat quad facing +Z. */
const GLYPHS = {
  A: [[0, 0, 0, 5, 1, 6, 3, 6, 4, 5, 4, 0], [0, 2.6, 4, 2.6]],
  B: [[0, 0, 0, 6, 3.2, 6, 4, 5, 3.2, 3.1, 0, 3.1], [3.2, 3.1, 4, 2, 3.2, 0, 0, 0]],
  E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3.1, 3, 3.1]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  N: [[0, 0, 0, 6, 4, 0, 4, 6]],
  O: [[0, 0, 4, 0, 4, 6, 0, 6, 0, 0]],
  P: [[0, 0, 0, 6, 4, 6, 4, 2.8, 0, 2.8]],
  S: [[0, 0, 4, 0, 4, 3, 0, 3, 0, 6, 4, 6]],
  U: [[0, 6, 0, 0, 4, 0, 4, 6]],
  W: [[0, 6, 1, 0, 2, 4, 3, 0, 4, 6]],
  Y: [[0, 6, 2, 3, 4, 6], [2, 3, 2, 0]],
};

function strokeText(text, height, weight = 0.16) {
  const m = new Mesh();
  const u = height / 6, w = (height * weight) / 2, n = [0, 0, 1];
  const width = (text.length * 6 - 2) * u;
  [...text].forEach((letter, i) => {
    const ox = i * 6 * u - width / 2;
    for (const line of GLYPHS[letter] ?? []) {
      for (let k = 0; k + 3 < line.length; k += 2) {
        const a = [ox + line[k] * u, line[k + 1] * u - height / 2, 0];
        const b = [ox + line[k + 2] * u, line[k + 3] * u - height / 2, 0];
        const d = mul(norm(sub(b, a)), w), s = [-d[1], d[0], 0];
        m.quad(add(sub(a, d), s), sub(sub(a, d), s), sub(add(b, d), s), add(add(b, d), s), n, n, n, n);
      }
    }
  });
  return m;
}

/* ------------------------------------------------------------------ */
/* Prop: collects coloured meshes, then bakes grime, AO and UVs        */
/* ------------------------------------------------------------------ */

const RUST = C(0x6e3a1c);
const DIRT = [0.42, 0.38, 0.33];

class Prop {
  constructor(seed = 1) {
    this.rand = randomFrom(seed);
    this.shift = this.rand() * 90; // moves the noise so seeds differ
    this.parts = { solid: null, metal: null, glow: null };
    this.frame = new THREE.Matrix4();
  }

  /** Runs fn with everything it adds placed by matrix m. */
  within(m, fn) {
    const outer = this.frame;
    this.frame = outer.clone().multiply(m);
    fn();
    this.frame = outer;
  }

  /** Random number in a range. */
  range(a, b) { return lerp(a, b, this.rand()); }

  solid(mesh, color, options) { return this.push('solid', mesh, color, options); }
  metal(mesh, color, options) { return this.push('metal', mesh, color, { jitter: 0.05, ...options }); }
  glow(mesh, color, options) { return this.push('glow', mesh, color, { jitter: 0, mottle: 0, ...options }); }

  /**
   * jitter: brightness change per face. mottle: smooth blotches. rust: 0..1 coverage.
   * tint: optional (x, y, z) => multiplier, evaluated in the mesh's own coordinates.
   */
  push(part, mesh, color, { jitter = 0.08, mottle = 0.14, rust = 0, tint = null } = {}) {
    const target = (this.parts[part] ??= { pos: [], nor: [], col: [] });
    const whole = this.rand();
    const perFace = Array.from({ length: mesh.faceCount }, () => (mesh.round ? whole : this.rand()));
    const tints = tint ? mesh.pos.map((p) => tint(...p)) : null;
    mesh.apply(this.frame);
    mesh.pos.forEach((p, i) => {
      const [x, y, z] = [p[0] + this.shift, p[1], p[2]];
      const f = perFace[mesh.face[Math.floor(i / 3)]] - 0.5;
      const m = noise(x * 2.7, y * 2.7, z * 2.7) - 0.5;
      const level = (1 + f * 2 * jitter) * (1 + m * 2 * mottle) * (tints ? tints[i] : 1);
      let c = [color[0] * level * (1 + f * jitter * 0.5), color[1] * level, color[2] * level * (1 - f * jitter * 0.5)];
      if (rust) {
        const patch = noise(x * 6.1, y * 4.3, z * 6.1) + 0.25 * (1 - smoothstep(0, 1.2, p[1]));
        c = mix(c, mul(RUST, 0.6 + f * 0.5 + m), smoothstep(1.05 - rust, 1.35 - rust * 0.8, patch) * 0.85);
      }
      target.pos.push(p);
      target.nor.push(mesh.nor[i]);
      target.col.push(c);
    });
    return this;
  }

  /**
   * grime: how strongly the lowest `grimeHeight` metres darken. ground: whether a street or roof
   * lies at y = 0. aoRadius / aoStrength: reach in metres and depth of the occlusion bake.
   */
  build({ grime = 0.5, grimeHeight = 0.7, ground = true, aoRadius = 0.45, aoStrength = 0.7 } = {}) {
    const { solid, metal, glow } = this.parts;
    const lit = [solid, metal].filter(Boolean);
    const occluders = lit.flatMap((part) => trianglesOf(part.pos));
    for (const part of lit) {
      const ao = bakeOcclusion(part, occluders, aoRadius, ground);
      part.col = part.col.map((c, i) => {
        const [x, y, z] = part.pos[i];
        const patchy = 0.7 + 0.6 * noise(x * 3 + this.shift, y * 3, z * 3);
        const low = ground ? Math.min(1, grime * patchy) * (1 - smoothstep(0, grimeHeight, y)) : 0;
        const shade = 1 - aoStrength * (1 - ao[i]);
        return c.map((v, k) => Math.max(0, v * lerp(1, DIRT[k], low) * shade));
      });
    }
    const out = {};
    if (solid) out.solid = toGeometry(solid);
    if (metal) out.metal = toGeometry(metal);
    if (glow) out.glow = toGeometry(glow);
    return out;
  }
}

function toGeometry({ pos, nor, col }) {
  const uv = new Float32Array(pos.length * 2);
  for (let i = 0; i < pos.length; i += 3) {
    // Project along the triangle's main axis, in metres.
    const g = cross(sub(pos[i + 1], pos[i]), sub(pos[i + 2], pos[i])).map(Math.abs);
    const [u, v] = g[1] >= g[0] && g[1] >= g[2] ? [0, 2] : g[0] > g[2] ? [2, 1] : [0, 1];
    for (let k = i; k < i + 3; k++) {
      uv[k * 2] = pos[k][u];
      uv[k * 2 + 1] = pos[k][v];
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos.flat(), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor.flat(), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col.flat(), 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/* ---- ambient occlusion ---- */

function trianglesOf(pos) {
  const list = [];
  for (let i = 0; i < pos.length; i += 3) {
    const [a, b, c] = [pos[i], pos[i + 1], pos[i + 2]];
    const e1 = sub(b, a), e2 = sub(c, a);
    list.push({
      a, e1, e2, n: cross(e1, e2),
      min: a.map((_, k) => Math.min(a[k], b[k], c[k])),
      max: a.map((_, k) => Math.max(a[k], b[k], c[k])),
    });
  }
  return list;
}

/** Cosine-weighted hemisphere directions around +Z. */
const AO_RAYS = Array.from({ length: 12 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 12), a = i * 2.39996;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
});

/**
 * Distance to the front of a triangle, or Infinity. Back faces mean we are inside something.
 * Written out by component because this is the one hot loop in the file.
 */
function hitDistance(o, dx, dy, dz, t) {
  const { a, e1, e2, n } = t;
  if (dx * n[0] + dy * n[1] + dz * n[2] >= -1e-12) return Infinity;
  const px = dy * e2[2] - dz * e2[1], py = dz * e2[0] - dx * e2[2], pz = dx * e2[1] - dy * e2[0];
  const inv = 1 / (e1[0] * px + e1[1] * py + e1[2] * pz);
  const sx = o[0] - a[0], sy = o[1] - a[1], sz = o[2] - a[2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1[2] - sz * e1[1], qy = sz * e1[0] - sx * e1[2], qz = sx * e1[1] - sy * e1[0];
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return Infinity;
  const dist = (e2[0] * qx + e2[1] * qy + e2[2] * qz) * inv;
  return dist > 1e-4 ? dist : Infinity;
}

/** Whether a triangle's bounds come within `radius` of o and part of it lies in front of o. */
function inReach({ min, max, n, a }, o, radius) {
  return min[0] <= o[0] + radius && max[0] >= o[0] - radius
    && min[1] <= o[1] + radius && max[1] >= o[1] - radius
    && min[2] <= o[2] + radius && max[2] >= o[2] - radius
    && (o[0] - a[0]) * n[0] + (o[1] - a[1]) * n[1] + (o[2] - a[2]) * n[2] > 0;
}

/** Openness (0 = buried, 1 = free) per vertex, shared between corners with equal normals. */
function bakeOcclusion({ pos, nor }, occluders, radius, ground) {
  const keys = [], sums = new Map();
  for (let i = 0; i < pos.length; i++) {
    const base = i - (i % 3);
    const centre = mul(add(add(pos[base], pos[base + 1]), pos[base + 2]), 1 / 3);
    const inward = sub(centre, pos[i]);
    const step = Math.min(0.03, len(inward) * 0.2); // step off the corner so edges do not self-hit
    const n = nor[i];
    const o = add(add(pos[i], mul(norm(inward), step)), mul(n, 0.004));
    const near = occluders.filter((t) => inReach(t, o, radius));
    const u = norm(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n)), v = cross(n, u);
    let open = 0;
    for (const [rx, ry, rz] of AO_RAYS) {
      const dx = u[0] * rx + v[0] * ry + n[0] * rz;
      const dy = u[1] * rx + v[1] * ry + n[1] * rz;
      const dz = u[2] * rx + v[2] * ry + n[2] * rz;
      let hit = ground && dy < 0 && o[1] >= 0 ? o[1] / -dy : Infinity;
      for (const t of near) hit = Math.min(hit, hitDistance(o, dx, dy, dz, t));
      open += Math.min(1, hit / radius);
    }
    const key = [...pos[i].map((w) => Math.round(w * 2e3)), ...n.map((w) => Math.round(w * 20))].join();
    keys.push(key);
    const entry = sums.get(key) ?? [0, 0];
    sums.set(key, [entry[0] + open / AO_RAYS.length, entry[1] + 1]);
  }
  return keys.map((k) => sums.get(k)[0] / sums.get(k)[1]);
}

/* ------------------------------------------------------------------ */
/* Shared colours                                                      */
/* ------------------------------------------------------------------ */

const GALVANISED = C(0x8a8f90);
const STEEL = C(0xa3a7a8);
const DARK_STEEL = C(0x3c4043);
const BLACK_IRON = C(0x1d1f21);
const NEAR_BLACK = C(0x0b0c0d);
const SIGNAL_YELLOW = C(0xd09a16);
const PAPER = C(0xcfcabb);
const CONCRETE = C(0x8b877f);
const CARDBOARD = C(0x86643f);

/* ------------------------------------------------------------------ */
/* Lights and signals                                                  */
/* ------------------------------------------------------------------ */

/** Cobra-head street lamp. The lens hangs at about (0, 8.65, 2.5). */
export function lampPost(seed = 1) {
  const p = new Prop(seed);

  // Cast octagonal base with an access door and anchor bolts.
  p.metal(lathe([[0.25, 0], [0.25, 0.1], [0.205, 0.17], [0.19, 0.72], [0.15, 0.84], [0.122, 0.95]], 8,
    { flat: true, start: TAU / 16, crease: 20 }), GALVANISED, { rust: 0.28 });
  p.metal(chamferBox(0.13, 0.32, 0.03, 0.01, { open: true }).at(0, 0.28, 0.182), GALVANISED, { rust: 0.2 });
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    p.metal(cylinder(0.022, 0.022, 0.12, 5).at(x * 0.146, 0.07, z * 0.146), DARK_STEEL, { rust: 0.7 });
  }

  // Fluted shaft: octagon corners with a groove pressed into each face.
  const shaftRing = (y) => {
    const r = lerp(0.118, 0.06, (y - 0.95) / 7.55);
    return Array.from({ length: 16 }, (_, k) => {
      const a = (k / 16) * TAU + TAU / 16, rr = k % 2 ? r * 0.8 : r;
      return [rr * Math.sin(a), y, rr * Math.cos(a)];
    });
  };
  p.metal(loft([0.93, 2.2, 5, 8.5].map(shaftRing), { crease: 25 }), GALVANISED, { jitter: 0.03, rust: 0.2 });
  p.metal(lathe([[0.075, 8.46], [0.085, 8.5], [0.06, 8.56], [0.03, 8.62], [0, 8.66]], 8), GALVANISED);

  // Curved arm, lower brace and the clamps holding both to the shaft.
  p.metal(tube([[0, 7.75, 0], [0, 8.2, 0.42], [0, 8.52, 0.95], [0, 8.68, 1.5], [0, 8.74, 2.05]],
    [0.042, 0.04, 0.036, 0.032, 0.03], 7), GALVANISED);
  p.metal(tube([[0, 7.2, 0], [0, 7.62, 0.55], [0, 8.12, 0.95], [0, 8.6, 1.2]], 0.02, 5), GALVANISED);
  for (const y of [7.68, 7.14]) {
    p.metal(lathe([[0.078, y], [0.1, y + 0.02], [0.1, y + 0.13], [0.074, y + 0.15]], 8), DARK_STEEL, { rust: 0.3 });
  }

  // Lamp head: ellipses along Z, taller above than below.
  const headRing = ([z, w, top, bottom]) => Array.from({ length: 10 }, (_, k) => {
    const a = (k / 10) * TAU, s = Math.sin(a);
    return [w * Math.cos(a), 8.74 + s * (s > 0 ? top : bottom), z];
  });
  p.metal(loft([
    [1.95, 0.04, 0.04, 0.035], [2.1, 0.085, 0.075, 0.05], [2.32, 0.165, 0.12, 0.055],
    [2.66, 0.185, 0.115, 0.055], [2.86, 0.13, 0.075, 0.045], [2.95, 0.045, 0.03, 0.025],
  ].map(headRing), { crease: 50, caps: true }), C(0x9da2a3));
  p.metal(cylinder(0.04, 0.036, 0.08, 7).at(0, 8.84, 2.42), DARK_STEEL); // photocell
  p.metal(lathe([[0.15, -0.025], [0.162, 0]], 12).size(1, 1, 1.5).at(0, 8.692, 2.52), DARK_STEEL);
  p.glow(lathe([[0, -0.11], [0.085, -0.09], [0.148, -0.02]], 12).size(1, 1, 1.5).at(0, 8.692, 2.52), [3.0, 1.35, 0.42]);
  return p.build({ grimeHeight: 1 });
}

const LENS = { red: C(0x3a0a08), yellow: C(0x3a2806), green: C(0x07301f) };

/**
 * Mast-arm signal. The arm runs along +Z over the road, so the vehicle lenses face the traffic
 * along +X; pass facing = -1 for -X. The pedestrian signal faces +Z.
 * Extra fields: lamps (vehicle lenses) and pedestrian (dark display panel).
 */
export function trafficLight(facing = 1) {
  const p = new Prop(2);
  const side = facing < 0 ? -1 : 1;
  const lamps = [];

  p.metal(lathe([[0.21, 0], [0.21, 0.08], [0.17, 0.14], [0.155, 0.55], [0.115, 0.66]], 8,
    { flat: true, start: TAU / 16, crease: 20 }), GALVANISED, { rust: 0.45 });
  p.metal(lathe([[0.108, 0.6], [0.095, 2.4], [0.078, 6.15], [0.05, 6.22], [0, 6.24]], 10), GALVANISED, { rust: 0.2 });

  // Mast arm with guy rods to the pole top.
  const armY = (z) => 5.55 + 0.38 * Math.sin((z / 5) * Math.PI * 0.5);
  p.metal(tube([0, 1.2, 2.5, 3.8, 5].map((z) => [0, armY(z), z]), [0.066, 0.06, 0.053, 0.046, 0.04], 7, { caps: true }), GALVANISED);
  p.metal(tube([[0, 6.1, 0], [0, armY(2.3) + 0.05, 2.3]], 0.013, 4), DARK_STEEL);
  p.metal(tube([[0, 6.1, 0], [0, armY(4) + 0.04, 4]], 0.013, 4), DARK_STEEL);
  p.metal(lathe([[0.1, 5.4], [0.115, 5.42], [0.115, 5.68], [0.1, 5.7]], 8), DARK_STEEL);

  // Signal heads. In their own frame the lenses face +Z.
  for (const z of [2.55, 4.75]) {
    const top = armY(z) - 0.14;
    p.within(T(0, top - 1.02, z, 0, 90 * side, 0), () => {
      p.metal(tube([[0, 1.0, 0], [0, 1.2, 0]], 0.028, 6), DARK_STEEL);
      ['green', 'yellow', 'red'].forEach((color, i) => {
        const y = 0.17 + i * 0.34;
        p.solid(chamferBox(0.34, 0.336, 0.2, 0.022).at(0, y - 0.168, 0), SIGNAL_YELLOW, { jitter: 0.05 });
        p.solid(lathe([[0.122, 0], [0.075, 0.016], [0, 0.022]], 9).turn(90).at(0, y, 0.103), LENS[color], { mottle: 0 });
        p.solid(lathe([[0.138, 0], [0.13, 0.2]], 7, { start: TAU * 0.12, arc: TAU * 0.76 }).twoSided().turn(90).at(0, y, 0.1),
          mul(SIGNAL_YELLOW, 0.8));
        lamps.push({ x: side * 0.127, y: top - 1.02 + y, z, r: 0.12, color, nx: side, ny: 0, nz: 0 });
      });
    });
  }

  // Pedestrian signal, push button and a one-way arrow plate.
  p.metal(beam([0, 2.95, 0.08], [0, 2.95, 0.22], 0.05), DARK_STEEL);
  p.solid(chamferBox(0.44, 0.44, 0.2, 0.025).at(0, 2.7, 0.28), SIGNAL_YELLOW);
  p.solid(panel(0.36, 0.36).at(0, 2.92, 0.383), NEAR_BLACK, { mottle: 0 });
  for (const [a, b] of [[[-0.2, 3.13], [0.2, 3.13]], [[-0.2, 2.73], [-0.2, 3.13]], [[0.2, 2.73], [0.2, 3.13]]]) {
    p.solid(beam([...a, 0.44], [...b, 0.44], 0.12, 0.014), NEAR_BLACK);
  }
  p.solid(chamferBox(0.1, 0.17, 0.06, 0.012).at(0, 1.02, 0.13), SIGNAL_YELLOW);
  p.metal(cylinder(0.025, 0.02, 0.015, 7).turn(90).at(0, 1.1, 0.16), STEEL);
  p.solid(box(0.76, 0.27, 0.012).at(0.02, 3.45, 0.115), C(0x111315), { jitter: 0 });
  p.solid(panel(0.42, 0.06).at(-0.06, 3.585, 0.123), PAPER);
  p.solid(new Mesh().tri([0.13, 3.48, 0.123], [0.32, 3.585, 0.123], [0.13, 3.69, 0.123]), PAPER);

  return {
    ...p.build({ grimeHeight: 0.9, aoRadius: 0.3 }),
    lamps,
    pedestrian: { x: 0, y: 2.92, z: 0.39, w: 0.36, h: 0.36, nx: 0, ny: 0, nz: 1 },
  };
}

/* ------------------------------------------------------------------ */
/* Sidewalk furniture                                                  */
/* ------------------------------------------------------------------ */

export function hydrant(seed = 3) {
  const p = new Prop(seed);
  const black = C(0x202224), silver = C(0xb4b8b9);

  p.solid(lathe([
    [0.19, 0], [0.19, 0.045], [0.125, 0.06], [0.112, 0.3], [0.112, 0.42],
    [0.128, 0.5], [0.128, 0.64], [0.17, 0.66], [0.17, 0.7],
  ], 12), black, { rust: 0.3, jitter: 0.02 });
  p.metal(lathe([[0.17, 0.7], [0.165, 0.725], [0.13, 0.735], [0.118, 0.8], [0.075, 0.86], [0.035, 0.885]], 12), silver);
  p.metal(cylinder(0.034, 0.028, 0.06, 5, { flat: true }).at(0, 0.88, 0), silver);

  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * TAU;
    p.metal(box(0.026, 0.02, 0.026).at(0.15 * Math.sin(a), 0.727, 0.15 * Math.cos(a)), DARK_STEEL, { rust: 0.5 });
  }

  // Large pumper outlet in front, two hose outlets at the sides, each with a silver cap.
  const outlet = (angle, y, r, reach, seg) => p.within(T(0, y, 0, 0, angle, 0), () => {
    p.solid(lathe([[r * 0.88, 0.08], [r * 0.88, reach - 0.045], [r * 1.12, reach - 0.04]], seg).turn(90), black);
    p.metal(lathe([[r * 1.12, reach - 0.04], [r * 1.1, reach], [r * 0.6, reach + 0.018], [0, reach + 0.02]], seg).turn(90), silver);
    p.metal(cylinder(0.02, 0.017, 0.035, 5, { flat: true }).at(0, reach + 0.01, 0).turn(90), silver);
  });
  outlet(0, 0.53, 0.082, 0.2, 10);
  outlet(90, 0.57, 0.056, 0.2, 7);
  outlet(-90, 0.57, 0.056, 0.2, 7);
  for (const s of [-1, 1]) {
    p.metal(tube([[s * 0.19, 0.51, 0.02], [s * 0.17, 0.42, 0.05], [s * 0.115, 0.44, 0.05]], 0.006, 3), DARK_STEEL, { rust: 0.6 });
  }
  return p.build({ grimeHeight: 0.35, grime: 0.6, aoRadius: 0.18 });
}

export function trashCan(seed = 4) {
  const p = new Prop(seed);
  const green = C(0x2a6a47);
  const H = 0.88;
  const radius = (y) => lerp(0.235, 0.31, y / H);

  // Dark liner stands behind the wires, so the wires only need their outer faces.
  p.solid(lathe([[radius(0) - 0.018, 0.05], [radius(0.45) - 0.02, 0.45], [radius(H) - 0.018, H], [radius(H) - 0.045, H - 0.03], [0, H - 0.13]], 14), C(0x17191a), { mottle: 0.3 });
  p.metal(cylinder(0.24, 0.24, 0.05, 14, { top: false }), green, { rust: 0.5 });

  const wires = 20, twist = TAU / 7, spans = 3;
  const wireAt = (a, y) => [radius(y) * Math.sin(a), y, radius(y) * Math.cos(a)];
  for (const dir of [1, -1]) {
    const mesh = new Mesh();
    for (let i = 0; i < wires; i++) {
      for (let s = 0; s < spans; s++) {
        const [a0, a1] = [s, s + 1].map((k) => (i / wires) * TAU + dir * twist * (k / spans));
        const [y0, y1] = [s, s + 1].map((k) => 0.05 + (k / spans) * (H - 0.05));
        const n0 = [Math.sin(a0), -0.08, Math.cos(a0)], n1 = [Math.sin(a1), -0.08, Math.cos(a1)];
        const w = 0.046;
        mesh.quad(wireAt(a0, y0), wireAt(a0 + w, y0), wireAt(a1 + w, y1), wireAt(a1, y1), n0, n0, n1, n1);
      }
    }
    p.metal(mesh, green, { jitter: 0.12, rust: 0.35 });
  }
  for (const y of [0.05, 0.45]) {
    p.metal(lathe([[radius(y) + 0.001, y - 0.014], [radius(y) + 0.008, y], [radius(y) + 0.001, y + 0.014]], 14), green, { rust: 0.3 });
  }
  p.metal(lathe([[radius(H), H - 0.03], [radius(H) + 0.014, H - 0.015], [radius(H) + 0.012, H + 0.01], [radius(H) - 0.02, H + 0.01], [radius(H) - 0.022, H - 0.02]], 14), green);

  // Overflowing litter.
  const cup = (color) => {
    p.solid(cylinder(0.03, 0.042, 0.12, 7, { bottom: true, top: false }), color);
    p.solid(lathe([[0.045, 0.118], [0.045, 0.13], [0, 0.134]], 7), C(0xe4e0d6));
  };
  p.within(T(0.1, H - 0.05, 0.12, 40, 20, -35), () => cup(C(0xc9c2b2)));
  p.within(T(-0.13, H - 0.06, 0.1, 25, 0, 50), () => cup(C(0x7d2a20)));
  p.solid(blob(0.09, 6, 4, 0.5, 3, 20).at(-0.02, H - 0.05, 0.16), PAPER, { jitter: 0.2 });
  p.solid(blob(0.1, 6, 4, 0.5, 9, 20).at(-0.13, H - 0.04, -0.07), C(0xa9a08c), { jitter: 0.2 });
  p.solid(blob(0.13, 7, 4, 0.3, 14, 40).at(0.09, H - 0.07, -0.1), NEAR_BLACK);
  p.solid(box(0.31, 0.035, 0.3).turn(24, 35, 12).at(0.05, H - 0.03, -0.03), C(0xb99a70)); // pizza box
  p.solid(tube([[0.19, H - 0.1, 0.05], [0.24, H + 0.07, 0.07], [0.255, H + 0.12, 0.076]], [0.03, 0.028, 0.012], 6, { caps: true }), C(0x2d5d3a));
  return p.build({ grimeHeight: 0.4, aoRadius: 0.12 });
}

/** Pile of 4 to 7 tied garbage bags and one flattened cardboard box, about 2 m wide. */
export function trashBags(seed = 5) {
  const p = new Prop(seed);
  const count = 4 + Math.floor(p.rand() * 4);
  const stacked = count > 5 ? 2 : 1;
  const floorSpots = [[-0.52, 0.12], [0.14, 0.24], [0.68, 0.02], [-0.16, -0.4], [0.46, -0.46]];
  const topSpots = [[-0.2, -0.08], [0.36, -0.12]];
  const seg = Math.min(12, Math.floor(655 / count / 12));

  for (let i = 0; i < count; i++) {
    const onTop = i >= count - stacked;
    const [x, z] = onTop ? topSpots[i - (count - stacked)] : floorSpots[i];
    const s = p.range(0.88, 1.12) * (onTop ? 0.85 : 1);
    const offset = p.rand() * 50;
    const bag = lathe([[0, 0], [0.27, 0.015], [0.37, 0.15], [0.32, 0.34], [0.14, 0.47], [0.035, 0.535], [0.1, 0.64], [0, 0.6]], seg)
      .warp(([bx, by, bz]) => {
        const a = Math.atan2(bx, bz);
        const lump = 1 + 0.32 * (noise(bx * 5 + offset, by * 5, bz * 5) - 0.5) + 0.07 * Math.cos(a * 3 + offset) * smoothstep(0.05, 0.3, by);
        const lean = 0.18 * smoothstep(0.3, 0.64, by);
        return [bx * lump + lean * Math.cos(offset), by * (1 + 0.12 * Math.cos(a + offset)), bz * lump + lean * Math.sin(offset)];
      }, 55)
      .crumple(0.55, 9)
      .size(s, s * p.range(0.86, 1.05), s)
      .turn(onTop ? p.range(-14, 14) : 0, p.range(0, 360), onTop ? p.range(-14, 14) : 0)
      .at(x + p.range(-0.05, 0.05), onTop ? 0.4 : 0, z + p.range(-0.05, 0.05));
    p.metal(bag, p.rand() < 0.2 ? C(0x24272b) : C(0x121315), { mottle: 0.35 });
  }

  // Flattened box: two skins with a fold line, leaning on the pile's right side.
  p.within(T(1.2, 0.012, 0.12, 0, p.range(-14, 10), 21), () => {
    p.solid(box(0.03, 0.56, 0.72), CARDBOARD, { mottle: 0.4 });
    p.solid(panel(0.05, 0.56).turn(0, 90).at(0.0165, 0.28, 0), mul(CARDBOARD, 0.6)); // old tape
    p.solid(box(0.012, 0.2, 0.38).turn(0, 0, 14).at(0, 0.55, 0.17), mul(CARDBOARD, 0.85), { mottle: 0.4 });
  });
  return p.build({ grimeHeight: 0.25, grime: 0.35, aoRadius: 0.3, aoStrength: 0.8 });
}

export function newsBoxes(seed = 6) {
  const p = new Prop(seed);
  const paints = [C(0xa81f1a), C(0x1c4a9c), C(0xd9a514)];
  paints.forEach((paint, i) => {
    p.within(T((i - 1) * 0.6, 0, p.range(-0.04, 0.04), 0, p.range(-5, 5), 0), () => {
      p.metal(chamferBox(0.44, 0.045, 0.4, 0.012, { open: true }), DARK_STEEL, { rust: 0.6 });
      p.metal(beam([0, 0.03, 0], [0, 0.42, 0], 0.2, 0.2, false), DARK_STEEL, { rust: 0.45 });
      p.solid(chamferBox(0.5, 0.74, 0.42, 0.024).at(0, 0.4, 0), paint, { rust: 0.18 });

      // Door frame around a dark window with the day's paper behind it.
      const z = 0.212, frame = mul(paint, 0.72);
      p.solid(panel(0.4, 0.34).at(0, 0.88, z), C(0x0e1113));
      p.solid(beam([-0.215, 1.06, z], [0.215, 1.06, z], 0.026, 0.03), frame);
      p.solid(beam([-0.215, 0.7, z], [0.215, 0.7, z], 0.026, 0.03), frame);
      p.solid(beam([-0.205, 0.7, z], [-0.205, 1.06, z], 0.03, 0.026, false), frame);
      p.solid(beam([0.205, 0.7, z], [0.205, 1.06, z], 0.03, 0.026, false), frame);
      p.solid(panel(0.3, 0.29).at(-0.02, 0.862, z + 0.002), PAPER);
      p.solid(panel(0.26, 0.045).at(-0.02, 0.975, z + 0.004), C(0x1a1a1a));
      p.solid(panel(0.15, 0.13).at(-0.075, 0.87, z + 0.004), C(0x55585a), { mottle: 0.5 });
      for (let k = 0; k < 4; k++) p.solid(panel(0.085, 0.014).at(0.06, 0.925 - k * 0.032, z + 0.004), C(0x77746c));

      p.metal(tube([[-0.11, 0.63, 0.21], [-0.1, 0.63, 0.25], [0.1, 0.63, 0.25], [0.11, 0.63, 0.21]], 0.011, 4), STEEL);
      p.solid(panel(0.38, 0.12).at(0, 0.5, 0.2115), mix(paint, PAPER, 0.75)); // price card
      p.solid(panel(0.26, 0.03).at(-0.03, 0.51, 0.2135), mul(paint, 0.5));

      // Coin box on top.
      p.metal(chamferBox(0.17, 0.17, 0.2, 0.018, { open: true }).at(0.13, 1.14, 0.06), mix(paint, STEEL, 0.55));
      p.solid(panel(0.05, 0.007).at(0.13, 1.25, 0.1615), NEAR_BLACK);
      p.metal(cylinder(0.02, 0.02, 0.012, 6).turn(90).at(0.13, 1.19, 0.16), STEEL);
      p.solid(panel(0.11, 0.07).turn(0, 90, p.range(-12, 12)).at(0.2515, p.range(0.7, 0.95), 0.02), PAPER); // sticker
    });
  });
  return p.build({ grimeHeight: 0.6, aoRadius: 0.25 });
}

export function mailbox(seed = 7) {
  const p = new Prop(seed);
  const blue = C(0x1b3f86);
  const arc = (r, from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => {
    const a = lerp(from, to, i / steps) * RAD;
    return [r * Math.cos(a), 0.75 + r * Math.sin(a)];
  });

  // Side view outline (local X becomes -Z), extruded across the width.
  const across = (mesh) => mesh.turn(0, -90, 0); // local +X -> +Z
  p.solid(across(extrude([[-0.3, 0.17], [0.3, 0.17], ...arc(0.3, 0, 180, 12)], 0.56, { bevel: 0.022 })), blue, { rust: 0.12, jitter: 0.03 });

  // Pull-down hopper following the curve, with its handle.
  p.solid(across(extrude([...arc(0.318, 14, 74, 5), ...arc(0.29, 74, 14, 5)], 0.44)), mul(blue, 1.12), { jitter: 0.03 });
  const hy = 0.75 + 0.33 * Math.sin(26 * RAD), hz = 0.33 * Math.cos(26 * RAD);
  p.metal(tube([[-0.14, hy - 0.01, hz - 0.03], [-0.13, hy, hz + 0.025], [0.13, hy, hz + 0.025], [0.14, hy - 0.01, hz - 0.03]], 0.012, 5), STEEL);

  // Collection door, lock, schedule card and side panels.
  p.solid(chamferBox(0.42, 0.4, 0.024, 0.009, { open: true }).at(0, 0.24, 0.302), blue, { jitter: 0.03 });
  p.metal(cylinder(0.02, 0.018, 0.02, 7).turn(90).at(0.15, 0.5, 0.313), STEEL);
  p.solid(panel(0.17, 0.12).at(-0.07, 0.555, 0.3155), PAPER);
  for (let k = 0; k < 3; k++) p.solid(panel(0.13, 0.011).at(-0.07, 0.59 - k * 0.03, 0.3175), C(0x5a5f66));
  for (const s of [-1, 1]) {
    p.solid(panel(0.42, 0.1).turn(0, 90 * s, 0).at(s * 0.2815, 0.72, 0), PAPER, { mottle: 0.25 });
    p.solid(panel(0.42, 0.03).turn(0, 90 * s, 0).at(s * 0.2815, 0.64, 0), C(0x9c2a24), { mottle: 0.25 });
  }

  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    p.solid(beam([x * 0.225, 0, z * 0.24], [x * 0.225, 0.2, z * 0.24], 0.06, 0.06, false), blue, { rust: 0.6 });
    p.metal(box(0.1, 0.012, 0.1).at(x * 0.235, 0, z * 0.25), DARK_STEEL, { rust: 0.7 });
  }
  return p.build({ grimeHeight: 0.6, aoRadius: 0.25 });
}

/** Slatted park bench with iron hoop arms, 1.9 m long. */
export function bench(seed = 8) {
  const p = new Prop(seed);
  const wood = C(0x6f4c30);

  // Board running along X with its two upper long edges eased.
  const slat = (w, t, l) => extrude([
    [-w / 2, 0], [w / 2, 0], [w / 2, t - 0.01], [w / 2 - 0.012, t], [-w / 2 + 0.012, t], [-w / 2, t - 0.01],
  ], l, { crease: 60 }).turn(0, 90, 0);
  for (let i = 0; i < 5; i++) {
    p.solid(slat(0.082, 0.032, 1.9).turn(-3).at(0, 0.425 + i * 0.005, -0.17 + i * 0.096), wood, { jitter: 0.22, mottle: 0.3 });
  }
  for (let i = 0; i < 4; i++) {
    p.solid(slat(0.082, 0.028, 1.9).turn(76).at(0, 0.54 + i * 0.1, -0.225 - i * 0.026), wood, { jitter: 0.22, mottle: 0.3 });
  }

  const hoop = [[0.3, 0], [0.24, 0.2], [0.265, 0.42], [0.29, 0.56], [0.2, 0.655], [-0.02, 0.655], [-0.25, 0.62]];
  for (const x of [-0.8, 0, 0.8]) {
    const path = (x === 0 ? hoop.slice(0, 3) : hoop).map(([z, y]) => [x, y, z]);
    p.metal(tube(path, 0.02, 4, { spin: TAU / 8 }), BLACK_IRON, { rust: 0.3 });
    p.metal(tube([[x, 0, -0.36], [x, 0.4, -0.215], [x, 0.9, -0.345]], 0.02, 4, { spin: TAU / 8, caps: true }), BLACK_IRON, { rust: 0.3 });
    p.metal(beam([x, 0.4, 0.265], [x, 0.395, -0.21], 0.034, 0.034, false), BLACK_IRON, { rust: 0.3 });
  }
  return p.build({ grimeHeight: 0.35, aoRadius: 0.16 });
}

/** Bare honey-locust-like tree in an iron grate, wound with fairy lights. */
export function streetTree(seed = 9) {
  const p = new Prop(seed);
  const bark = C(0x54483d);
  const lights = new Mesh();

  // Lights spiral around a limb given as centre line and radii.
  const wind = (points, radii, spacing, from = 0) => {
    let angle = p.rand() * TAU, travelled = 0, next = from;
    for (let i = 0; i < points.length - 1; i++) {
      const step = sub(points[i + 1], points[i]), l = len(step), dir = norm(step);
      const u = norm(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(dir, u);
      while (next < travelled + l) {
        const t = (next - travelled) / l, r = lerp(radii[i], radii[i + 1], t) + 0.012;
        const at = add(add(points[i], mul(step, t)), add(mul(u, r * Math.cos(angle)), mul(v, r * Math.sin(angle))));
        const bulb = new Mesh(), s = 0.018; // tetrahedron, turned at random
        const q = [[s, s, s], [s, -s, -s], [-s, s, -s], [-s, -s, s]];
        bulb.tri(q[0], q[1], q[2]).tri(q[0], q[3], q[1]).tri(q[0], q[2], q[3]).tri(q[1], q[3], q[2]);
        lights.join(bulb.turn(p.range(0, 360), p.range(0, 360)).at(...at));
        angle += 1.35;
        next += spacing * (0.8 + p.rand() * 0.4);
      }
      travelled += l;
    }
  };

  // A limb wanders, bends upward and tapers. Returns its points for children to grow from.
  const limb = (start, dir, length, r0, r1, sides, spans, wander, lift) => {
    const points = [start];
    let d = norm(dir);
    for (let i = 0; i < spans; i++) {
      points.push(add(points[i], mul(d, length / spans)));
      d = norm(add(d, [p.range(-wander, wander), lift + p.range(-wander, wander) * 0.4, p.range(-wander, wander)]));
    }
    const radii = points.map((_, i) => lerp(r0, r1, i / spans));
    p.solid(tube(points, radii, sides), bark, { mottle: 0.35, jitter: 0.12 });
    return { points, radii };
  };
  const along = ({ points, radii }, t) => {
    const f = t * (points.length - 1), i = Math.min(points.length - 2, Math.floor(f));
    return {
      at: mix(points[i], points[i + 1], f - i),
      dir: norm(sub(points[i + 1], points[i])),
      r: lerp(radii[i], radii[i + 1], f - i),
    };
  };
  const spread = (dir, angle, tilt) => {
    const u = norm(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), v = cross(dir, u);
    return add(mul(dir, Math.cos(tilt)), mul(add(mul(u, Math.cos(angle)), mul(v, Math.sin(angle))), Math.sin(tilt)));
  };

  p.solid(lathe([[0.19, 0], [0.135, 0.16]], 8), bark, { mottle: 0.35 }); // root flare
  const trunk = limb([0, 0.15, 0], [p.range(-0.03, 0.03), 1, p.range(-0.03, 0.03)], 5.0, 0.135, 0.045, 8, 6, 0.07, 0.12);
  wind(trunk.points, trunk.radii, 0.13, 0.35);

  const primaries = [{ ...trunk, leader: true }];
  const turnStart = p.rand() * TAU;
  for (let i = 0; i < 7; i++) {
    const t = lerp(0.42, 0.93, i / 6);
    const from = along(trunk, t);
    const length = lerp(2.35, 1.35, i / 6) * p.range(0.9, 1.1);
    const branch = limb(from.at, spread(from.dir, turnStart + i * 2.4, p.range(0.75, 1.0)), length, from.r * 0.66, 0.016, 5, 3, 0.16, 0.2);
    wind(branch.points, branch.radii, 0.27, 0.15);
    primaries.push(branch);
  }
  for (const parent of primaries) {
    for (let i = 0; i < 3; i++) {
      const from = along(parent, parent.leader ? 0.9 + i * 0.05 : 0.36 + i * 0.3);
      const branch = limb(from.at, spread(from.dir, p.rand() * TAU, p.range(0.5, 0.85)), p.range(0.85, 1.25), Math.max(0.013, from.r * 0.7), 0.007, 3, 2, 0.2, 0.18);
      for (let k = 0; k < 4; k++) {
        const twig = along(branch, 0.32 + k * 0.226);
        const end = add(twig.at, mul(norm(add(spread(twig.dir, p.rand() * TAU, p.range(0.4, 0.8)), [0, 0.2, 0])), p.range(0.4, 0.75)));
        p.solid(tube([twig.at, end], [0.007, 0], 3), mul(bark, 0.85));
      }
    }
  }
  p.glow(lights, [2.7, 1.5, 0.52], { jitter: 0.2 });

  // Square grate around a pit of dark soil.
  const half = 0.76, y = 0.022;
  p.solid(panel(1.5, 1.5).turn(-90).at(0, 0.004, 0), C(0x2a221b));
  for (const s of [-1, 1]) {
    p.metal(beam([-half, y, s * half], [half, y, s * half], 0.05, 0.044), BLACK_IRON, { rust: 0.55 });
    p.metal(beam([s * half, y, -half], [s * half, y, half], 0.05, 0.044, false), BLACK_IRON, { rust: 0.55 });
  }
  for (let i = 0; i < 11; i++) {
    const x = lerp(-0.66, 0.66, i / 10);
    const gap = Math.abs(x) < 0.22 ? 0.25 : 0;
    const bars = gap ? [[-half, -gap], [gap, half]] : [[-half, half]];
    for (const [z0, z1] of bars) p.metal(beam([x, y - 0.002, z0], [x, y - 0.002, z1], 0.06, 0.036, false), BLACK_IRON, { rust: 0.55 });
  }
  return p.build({ grimeHeight: 0.5, aoRadius: 0.12, aoStrength: 0.5 });
}

export function planter(seed = 17) {
  const p = new Prop(seed);
  const square = (half, y) => [[-half, y, half], [half, y, half], [half, y, -half], [-half, y, -half]];
  p.solid(loft([square(0.3, 0.03), square(0.37, 0.5)], { crease: 5 }), CONCRETE, { mottle: 0.25 });
  p.solid(box(0.5, 0.04, 0.5), mul(CONCRETE, 0.5));
  p.solid(chamferBox(0.86, 0.11, 0.86, 0.022).at(0, 0.48, 0), mul(CONCRETE, 1.15), { mottle: 0.2 });
  p.solid(panel(0.68, 0.68).turn(-90).at(0, 0.594, 0), C(0x2b2119), { mottle: 0.4 });

  // Clipped boxwood: a clumpy faceted core with short broad leaf tufts breaking its outline.
  const centre = [0, 0.91, 0], green = C(0x34552a);
  const clump = (q) => mul(q, 1 + 0.2 * (noise(q[0] * 23 + seed, q[1] * 23, q[2] * 23) - 0.5));
  p.solid(blob(0.36, 13, 7, 0.1, seed, 180).warp(clump, 28).at(...centre), mul(green, 0.8),
    { jitter: 0.1, mottle: 0.5, tint: (x, y) => 0.55 + (y - 0.6) * 0.85 });
  const leaves = new Mesh();
  const count = 76;
  for (let i = 0; i < count; i++) {
    const up = 1 - ((i + 0.5) / count) * 1.7, a = i * 2.39996, r = Math.sqrt(Math.max(0, 1 - up * up));
    const out = [r * Math.cos(a), up, r * Math.sin(a)];
    const base = add(centre, mul(out, p.range(0.31, 0.35)));
    const swing = norm([p.range(-1, 1), p.range(-0.6, 1), p.range(-1, 1)]);
    const along = mul(norm(add(mul(out, 0.7), swing)), p.range(0.07, 0.11));
    const wide = mul(norm(cross(along, add(swing, out))), 0.05);
    const [q0, q1, q2] = [add(base, wide), add(base, along), sub(base, wide)];
    leaves.tri(q0, q1, q2, out, out, out);
    const back = mul(cross(sub(q1, q0), sub(q2, q0)), dot(cross(sub(q1, q0), sub(q2, q0)), out) > 0 ? -1 : 1);
    const n = norm(back);
    leaves.tri(q0, q1, q2, n, n, n, leaves.faceCount - 1);
  }
  p.solid(leaves, green, { jitter: 0.35 });
  return p.build({ grimeHeight: 0.35, aoRadius: 0.16, aoStrength: 0.55 });
}

/** Payphone kiosk with a lit header, open toward +Z. */
export function phoneBooth(seed = 18) {
  const p = new Prop(seed);
  const shell = C(0x9aa0a2), dark = C(0x2a2d30);

  p.metal(chamferBox(0.62, 0.05, 0.5, 0.012, { open: true }), DARK_STEEL, { rust: 0.5 });
  p.metal(chamferBox(0.4, 0.78, 0.22, 0.02, { open: true }).at(0, 0.03, -0.08), shell, { rust: 0.3 });
  p.metal(chamferBox(0.86, 0.05, 0.62, 0.012).at(0, 0.78, 0), shell);
  p.metal(chamferBox(0.86, 1.17, 0.05, 0.012).at(0, 0.83, -0.285), shell);
  for (const s of [-1, 1]) {
    p.metal(chamferBox(0.045, 1.2, 0.62, 0.014).at(s * 0.4275, 0.82, 0), shell, { rust: 0.12 });
    p.solid(panel(0.44, 0.8).turn(0, 90 * s, 0).at(s * 0.4515, 1.45, 0), dark, { mottle: 0.3 });
    p.solid(panel(0.44, 0.8).turn(0, -90 * s, 0).at(s * 0.4035, 1.45, 0), dark, { mottle: 0.3 });
  }

  // Lit header with dark lettering.
  p.metal(chamferBox(0.94, 0.34, 0.7, 0.02).at(0, 2.0, 0), dark);
  const lit = [1.9, 2.05, 2.2];
  p.glow(panel(0.86, 0.25).at(0, 2.17, 0.353), lit);
  p.glow(panel(0.86, 0.25).turn(0, 180).at(0, 2.17, -0.353), lit);
  for (const s of [-1, 1]) p.glow(panel(0.62, 0.25).turn(0, 90 * s).at(s * 0.473, 2.17, 0), lit);
  p.solid(strokeText('PHONE', 0.14).at(0, 2.17, 0.356), C(0x15305e), { mottle: 0 });
  p.glow(panel(0.5, 0.1).turn(90).at(0, 1.996, 0), [1.5, 1.6, 1.7]); // downlight over the phone

  // Telephone.
  p.metal(chamferBox(0.34, 0.56, 0.15, 0.022, { open: false }).at(0.05, 1.18, -0.19), C(0x55595c));
  p.metal(panel(0.28, 0.08).at(0.05, 1.67, -0.1135), STEEL);
  p.solid(panel(0.13, 0.05).at(0.09, 1.585, -0.113), C(0x25352d));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    p.metal(beam([0.05 + c * 0.04, 1.41 + r * 0.036, -0.116], [0.05 + c * 0.04, 1.41 + r * 0.036, -0.1], 0.028, 0.025), STEEL, { jitter: 0.1 });
  }
  p.metal(panel(0.11, 0.05).at(0.11, 1.245, -0.113), STEEL); // coin return
  p.solid(panel(0.08, 0.03).at(0.11, 1.243, -0.111), NEAR_BLACK);
  p.solid(panel(0.05, 0.007).at(0.15, 1.35, -0.113), NEAR_BLACK);
  p.solid(tube([[-0.07, 1.33, -0.08], [-0.07, 1.36, -0.05], [-0.07, 1.54, -0.05], [-0.07, 1.57, -0.08]], 0.018, 6), C(0x0f1011));
  for (const y of [1.315, 1.585]) p.solid(lathe([[0.022, 0], [0.032, 0.008], [0.032, 0.035], [0, 0.04]], 8).turn(90).at(-0.07, y, -0.115), C(0x0f1011));
  const cord = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return [lerp(-0.07, -0.02, t), 1.3 - 0.36 * Math.sin(t * Math.PI) - 0.09 * t, -0.08 + 0.09 * Math.sin(t * Math.PI)];
  });
  p.metal(tube(cord, 0.008, 4), STEEL);

  // Directory shelf, stickers and a scrap of paper.
  p.metal(chamferBox(0.72, 0.022, 0.24, 0.006).at(0, 1.0, -0.14), shell);
  p.solid(box(0.21, 0.05, 0.16).turn(0, 12).at(0.2, 1.022, -0.13), C(0xa88a28));
  p.solid(panel(0.09, 0.06).turn(0, 0, 14).at(-0.27, 1.5, -0.258), PAPER);
  p.solid(panel(0.07, 0.07).turn(0, 0, -8).at(-0.3, 1.38, -0.258), C(0x9c2a24));
  p.solid(panel(0.1, 0.07).turn(0, 90, 9).at(0.453, 1.62, 0.1), PAPER);
  return p.build({ grimeHeight: 0.8, aoRadius: 0.3 });
}

export function parkingMeter(seed = 19) {
  const p = new Prop(seed);
  p.metal(lathe([[0.075, 0], [0.07, 0.03], [0.031, 0.05], [0.03, 1.06], [0.045, 1.08], [0.05, 1.12]], 9), GALVANISED, { rust: 0.5 });
  const outline = [[-0.07, 0], [0.07, 0], [0.095, 0.1], [0.095, 0.18]];
  for (let i = 1; i < 8; i++) outline.push([0.095 * Math.cos((i / 8) * Math.PI), 0.18 + 0.1 * Math.sin((i / 8) * Math.PI)]);
  outline.push([-0.095, 0.18], [-0.095, 0.1]);
  p.metal(extrude(outline, 0.13, { bevel: 0.018 }).at(0, 1.11, 0), C(0x5d6366));
  p.solid(panel(0.125, 0.065).at(0, 1.315, 0.0665), C(0x1c2a22), { mottle: 0 });
  p.solid(panel(0.11, 0.028).at(0, 1.24, 0.0665), C(0xb58d1e));
  p.metal(cylinder(0.02, 0.017, 0.018, 7).turn(90).at(0.03, 1.185, 0.065), STEEL);
  p.solid(panel(0.007, 0.036).at(-0.035, 1.185, 0.0665), NEAR_BLACK);
  p.solid(panel(0.125, 0.06).turn(0, 180).at(0, 1.3, -0.0665), C(0x1c2a22));
  return p.build({ grimeHeight: 0.5, aoRadius: 0.12 });
}

export function cone(seed = 20) {
  const p = new Prop(seed);
  const orange = C(0xd9480f), white = C(0xd4d2ca);
  p.solid(chamferBox(0.38, 0.035, 0.38, 0.012, { open: true }), mul(orange, 0.75));
  const bands = [[0.03, 0.3, orange], [0.3, 0.44, white], [0.44, 0.52, orange], [0.52, 0.61, white], [0.61, 0.71, orange]];
  const r = (y) => lerp(0.135, 0.03, (y - 0.03) / 0.68);
  for (const [y0, y1, color] of bands) p.solid(lathe([[r(y0), y0], [r(y1), y1]], 11), color, { jitter: 0.04, mottle: 0.2 });
  p.solid(lathe([[0.03, 0.71], [0, 0.66]], 6), NEAR_BLACK);
  return p.build({ grimeHeight: 0.35, grime: 0.6, aoRadius: 0.12 });
}

/* ------------------------------------------------------------------ */
/* Street works and entrances                                          */
/* ------------------------------------------------------------------ */

/**
 * Subway stair, entered from +Z and descending toward -Z.
 * The steps are real and go 2.7 m below y = 0, so the ground needs a hole: see the extra field
 * `hole` {x0, x1, z0, z1}. Pass { flat: true } where the ground cannot be cut; the well is then
 * drawn as darkening strips just above the pavement and nothing goes below y = 0.
 */
export function subwayEntrance({ flat = false } = {}) {
  const p = new Prop(12);
  const green = C(0x1d4a35);
  const X = 1.0, Z = 2.25;
  const steps = 16, rise = 0.17, run = 4.5 / steps;

  if (flat) {
    for (let i = 0; i < 14; i++) {
      const zAt = (k) => Z - 4.5 * (1 - Math.pow(1 - k / 14, 1.35));
      const z0 = zAt(i), z1 = zAt(i + 1), level = Math.exp(-i * 0.36);
      const strip = (a, b, shade) => p.solid(panel(2 * X, a - b).turn(-90).at(0, 0.012, (a + b) / 2), mul(CONCRETE, shade), { mottle: 0.2 });
      strip(z0, lerp(z0, z1, 0.16), level * 0.95);
      strip(lerp(z0, z1, 0.16), z1, level * 0.42);
    }
  } else {
    const fade = (y) => Math.exp(y * 1.15);
    for (let i = 0; i < steps; i++) {
      const y = -i * rise, z = Z - i * run;
      p.solid(panel(2 * X, rise).at(0, y - rise / 2, z), mul(CONCRETE, 0.5 * fade(y)));
      p.solid(panel(2 * X, run).turn(-90).at(0, y - rise, z - run / 2), mul(CONCRETE, 0.9 * fade(y - rise)), { mottle: 0.25 });
      p.metal(panel(2 * X, 0.045).turn(-90).at(0, y - rise + 0.003, z - 0.03), mul(C(0xb8892a), fade(y - rise))); // worn nosing
    }
    // Tiled well walls with a coloured band, fading into the dark.
    const tile = C(0xb9b6a8), levels = [0, -0.28, -0.4, -1.1, -2.72];
    for (const s of [-1, 1]) {
      levels.slice(1).forEach((y1, i) => {
        const y0 = levels[i];
        p.solid(panel(4.5, y0 - y1).turn(0, -90 * s, 0).at(s * X, (y0 + y1) / 2, 0), i === 1 ? green : tile, { tint: (x, y) => fade(y) });
      });
      p.metal(tube([[s * 0.93, 0.05, 1.04], [s * 0.93, -1.88, -Z + 0.1]], 0.022, 5, { caps: true }), STEEL, { tint: (x, y) => fade(Math.min(0, y - 0.7)) });
    }
    p.solid(panel(2 * X, 2.72).at(0, -1.36, -Z + 0.002), mul(tile, 0.8), { tint: (x, y) => fade(y) * 0.6 });
  }

  // Granite kerb on three sides.
  p.solid(chamferBox(0.2, 0.16, 4.7, 0.02, { open: true }).at(-X - 0.1, 0, -0.1), CONCRETE, { mottle: 0.2 });
  p.solid(chamferBox(0.2, 0.16, 4.7, 0.02, { open: true }).at(X + 0.1, 0, -0.1), CONCRETE, { mottle: 0.2 });
  p.solid(chamferBox(2 * X, 0.16, 0.2, 0.02, { open: true }).at(0, 0, -Z - 0.1), CONCRETE, { mottle: 0.2 });

  // Railings: posts, two rails and pickets.
  const fence = (a, b, bays) => {
    const at = (t, y) => [lerp(a[0], b[0], t), y, lerp(a[1], b[1], t)];
    p.metal(beam(at(0, 1.14), at(1, 1.14), 0.06, 0.045), green);
    p.metal(beam(at(0, 0.27), at(1, 0.27), 0.04, 0.03, false), green, { rust: 0.35 });
    for (let i = 0; i <= bays * 6; i++) {
      const t = i / (bays * 6);
      if (i % 6) p.metal(tube([at(t, 0.26), at(t, 1.13)], 0.012, 3), green, { rust: 0.2, jitter: 0.1 });
    }
    for (let i = 1; i < bays; i++) p.metal(beam(at(i / bays, 0.14), at(i / bays, 1.14), 0.05, 0.05, false), green, { rust: 0.3 });
  };
  fence([-X - 0.1, Z], [-X - 0.1, -Z - 0.1], 5);
  fence([X + 0.1, Z], [X + 0.1, -Z - 0.1], 5);
  fence([-X - 0.1, -Z - 0.1], [X + 0.1, -Z - 0.1], 2);
  for (const s of [-1, 1]) {
    p.metal(beam([s * (X + 0.1), 0.1, -Z - 0.1], [s * (X + 0.1), 1.22, -Z - 0.1], 0.08), green, { rust: 0.3 });
    p.metal(lathe([[0.04, 1.22], [0.055, 1.27], [0, 1.33]], 7).at(s * (X + 0.1), 0, -Z - 0.1), green);
  }

  // Entrance posts carrying the green globes.
  const px = X + 0.1;
  for (const s of [-1, 1]) {
    p.metal(lathe([[0.12, 0], [0.12, 0.2], [0.085, 0.3], [0.058, 0.42], [0.05, 2.8], [0.09, 2.85], [0.11, 2.92]], 9).at(s * px, 0, Z), green, { rust: 0.25 });
    p.glow(lathe([[0.075, 2.9], [0.16, 2.95], [0.205, 3.06], [0.18, 3.18], [0.1, 3.255], [0, 3.27]], 11, { crease: 60 }).at(s * px, 0, Z), [0.07, 1.6, 0.38]);
  }

  // Overhead sign with route dots, readable from both sides.
  p.solid(chamferBox(2 * px - 0.08, 0.42, 0.09, 0.012).at(0, 2.34, Z), C(0x101113), { mottle: 0.05, jitter: 0.02 });
  p.metal(beam([-px, 2.8, Z], [px, 2.8, Z], 0.045, 0.045, false), green);
  const dots = [[1.3, 0.04, 0.03], [0.02, 0.55, 0.13], [0.02, 0.14, 1.1], [1.4, 0.32, 0.01], [1.4, 0.85, 0.02]];
  for (const s of [1, -1]) {
    p.within(T(0, 2.55, Z, 0, s > 0 ? 0 : 180, 0), () => {
      p.glow(strokeText('SUBWAY', 0.16, 0.18).at(-0.4, -0.005, 0.047), [1.9, 1.9, 1.85]);
      p.glow(panel(2 * px - 0.14, 0.014).at(0, 0.165, 0.047), [1.5, 1.5, 1.45]);
      dots.forEach((color, i) => p.glow(disc(0.068, 12).at(0.27 + i * 0.165, -0.005, 0.047), color));
    });
  }
  const out = p.build({ grimeHeight: 0.6, aoRadius: 0.3 });
  return flat ? out : { ...out, hole: { x0: -X, x1: X, z0: -Z, z1: Z } };
}

/** Orange and white utility steam chimney. Steam should rise from (0, 3, 0). */
export function steamStack(seed = 13) {
  const p = new Prop(seed);
  const orange = C(0xd4500f), white = C(0xd6d3ca);
  const seg = 13, bands = 7, y0 = 0.32, y1 = 2.92;
  const r = (y) => lerp(0.27, 0.235, (y - y0) / (y1 - y0));
  p.solid(lathe([[0.42, 0], [0.42, 0.05], [0.29, 0.28], [r(y0), y0]], seg), mul(orange, 0.7), { mottle: 0.3 });
  for (let i = 0; i < bands; i++) {
    const a = lerp(y0, y1, i / bands), b = lerp(y0, y1, (i + 1) / bands);
    p.solid(lathe([[r(a), a], [r(b), b]], seg), i % 2 ? white : orange, { mottle: 0.25, jitter: 0.05 });
  }
  p.solid(lathe([[r(y1), y1], [0.255, 2.94], [0.255, 2.99], [0.225, 3.0], [0.215, 2.6], [0, 2.55]], seg), mul(orange, 0.8),
    { tint: (x, y, z) => (Math.hypot(x, z) < 0.22 ? smoothstep(2.5, 3.1, y) * 0.35 : 1) });
  return p.build({ grimeHeight: 0.9, grime: 0.55, aoRadius: 0.2 });
}

/**
 * One 5 m sidewalk-shed bay, 4 m deep (z -2..2). Posts stand at x = +-1.25, so bays placed
 * every 5 m along X continue an even 2.5 m post rhythm with no doubled posts.
 */
export function scaffoldShed(seed = 14) {
  const p = new Prop(seed);
  const ply = C(0x1f5a3c), timber = C(0x8a6a45);
  const posts = [-1.25, 1.25], rows = [-1.85, 1.85];

  for (const x of posts) {
    for (const z of rows) {
      p.metal(tube([[x, 0.02, z], [x, 1.2, z], [x, 2.3, z]], 0.045, 6), GALVANISED, { rust: 0.45 });
      p.metal(box(0.2, 0.02, 0.2).at(x, 0, z), DARK_STEEL, { rust: 0.7 });
      p.metal(box(0.13, 0.09, 0.13).at(x, 0.32, z), DARK_STEEL, { rust: 0.6 }); // coupler
    }
    p.metal(beam([x, 2.36, -1.98], [x, 2.36, 1.98], 0.1, 0.13), GALVANISED, { rust: 0.4 });
    // Cross braces between the front and back posts.
    for (const s of [-1, 1]) p.metal(tube([[x + s * 0.03, 1.25, s * 1.85], [x + s * 0.03, 2.28, -s * 1.85]], 0.02, 5), GALVANISED, { rust: 0.4 });
  }
  for (const z of rows) {
    p.metal(beam([-2.5, 2.48, z], [2.5, 2.48, z], 0.09, 0.12, false), GALVANISED, { rust: 0.4 });
    // Knee braces along the street, kept high so people walk under.
    for (const x of posts) for (const s of [-1, 1]) {
      p.metal(tube([[x, 1.75, z], [x + s * 0.62, 2.44, z]], 0.02, 4), GALVANISED, { rust: 0.4 });
    }
  }
  p.metal(tube([[-2.5, 1.05, -1.85], [2.5, 1.05, -1.85]], 0.02, 4), GALVANISED, { rust: 0.4 }); // back guard rail

  // Plank deck.
  for (let i = 0; i < 9; i++) {
    const z = lerp(-1.76, 1.76, i / 8);
    p.solid(beam([-2.5, 2.565, z], [2.5, 2.565, z], 0.428, 0.05, false), timber, { jitter: 0.25, mottle: 0.35 });
  }
  // Plywood parapet: four sheets a side on a timber top rail.
  for (const z of [-1.97, 1.97]) {
    for (let i = 0; i < 4; i++) {
      p.solid(chamferBox(1.235, 0.92, 0.03, 0.01, { open: true }).at(-1.875 + i * 1.25, 2.44, z), ply, { jitter: 0.14, mottle: 0.25 });
    }
    p.solid(beam([-2.5, 3.375, z], [2.5, 3.375, z], 0.09, 0.05, false), ply);
  }

  // Caged bulb and its conduit.
  p.metal(tube([[-2.5, 2.5, 0], [2.5, 2.5, 0]], 0.012, 4), DARK_STEEL);
  p.solid(cylinder(0.05, 0.03, 0.09, 7, { bottom: true }).at(0, 2.42, 0), NEAR_BLACK);
  p.glow(lathe([[0, 2.275], [0.036, 2.29], [0.05, 2.335], [0.038, 2.385], [0.022, 2.42]], 8, { crease: 60 }), [3.0, 2.15, 1.15]);
  for (const a of [0, 90]) {
    const cage = [[-0.045, 2.43], [-0.078, 2.33], [0, 2.24], [0.078, 2.33], [0.045, 2.43]].map(([x, y]) => [x, y, 0]);
    p.metal(tube(cage, 0.004, 3).turn(0, a + 45), DARK_STEEL);
  }
  // Permits stapled to the street side.
  p.solid(panel(0.3, 0.4).at(-0.6, 2.92, 1.9872), PAPER, { mottle: 0.3 });
  p.solid(panel(0.3, 0.4).at(-0.27, 2.9, 1.9872), C(0xb8c4c9), { mottle: 0.3 });
  return p.build({ grimeHeight: 0.6, aoRadius: 0.4 });
}

/* ------------------------------------------------------------------ */
/* Building and rooftop pieces                                         */
/* ------------------------------------------------------------------ */

export function waterTower(seed = 10) {
  const p = new Prop(seed);
  const wood = C(0x6b5644);
  const seg = 24, y0 = 2.72, y1 = 5.7;
  const r = (y) => lerp(1.93, 1.84, (y - y0) / (y1 - y0));

  // Staves: flat-shaded so each board keeps its own tone, wet and darker toward the foot.
  const staves = lathe([[r(y0), y0], [r(4.1), 4.1], [r(y1), y1]], seg, { flat: true });
  staves.face = staves.face.map((f) => f % seg);
  p.solid(staves, wood,
    { jitter: 0.3, mottle: 0.35, tint: (x, y) => lerp(0.6, 1.1, smoothstep(y0, 4.4, y)) });
  for (const y of [2.85, 3.15, 3.6, 4.25, 5.15]) { // hoops sit closer where pressure is higher
    p.metal(lathe([[r(y) + 0.02, y - 0.03], [r(y) + 0.02, y + 0.03]], seg), DARK_STEEL, { rust: 0.6 });
  }
  p.solid(lathe([[0, y0], [r(y0), y0]], 12), mul(wood, 0.5));

  // Conical roof with an eave and a small hatch.
  p.solid(lathe([[1.8, 5.72], [2.05, 5.64]], seg), mul(wood, 0.4));
  p.solid(lathe([[2.05, 5.64], [2.05, 5.69], [0.12, 6.9]], seg, { flat: true }), C(0x58534d), { jitter: 0.2, mottle: 0.3 });
  p.metal(lathe([[0.15, 6.86], [0.15, 6.94], [0, 7.0]], 8), DARK_STEEL, { rust: 0.4 });

  // Timber dunnage on steel beams.
  for (let i = 0; i < 6; i++) {
    const x = lerp(-1.6, 1.6, i / 5), l = Math.sqrt(1.98 ** 2 - x * x);
    p.solid(beam([x, 2.63, -l], [x, 2.63, l], 0.16, 0.18), mul(wood, 0.75), { jitter: 0.2 });
  }
  const L = 1.32;
  for (const s of [-1, 1]) p.metal(beam([-1.8, 2.44, s * L], [1.8, 2.44, s * L], 0.16, 0.2), BLACK_IRON, { rust: 0.6 });

  // Legs with X bracing on all four sides.
  const corners = [[-L, L], [L, L], [L, -L], [-L, -L]];
  corners.forEach(([x, z], i) => {
    const [nx, nz] = corners[(i + 1) % 4];
    p.metal(beam([x * 1.12, 0, z * 1.12], [x, 2.36, z], 0.15, 0.15, false), BLACK_IRON, { rust: 0.6 });
    p.metal(box(0.34, 0.03, 0.34).at(x * 1.12, 0, z * 1.12), BLACK_IRON, { rust: 0.6 });
    p.metal(beam([x * 1.1, 0.35, z * 1.1], [nx, 2.25, nz], 0.05, 0.05, false), BLACK_IRON, { rust: 0.6 });
    p.metal(beam([nx * 1.1, 0.35, nz * 1.1], [x, 2.25, z], 0.05, 0.05, false), BLACK_IRON, { rust: 0.6 });
    p.metal(beam([x * 1.06, 1.3, z * 1.06], [nx * 1.06, 1.3, nz * 1.06], 0.07, 0.07, false), BLACK_IRON, { rust: 0.6 });
  });
  p.metal(cylinder(0.1, 0.1, 2.75, 8, { top: false }), GALVANISED, { rust: 0.5 }); // riser pipe

  // Ladder up the front.
  for (const s of [-1, 1]) p.metal(beam([s * 0.2, 0, 2.2], [s * 0.2, 5.75, 2.1], 0.035, 0.035, false), BLACK_IRON, { rust: 0.5 });
  for (let i = 0; i < 13; i++) {
    const y = 0.35 + i * 0.42, z = lerp(2.2, 2.1, y / 5.75);
    p.metal(tube([[-0.2, y, z], [0.2, y, z]], 0.014, 3), BLACK_IRON, { rust: 0.5 });
  }
  return p.build({ grimeHeight: 1, aoRadius: 0.6 });
}

/**
 * One storey of fire escape. Its platform is at y = 0 and the stair climbs along +X from there to
 * the platform of the unit stacked 3.4 m above, arriving through the opening in that platform.
 */
export function fireEscapeUnit(seed = 11) {
  const p = new Prop(seed);
  const iron = (mesh, options) => p.metal(mesh, BLACK_IRON, { rust: 0.38, jitter: 0.12, ...options });
  const W = 1.6, D = 1.1, laneZ = 0.55; // the stair occupies z laneZ..D
  const holeX0 = -0.1, holeX1 = 1.12;

  // Platform frame, bearers and slats. Slats leave the stair opening free.
  iron(beam([-W, -0.03, 0.03], [W, -0.03, 0.03], 0.05, 0.08));
  iron(beam([-W, -0.03, D - 0.025], [W, -0.03, D - 0.025], 0.05, 0.08));
  for (const x of [-W + 0.025, W - 0.025]) iron(beam([x, -0.03, 0.05], [x, -0.03, D - 0.05], 0.05, 0.08, false));
  for (const x of [holeX0, holeX1]) iron(beam([x, -0.04, 0.05], [x, -0.04, D - 0.05], 0.04, 0.05, false));
  const slat = (x0, x1, z) => iron(beam([x0, -0.002, z], [x1, -0.002, z], 0.044, 0.014, false));
  for (let i = 0; i < 6; i++) slat(-W, W, 0.1 + i * 0.083);
  for (let i = 0; i < 6; i++) {
    const z = 0.6 + i * 0.083;
    slat(-W, holeX0, z);
    slat(holeX1, W, z);
  }

  // Railing on the three open sides, with brackets back to the wall.
  const corners = [[-W + 0.02, 0.02], [-W + 0.02, D - 0.02], [W - 0.02, D - 0.02], [W - 0.02, 0.02]];
  const pickets = [6, 18, 6];
  for (let e = 0; e < 3; e++) {
    const [a, b] = [corners[e], corners[e + 1]];
    const at = (t, y) => [lerp(a[0], b[0], t), y, lerp(a[1], b[1], t)];
    iron(beam(at(0, 1.0), at(1, 1.0), 0.045, 0.025, false));
    iron(beam(at(0, 0.14), at(1, 0.14), 0.03, 0.02, false));
    for (let i = 1; i < pickets[e]; i++) iron(tube([at(i / pickets[e], 0), at(i / pickets[e], 1.0)], 0.01, 3));
  }
  for (const [x, z] of corners) iron(beam([x, -0.05, z], [x, 1.06, z], 0.04));
  for (const x of [-W + 0.1, W - 0.1]) iron(beam([x, -0.62, 0.02], [x, -0.06, D - 0.12], 0.035, 0.035, false));

  // Stair flight: two stringers, open treads and a handrail each side.
  const bottom = [-1.18, 0], top = [1.04, 3.4], count = 13;
  const onFlight = (t, lift = 0) => [lerp(bottom[0], top[0], t), lerp(bottom[1], top[1], t) + lift];
  for (const z of [laneZ + 0.05, D - 0.1]) {
    iron(beam([...onFlight(0), z], [...onFlight(1), z], 0.02, 0.13));
    iron(tube([[...onFlight(0.06, 0.8), z], [...onFlight(0.74, 0.8), z]], 0.014, 4));
    for (const t of [0.06, 0.4, 0.74]) iron(tube([[...onFlight(t), z], [...onFlight(t, 0.8), z]], 0.011, 3));
  }
  for (let i = 1; i < count; i++) {
    const [x, y] = onFlight(i / count);
    iron(beam([x, y, laneZ + 0.05], [x, y, D - 0.1], 0.17, 0.018, false));
  }
  return p.build({ ground: false, aoRadius: 0.18, aoStrength: 0.6 });
}

/** Window air conditioner seen from outside: coil side faces +Z, centred, 0.62 x 0.42 x 0.5 m. */
export function acUnit(seed = 15) {
  const p = new Prop(seed);
  const shell = C(0xb5b0a2);
  p.metal(chamferBox(0.62, 0.42, 0.5, 0.016), shell, { rust: 0.25, mottle: 0.25 });
  p.solid(panel(0.54, 0.33).at(0, 0.215, 0.2515), C(0x17191a));
  for (let i = 0; i < 8; i++) p.metal(beam([-0.27, 0.075 + i * 0.04, 0.256], [0.27, 0.075 + i * 0.04, 0.256], 0.012, 0.016, false), shell, { rust: 0.3 });
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
    p.solid(panel(0.2, 0.018).turn(0, 90 * s).at(s * 0.3115, 0.17 + i * 0.045, 0.08), C(0x25272a));
  }
  p.metal(beam([-0.2, -0.012, -0.24], [-0.2, -0.012, 0.2], 0.03, 0.024, false), DARK_STEEL, { rust: 0.7 });
  p.metal(beam([0.2, -0.012, -0.24], [0.2, -0.012, 0.2], 0.03, 0.024, false), DARK_STEEL, { rust: 0.7 });
  return p.build({ ground: false, aoRadius: 0.1, aoStrength: 0.6 });
}

/** Seeded mix of roof plant within 6 x 6 m: two HVAC units, a duct run, vents and a brick flue. */
export function rooftopClutter(seed = 16) {
  const p = new Prop(seed);
  const sheet = C(0x8f9492);

  const hvac = (w, h, d) => {
    for (const s of [-1, 1]) p.metal(beam([-w * 0.45, 0.06, s * d * 0.36], [w * 0.45, 0.06, s * d * 0.36], 0.1, 0.12, false), DARK_STEEL, { rust: 0.6 });
    p.metal(chamferBox(w, h, d, 0.03).at(0, 0.12, 0), sheet, { rust: 0.22, mottle: 0.2 });
    const top = 0.12 + h, r = Math.min(w, d) * 0.36;
    p.metal(lathe([[r, top], [r, top + 0.14], [r - 0.04, top + 0.14], [r - 0.06, top + 0.02], [0, top + 0.02]], 9), DARK_STEEL);
    for (let i = 0; i < 4; i++) {
      p.metal(panel(r * 0.8, r * 0.36).at(r * 0.45, 0, 0).turn(-90 + 14).turn(0, i * 90 + 20).at(0, top + 0.08, 0), sheet);
    }
    for (let i = 0; i < 4; i++) p.solid(panel(w * 0.7, h * 0.08).at(0, 0.12 + h * (0.26 + i * 0.16), d / 2 + 0.003), C(0x1b1d1e));
  };
  const mushroom = (h, r) => p.metal(lathe([[r, 0], [r, h], [r * 2, h + 0.02], [r * 1.7, h + r * 0.9], [0, h + r * 1.4]], 8), sheet, { rust: 0.35 });
  const gooseneck = (h, r) => p.metal(tube([[0, 0, 0], [0, h, 0], [0, h + r * 2, r * 1.2], [0, h + r * 2, r * 3.4], [0, h + r * 0.4, r * 4.4]], r, 6), GALVANISED, { rust: 0.45 });

  // Each quadrant of the roof gets one group, dealt by the seed.
  const groups = [
    () => {
      hvac(p.range(1.7, 2.1), p.range(0.95, 1.25), 1.3);
    },
    () => {
      hvac(p.range(1.0, 1.3), p.range(0.7, 0.95), 1.0);
      p.within(T(0.95, 0, -0.75), () => mushroom(p.range(0.4, 0.7), 0.1));
    },
    () => { // duct rising from the roof, bending and dropping back in
      const y = p.range(0.7, 0.95);
      const path = [[-1.05, 0, 0.3], [-1.05, y, 0.3], [0.45, y, 0.3], [0.45, y, -0.65], [0.45, 0, -0.65]];
      const s = 0.44;
      for (let i = 0; i < 4; i++) {
        const dir = norm(sub(path[i + 1], path[i]));
        p.metal(beam(sub(path[i], mul(dir, i ? s / 2 : 0)), add(path[i + 1], mul(dir, i < 3 ? s / 2 : 0)), s - i * 0.004, s - i * 0.004), sheet, { mottle: 0.2, rust: 0.15 });
      }
      for (const x of [-0.55, 0.0]) p.metal(beam([x, y, 0.3], [x + 0.04, y, 0.3], s + 0.05), GALVANISED);
      p.metal(beam([-0.3, 0, 0.3], [-0.3, y - s / 2, 0.3], 0.06, 0.06, false), DARK_STEEL, { rust: 0.6 });
    },
    () => { // brick flue with clay pots, plus loose vents
      const h = p.range(1.1, 1.6);
      p.solid(chamferBox(0.75, h, 0.6, 0.012, { open: true }).at(-0.45, 0, -0.35), C(0x6d3f31), { jitter: 0.12, mottle: 0.35 });
      p.solid(chamferBox(0.87, 0.1, 0.72, 0.02).at(-0.45, h, -0.35), CONCRETE);
      for (const x of [-0.62, -0.27]) p.solid(lathe([[0.11, h + 0.1], [0.09, h + 0.42], [0.07, h + 0.42], [0, h + 0.3]], 6).at(x, 0, -0.35), C(0x8a4f38));
      p.within(T(0.55, 0, 0.45, 0, p.range(0, 360), 0), () => gooseneck(p.range(0.35, 0.6), 0.075));
      p.within(T(0.65, 0, -0.55), () => mushroom(p.range(0.3, 0.6), 0.13));
    },
  ];
  for (let i = groups.length - 1; i > 0; i--) {
    const j = Math.floor(p.rand() * (i + 1));
    [groups[i], groups[j]] = [groups[j], groups[i]];
  }
  const quadrants = [[-1.55, 1.55], [1.55, 1.55], [1.55, -1.55], [-1.55, -1.55]];
  groups.forEach((group, i) => {
    const [x, z] = quadrants[i];
    p.within(T(x + p.range(-0.1, 0.1), 0, z + p.range(-0.1, 0.1), 0, Math.floor(p.rand() * 4) * 90, 0), group);
  });
  // Conduit crossing the middle on small blocks.
  p.metal(tube([[-2.8, 0.1, 0.05], [2.8, 0.1, -0.05]], 0.03, 4), GALVANISED, { rust: 0.4 });
  for (const x of [-2, 0, 2]) p.solid(box(0.12, 0.08, 0.24).at(x, 0, 0), mul(CONCRETE, 0.7));
  return p.build({ grimeHeight: 0.6, aoRadius: 0.4 });
}

/**
 * Steel frame for a 10 x 5.6 m billboard whose panel fills x -5..5, y 0..5.6 at z = 0 facing +Z.
 * Catwalk and lamps are in front, below the panel. Legs reach down to y = -2.4: sink them in the
 * roof. Extra field: lamps, the floodlight lenses with their aim directions.
 */
export function billboardFrame(seed = 21) {
  const p = new Prop(seed);
  const iron = (mesh, options) => p.metal(mesh, C(0x34393c), { rust: 0.42, jitter: 0.1, ...options });
  const uprights = [-4.4, -2.2, 0, 2.2, 4.4];
  const lamps = [];

  // Trim around the panel edge.
  for (const y of [-0.07, 5.67]) iron(beam([-5.13, y, 0], [5.13, y, 0], 0.16, 0.13));
  for (const x of [-5.07, 5.07]) iron(beam([x, -0.02, 0], [x, 5.62, 0], 0.12, 0.16, false));

  // Uprights, purlins and raking back legs.
  uprights.forEach((x, i) => {
    iron(beam([x, -2.4, -0.27], [x, 5.62, -0.27], 0.14, 0.18, false));
    iron(beam([x, -2.4, -2.3], [x, 4.4, -0.34], 0.11, 0.11, false));
    iron(beam([x, 0.55, -0.34], [x, 0.55, -1.42], 0.07, 0.07, false));
    if (i < 4) {
      const [y0, y1] = i % 2 ? [4.3, 0.3] : [0.3, 4.3];
      iron(beam([x, y0, -0.38], [uprights[i + 1], y1, -0.38], 0.06, 0.06, false));
    }
  });
  for (const y of [0.3, 1.95, 3.6, 5.25]) iron(beam([-5, y, -0.13], [5, y, -0.13], 0.1, 0.12, false));
  iron(beam([-4.6, -2.32, -2.3], [4.6, -2.32, -2.3], 0.14, 0.14));

  // Catwalk under the panel with an outer guard rail.
  for (let i = 0; i < 6; i++) iron(beam([-5, -0.32, 0.22 + i * 0.15], [5, -0.32, 0.22 + i * 0.15], 0.1, 0.03, false));
  for (const x of uprights) {
    iron(beam([x, -0.38, -0.2], [x, -0.38, 1.1], 0.07, 0.09));
    iron(beam([x, -1.2, -0.2], [x, -0.42, 0.85], 0.05, 0.05, false));
    iron(beam([x, -0.4, 1.06], [x, 0.62, 1.06], 0.045, 0.045, false));
  }
  for (const y of [0.6, 0.14]) iron(beam([-5, y, 1.06], [5, y, 1.06], 0.035, 0.035, false));

  // Lamp arms: out over the rail, heads tipped back up at the panel.
  for (const x of [-3.75, -1.25, 1.25, 3.75]) {
    iron(tube([[x, -0.42, 0.9], [x, -0.42, 1.6], [x, -0.28, 1.98], [x, -0.1, 2.08]], 0.026, 4));
    const m = T(x, 0, 2.08, -38, 0, 0); // tips the lens normal from +Y toward the panel
    p.within(m, () => {
      iron(box(0.5, 0.2, 0.28).at(0, -0.12, 0));
      p.glow(panel(0.43, 0.21).turn(-90).at(0, 0.083, 0), [2.8, 2.6, 2.2]);
    });
    const e = m.elements;
    lamps.push({ x: x + e[4] * 0.085, y: e[5] * 0.085, z: 2.08 + e[6] * 0.085, nx: e[4], ny: e[5], nz: e[6] });
  }
  return { ...p.build({ ground: false, aoRadius: 0.35, aoStrength: 0.6 }), lamps };
}
