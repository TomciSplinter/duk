// Builds the city: facades, billboards, wet streets, sky and all the instanced street furniture.
import * as THREE from 'three';
import { P, N, L, RA, SA, RS, SS, FX, FZ, CURB, mod, near, noiseTexture } from './light.js';
import * as PROPS from './props.js';

// ---------- seeded random ----------
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

// facade sheets: layer, window columns and floors in one tile, real size of a column and a floor
const FACADE = {
  brick: { id: 0, c: 5, r: 4, w: 2.5, h: 3.4 }, deco: { id: 1, c: 6, r: 6, w: 2.3, h: 3.7 }, glass: { id: 2, c: 8, r: 8, w: 2.9, h: 3.8 },
  loft: { id: 3, c: 5, r: 4, w: 2.7, h: 4.1 }, prewar: { id: 4, c: 6, r: 5, w: 2.3, h: 3.3 },
};
const SHOP0 = 5, SHOPS = 8, NEON = 13, SHOP_H = 4.5;

function neonSheet(size) {                     // eight upright neon signs side by side
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.fillStyle = '#050506'; g.fillRect(0, 0, size, size); g.textAlign = 'center'; g.textBaseline = 'middle';
  ['HOTEL', 'PIZZA', 'JAZZ', 'RAMEN', 'BAR', 'BOOKS', 'OPEN', 'TACOS'].forEach((w, i) => { const col = ['#ff4a38', '#3fe08a', '#38b6ff', '#ffb52e', '#ff4fc3', '#ffe27a', '#ff3a2a', '#7dff6a'][i], cw = size / 8, x = (i + .5) * cw, st = size / (w.length + .5);
    g.strokeStyle = g.shadowColor = col; g.shadowBlur = cw * .16; g.lineWidth = cw * .035; g.strokeRect(i * cw + cw * .11, cw * .11, cw * .78, size - cw * .22); g.font = `800 ${Math.min(cw * .74, st * .82)}px Archivo, Arial`; g.fillStyle = '#fff'; [...w].forEach((ch, k) => { const y = st * (k + .75); g.lineWidth = cw * .05; g.strokeText(ch, x, y); g.fillText(ch, x, y); }); });
  return c;
}
function flatPack(size) { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.fillStyle = 'rgb(128,128,255)'; g.fillRect(0, 0, size, size); return c; }

function layerArray(images, size, srgb) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(size * size * 4 * images.length);
  images.forEach((im, i) => { g.setTransform(1, 0, 0, -1, 0, size); g.clearRect(0, 0, size, size); g.drawImage(im, 0, 0, size, size); data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4); });
  const t = new THREE.DataArrayTexture(data, size, size, images.length);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}

// The light mode swaps the physically based materials of the big static surfaces for plain diffuse ones.
// AMB stands in for the sky and street glow that the environment map adds in the full version.
const AMB = 'vec3(.36, .27, .23)';
function buildingMaterial(maps, packs, low) {
  const m = low ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: .85, metalness: 0, envMapIntensity: 1 });
  m.onBeforeCompile = s => {
    s.uniforms.cMap = { value: maps }; s.uniforms.cPack = { value: packs };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aB; attribute vec3 aT; varying vec2 vU; varying vec4 vB; varying vec3 vT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvU = uv; vB = aB; vT = aT;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform highp sampler2DArray cMap; uniform highp sampler2DArray cPack; varying vec2 vU; varying vec4 vB; varying vec3 vT;`)
      .replace('#include <map_fragment>', `
      vec4 pk = vec4(.5); float cEm = 0., cGl = 0., lay = floor(vB.x + .5); vec3 lit = vec3(0.);
      if (lay > -.5) {
        vec4 a = texture(cMap, vec3(vU, lay)); pk = texture(cPack, vec3(vU, lay));
        diffuseColor.rgb = a.rgb * vT; float m = pk.b * 2. - 1.; cEm = max(m, 0.); cGl = max(-m, 0.); lit = a.rgb * cEm;
        if (lay < ${SHOP0}. - .5) {
          vec2 id = floor(vU * vB.zw); float h = cHash(id + vB.y * 17.), h2 = cHash(id.yx + vB.y * 31.);
          float on = step(h, .62);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.010, .013, .018), cEm);
          lit *= on * mix(.55, 1.5, h2) * (h2 > .82 ? vec3(.62, .85, 1.25) : vec3(1.1, .92, .74)) * 1.5;
          cGl = max(cGl, cEm * .8);
        } else { diffuseColor.rgb *= 1. - cEm * .6; lit *= 2.1; }
        if (abs(lay - 2.) < .1) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.20, .24, .30), cGl * .8);
      } else diffuseColor.rgb = vT * (lay < -1.5 ? 0. : 1.);
      if (lay < -1.5) lit = vT;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .07, cGl);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (abs(lay - 2.) < .1) metalnessFactor = cGl * .75;')
      .replace('#include <normal_fragment_maps>', `if (lay > -.5) {
        vec2 n2 = (pk.rg * 2. - 1.) * 1.1; vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition); vec2 s0 = dFdx(vU), s1 = dFdy(vU);
        vec3 a1 = cross(q1, normal), a0 = cross(normal, q0); vec3 T = a1 * s0.x + a0 * s1.x, B = a1 * s0.y + a0 * s1.y;
        float dt = max(dot(T, T), dot(B, B)); float sc = dt == 0. ? 0. : inversesqrt(dt);
        normal = normalize(T * (n2.x * sc) + B * (n2.y * sc) + normal);
      }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += lit;' + (low ? `totalEmissiveRadiance += diffuseColor.rgb * ${AMB} + cGl * vec3(.012, .013, .018);` : ''));
  };
  return m;
}

class Soup {                                   // grows quads into one geometry per block
  constructor() { this.p = []; this.n = []; this.u = []; this.b = []; this.t = []; this.i = []; }
  quad(a, b, c, d, n, uv, B, T) {
    const k = this.p.length / 3; this.p.push(...a, ...b, ...c, ...d);
    for (let j = 0; j < 4; j++) { this.n.push(...n); this.b.push(...B); this.t.push(...T); }
    this.u.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]); this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  // side: 0 +x, 1 -x, 2 +z, 3 -z ; walls span a..b along the other axis
  wall(side, at, a, b, y0, y1, uv, B, T) {
    if (side === 0) this.quad([at, y0, b], [at, y0, a], [at, y1, a], [at, y1, b], [1, 0, 0], uv, B, T);
    if (side === 1) this.quad([at, y0, a], [at, y0, b], [at, y1, b], [at, y1, a], [-1, 0, 0], uv, B, T);
    if (side === 2) this.quad([a, y0, at], [b, y0, at], [b, y1, at], [a, y1, at], [0, 0, 1], uv, B, T);
    if (side === 3) this.quad([b, y0, at], [a, y0, at], [a, y1, at], [b, y1, at], [0, 0, -1], uv, B, T);
  }
  box(x0, x1, y0, y1, z0, z1, T, B = [-1, 0, 1, 1], bottom = true) {
    const z = [0, 0, 1, 1];
    this.wall(0, x1, z0, z1, y0, y1, z, B, T); this.wall(1, x0, z0, z1, y0, y1, z, B, T); this.wall(2, z1, x0, x1, y0, y1, z, B, T); this.wall(3, z0, x0, x1, y0, y1, z, B, T);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], z, B, T);
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], z, B, T.map(v => v * .5));
  }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('uv', f(this.u, 2)); g.setAttribute('aB', f(this.b, 4)); g.setAttribute('aT', f(this.t, 3));
    g.setIndex(this.i); g.computeBoundingSphere(); return g;
  }
}

const city = {};       // facts shared between the builders

// ---------- one super-tile of props, all in tile coordinates ----------
const items = {};      // type -> [x, y, z, rot, scale]
const solids = [];     // circles the player bumps into: x, z, r
const boards = [];     // x, y, z, rot, w, h, which
const lampHeads = [];
export const signals = [];
const put = (t, x, y, z, r = 0, s = 1, rad = 0) => { (items[t] ||= []).push([x, y, z, r, s]); if (rad) solids.push([mod(x, L), mod(z, L), rad]); };

function tower(S, x0, x1, z0, z1, floors, kind, R, faces, opt = {}) {
  const F = FACADE[kind], seed = R() * 50 | 0, g = .62 + R() * .5, warm = R() * .12;
  const T = [g * (1 + warm), g, g * (1 - warm)], B = [F.id, seed, F.c, F.r];
  const trim = kind === 'glass' ? [.03, .035, .04] : kind === 'brick' ? lin(R() < .5 ? '#5d4a3f' : '#3b3f3a') : lin('#8f8573').map(v => v * g);
  let y = SHOP_H, w0 = [x0, x1, z0, z1], left = floors;
  const tiers = kind === 'glass' || floors < 17 ? [floors] : [Math.round(floors * .5), Math.round(floors * .28), floors - Math.round(floors * .5) - Math.round(floors * .28)];
  // street level
  for (const [side, at, a, b] of [[0, x1, z0, z1], [1, x0, z0, z1], [2, z1, x0, x1], [3, z0, x0, x1]]) {
    const f = faces.includes(side), n = Math.max(1, Math.round((b - a) / 4.7)), w = (b - a) / n, out = side === 0 || side === 2 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const s0 = a + i * w, s1 = s0 + w, k = SHOP0 + (R() * SHOPS | 0);
      if (!f) { S.wall(side, at, s0, s1, 0, SHOP_H, [0, 0, 1, 1], [-1, 0, 1, 1], trim); continue; }
      S.wall(side, at, s0, s1, 0, SHOP_H, [0, 0, 1, 1], [k, seed, 1, 1], [1, 1, 1]);
      const pil = (c, hw, d, ya, yb, col, em) => { const lo = Math.min(at, at + out * d), hi = Math.max(at, at + out * d); side < 2 ? S.box(lo, hi, ya, yb, c - hw, c + hw, col, em) : S.box(c - hw, c + hw, ya, yb, lo, hi, col, em); };
      pil(s0, .2, .16, 0, SHOP_H - .1, trim.map(v => v * .8)); if (i === n - 1) pil(s1, .2, .16, 0, SHOP_H - .1, trim.map(v => v * .8));
      pil((s0 + s1) / 2, w / 2, .3, SHOP_H - .22, SHOP_H + .16, trim); pil((s0 + s1) / 2, w / 2 - .2, .1, 0, .34, [.03, .03, .032]);
      if (R() < .26) {          // canvas awning
        const c = lin(['#7a1417', '#0f4a2c', '#14315f', '#1a1a1a', '#8a5a12'][R() * 5 | 0]), d = 1.25, q = (u, o, yy) => side < 2 ? [at + out * o, yy, u] : [u, yy, at + out * o];
        const A = [q(s0 + .25, .06, 3.35), q(s1 - .25, .06, 3.35), q(s1 - .25, d, 2.72), q(s0 + .25, d, 2.72)], D = [q(s0 + .25, d, 2.72), q(s1 - .25, d, 2.72), q(s1 - .25, d, 2.45), q(s0 + .25, d, 2.45)];
        const nn = side < 2 ? [out * .45, .89, 0] : [0, .89, out * .45], nf = side < 2 ? [out, 0, 0] : [0, 0, out], z = [0, 0, 1, 1], e = [-1, 0, 1, 1];
        S.quad(A[0], A[1], A[2], A[3], nn, z, e, c); S.quad(A[3], A[2], A[1], A[0], nn.map(v => -v), z, e, c.map(v => v * .7)); S.quad(D[0], D[1], D[2], D[3], nf, z, e, c); S.quad(D[3], D[2], D[1], D[0], nf.map(v => -v), z, e, c.map(v => v * .6));
      }
      if (R() < .24) {          // neon blade sign standing off the wall
        const h = 3 + R() * 2.4, o = .35;
        const bl = (d0, d1, hw, ya, yb, col, em) => { const lo = Math.min(at + out * d0, at + out * d1), hi = Math.max(at + out * d0, at + out * d1); side < 2 ? S.box(lo, hi, ya, yb, s0 + .5 - hw, s0 + .5 + hw, col, em) : S.box(s0 + .5 - hw, s0 + .5 + hw, ya, yb, lo, hi, col, em); };
        bl(o, o + .95, .09, 4.9, 4.9 + h, [.03, .03, .035]); const k = R() * 8 | 0, u = [k / 8, 0, (k + 1) / 8, 1], B2 = [NEON, 0, 1, 1], W1 = [1, 1, 1], p0 = at + out * o, p1 = at + out * (o + .95), a0 = Math.min(p0, p1), a1 = Math.max(p0, p1), c0 = s0 + .5;
        if (side < 2) { S.wall(2, c0 + .1, a0, a1, 4.9, 4.9 + h, u, B2, W1); S.wall(3, c0 - .1, a0, a1, 4.9, 4.9 + h, u, B2, W1); } else { S.wall(0, c0 + .1, a0, a1, 4.9, 4.9 + h, u, B2, W1); S.wall(1, c0 - .1, a0, a1, 4.9, 4.9 + h, u, B2, W1); }
        bl(0, o, .03, 5.2, 5.26, [.05, .05, .05]);
      }
    }
  }
  // the shaft, stepping back like the zoning law asks
  tiers.forEach((fl, ti) => {
    if (fl <= 0) return;
    const [a0, a1, b0, b1] = w0, h = fl * F.h, off = [(R() * F.c | 0) / F.c, (R() * F.r | 0) / F.r];
    for (const [side, at, a, b] of [[0, a1, b0, b1], [1, a0, b0, b1], [2, b1, a0, a1], [3, b0, a0, a1]]) {
      const c = Math.max(1, Math.round((b - a) / F.w)); S.wall(side, at, a, b, y, y + h, [off[0], off[1], off[0] + c / F.c, off[1] + fl / F.r], B, T);
    }
    y += h; left -= fl;
    const cor = kind === 'glass' ? [[.06, .5]] : [[.18, .3], [.42, .28], [.6, .22], [.34, .5]]; let cy = y - .5;
    for (const [o, hh] of cor) { S.box(a0 - o, a1 + o, cy, cy + hh, b0 - o, b1 + o, trim); cy += hh; }
    S.quad([a0, y + .1, b1], [a1, y + .1, b1], [a1, y + .1, b0], [a0, y + .1, b0], [0, 1, 0], [0, 0, 1, 1], [-1, 0, 1, 1], [.05, .048, .045]);
    if (kind !== 'glass' && ti === tiers.length - 1) { S.box(a0, a1, y, y + 1.1, b0, b0 + .3, trim); S.box(a0, a1, y, y + 1.1, b1 - .3, b1, trim); S.box(a0, a0 + .3, y, y + 1.1, b0, b1, trim); S.box(a1 - .3, a1, y, y + 1.1, b0, b1, trim); }
    const ix = (a1 - a0) * .14, iz = (b1 - b0) * .14; w0 = [a0 + ix, a1 - ix, b0 + iz, b1 - iz];
  });
  return { y, w0, F };
}

function spire(S, cx, cz, y, s = 1, col = [2.2, 1.1, .35]) {
  let w = 7 * s; const e = [-2, 0, 1, 1];
  for (let i = 0; i < 4; i++) { S.box(cx - w, cx + w, y, y + 7 * s, cz - w, cz + w, [.30, .28, .25]); S.box(cx - w - .1, cx + w + .1, y + 5.6 * s, y + 6.6 * s, cz - w - .1, cz + w + .1, col, e); y += 7 * s; w *= .72; }
  S.box(cx - 1.1 * s, cx + 1.1 * s, y, y + 16 * s, cz - 1.1 * s, cz + 1.1 * s, col.map(v => v * .5), e); y += 16 * s;
  S.box(cx - .3, cx + .3, y, y + 18 * s, cz - .3, cz + .3, [.4, .4, .42]); S.box(cx - .5, cx + .5, y + 18 * s, y + 18 * s + 1, cz - .5, cz + .5, [4, .2, .15], e);
}

function buildBlock(i, j) {
  const R = rng(i * 91 + j * 1237 + 5), S = new Soup(), ox = i * P, oz = j * P;
  const X0 = FX, X1 = P - FX, Z0 = FZ, Z1 = P - FZ;               // local to the block corner
  const sq = (i === 0 || i === N - 1) && (j === 0 || j === N - 1);  // the four blocks round the square
  const mid = Math.min(i, N - 1 - i) + Math.min(j, N - 1 - j) <= 2;
  const lots = [], D = 23;
  for (const west of [true, false]) {
    let z = Z0; const cuts = [];
    while (z < Z1 - 1) { let w = 12.5 + R() * 13; if (Z1 - z - w < 11) w = Z1 - z; cuts.push([z, z + w]); z += w; }
    cuts.forEach(([a, b], k) => lots.push({ x0: west ? X0 : X1 - D, x1: west ? X0 + D : X1, z0: a, z1: b, faces: [west ? 1 : 0, ...(k === 0 ? [3] : []), ...(k === cuts.length - 1 ? [2] : [])], ave: true, corner: k === 0 || k === cuts.length - 1 }));
  }
  lots.push({ x0: X0 + D, x1: X1 - D, z0: Z0, z1: Z0 + 26, faces: [3] }, { x0: X0 + D, x1: X1 - D, z0: Z1 - 26, z1: Z1, faces: [2] });
  const land = i === 1 && j === 4 ? 1 : i === 4 && j === 1 ? 2 : 0;
  lots.forEach((l, k) => {
    let kind, fl; const r = R();
    if (sq) { kind = r < .45 ? 'glass' : 'deco'; fl = 13 + R() * 26 | 0; }
    else if (mid && r < .5) { kind = R() < .45 ? 'glass' : 'deco'; fl = 14 + R() * 30 | 0; }
    else { kind = ['brick', 'loft', 'prewar', 'brick', 'prewar'][R() * 5 | 0]; fl = kind === 'loft' ? 4 + R() * 4 | 0 : kind === 'brick' ? 4 + R() * 4 | 0 : 6 + R() * 11 | 0; }
    if (land === 1 && k === 1) { kind = 'deco'; fl = 62; } if (land === 2 && k === 1) { kind = 'glass'; fl = 70; }
    const t = tower(S, l.x0, l.x1, l.z0, l.z1, fl, kind, R, l.faces), cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
    if (land && k === 1) spire(S, cx, cz, t.y, .9, land === 1 ? [2.6, 1.3, .35] : [.5, 1.2, 2.6]);
    else if (fl < 14 && R() < .75) put('waterTower', ox + cx + (R() - .5) * 6, t.y, oz + cz + (R() - .5) * 4, R() * 6, 1);
    if (fl < 24) put('rooftopClutter' + (k % 3), ox + cx - 4, t.y + .1, oz + cz - 3, R() * 6, 1);
    if (kind === 'prewar' && fl < 12) {            // real iron on the walk-ups
      const side = l.faces[0], F = t.F, at = side === 1 ? l.x0 : side === 0 ? l.x1 : side === 3 ? l.z0 : l.z1;
      const c = side < 2 ? cz : cx, rot = [Math.PI / 2, -Math.PI / 2, 0, Math.PI][side];
      for (let f = 0; f < Math.min(fl, 8) - 1; f++) { const yy = SHOP_H + .9 + f * F.h; side < 2 ? put('fireEscapeUnit', ox + at, yy, oz + c, rot, F.h / 3.4) : put('fireEscapeUnit', ox + c, yy, oz + at, rot, F.h / 3.4); }
    }
    if (kind !== 'glass') for (let q = 0; q < 5; q++) {               // window units
      const side = l.faces[0], F = t.F, a = side < 2 ? l.z0 : l.x0, b = side < 2 ? l.z1 : l.x1, n = Math.round((b - a) / F.w), u = a + ((R() * n | 0) + .5) * (b - a) / n;
      const f = R() * Math.min(7, fl) | 0, yy = SHOP_H + f * F.h + F.h * .27, at = side === 1 ? l.x0 : side === 0 ? l.x1 : side === 3 ? l.z0 : l.z1, rot = [Math.PI / 2, -Math.PI / 2, 0, Math.PI][side];
      side < 2 ? put('acUnit', ox + at, yy, oz + u, rot) : put('acUnit', ox + u, yy, oz + at, rot);
    }
    if (l.ave && !sq && R() < .22) {                                   // a lone billboard over the avenue
      const side = l.faces[0], rot = side === 0 ? Math.PI / 2 : -Math.PI / 2, at = side === 0 ? l.x1 + .5 : l.x0 - .5;
      if (fl > 8) boards.push([ox + at, 9 + R() * 6, oz + cz, rot, 6.2, 11, 1 + (R() * 2 | 0)]);
    }
  });

  // ---------- pavement furniture; sides of this block: west walk of avenue i+1 etc. ----------
  for (const [ax, dir] of [[RA, 1], [P - RA, -1]]) {               // two avenue sidewalks
    const cx = ox + ax + dir * .8, toRoad = dir === 1 ? -Math.PI / 2 : Math.PI / 2;
    for (let k = 0; k < 4; k++) { const z = oz + 10.5 + k * 21; put('lampPost', cx, CURB, z, toRoad, 1, .3); lampHeads.push([cx - dir * 2.4, 8.25, z]); }
    let z = oz + 13;
    const pool = ['hydrant', 'trashCan', 'trashBags0', 'trashBags1', 'newsBoxes', 'mailbox', 'streetTree0', 'streetTree1', 'parkingMeter', 'parkingMeter', 'phoneBooth', 'planter', 'bench', 'trashBags2'];
    while (z < oz + P - 13) {
      const t = pool[R() * pool.length | 0], lampNear = Math.abs(mod(z - oz - 10.5, 21)) < 1.6 || Math.abs(mod(z - oz - 10.5, 21) - 21) < 1.6;
      if (!lampNear) put(t, cx + dir * (t.startsWith('street') ? .25 : 0), CURB, z, toRoad + (R() - .5) * .12, 1, t === 'phoneBooth' ? .6 : t.startsWith('trashB') ? .8 : t === 'newsBoxes' || t === 'bench' ? .7 : .35);
      z += 4 + R() * 6;
    }
    if (R() < .35) { const z0 = oz + 26 + R() * 14; for (let k = 0; k < 4; k++) put('scaffoldShed', ox + (dir === 1 ? FX - 2.15 : P - FX + 2.15), CURB, z0 + k * 5, toRoad, 1); }
    else if (R() < .5) put('subwayEntrance', cx + dir * .75, CURB, oz + 60, 0, 1, 1.5);
  }
  for (const [az, dir] of [[RS, 1], [P - RS, -1]]) {               // two street sidewalks
    const cz = oz + az + dir * .7, toRoad = dir === 1 ? Math.PI : 0;
    for (let k = 1; k < 4; k++) { put('lampPost', ox + k * 21, CURB, cz, toRoad, 1, .3); lampHeads.push([ox + k * 21, 8.25, cz - dir * 2.4]); }
    for (let x = ox + 26; x < ox + P - 18; x += 6 + R() * 8) { const t = ['streetTree0', 'streetTree1', 'trashBags0', 'trashBags2', 'hydrant', 'planter', 'trashCan'][R() * 7 | 0]; if (Math.abs(mod(x - ox, 21)) > 1.6 && Math.abs(mod(x - ox, 21) - 21) > 1.6) put(t, x, CURB, cz, toRoad, 1, .4); }
  }
  // signals on the far-right corners, steam and cones in the road
  for (const [x, z, r, ave] of [[RA + .7, P - RS - .7, -Math.PI / 2, 1], [P - RA - .7, RS + .7, Math.PI / 2, 1], [RA + .7, RS + .7, Math.PI, 0], [P - RA - .7, P - RS - .7, 0, 0]]) { put('trafficLight', ox + x, CURB, oz + z, r, 1, .3); signals.push([ox + x, oz + z, r, ave]); }
  if (R() < .5) { const z = oz + 24 + R() * 34; put('steamStack', ox, 0, z, 0, 1, .6); steam.push([ox, 2.9, z]); for (const [a, b] of [[1.3, 1.6], [-1.3, 1.6], [1.3, -1.6], [-1.3, -1.6]]) put('cone', ox + a, 0, z + b); }
  if (R() < .6) steam.push([ox + 28 + R() * 26, .05, oz]);
  if (sq) {
    const sx = i === 0 ? 1 : -1, sz = j === 0 ? 1 : -1, wx = sx * (FX - .5), wz = sz * (FZ - .5), ry = sx > 0 ? -Math.PI / 2 : Math.PI / 2, rs = sz > 0 ? Math.PI : 0, k = (i ? 1 : 0) + (j ? 2 : 0);
    const B = [[wx, 7.2, sz * 15.5, ry, 8, 14.2, 1 + k % 2], [wx, 7.4, sz * 30, ry, 17, 9.6, 0], [wx, 18.4, sz * 30, ry, 17, 9.6, 3], [wx, 7.2, sz * 45, ry, 8, 14.2, 2 - k % 2], [wx, 23.4, sz * 15.5, ry, 8, 14.2, 2 - k % 2], [wx, 24, sz * 46, ry, 8, 14.2, 1 + k % 2],
      [sx * 19, 7.2, wz, rs, 8, 14.2, 2 - k % 2], [sx * 19, 23, wz, rs, 8, 14.2, 1 + k % 2], [wx, 5.1, sz * 30, ry, 40, 1.5, 4]];
    boards.push(...B);
  }
  const m = S.geometry(); return m;
}
const steam = [];

// ---------- sheets of instances that only hold what is near the player ----------
export class Swarm {
  constructor(geo, mat, list, radius, layer = 0) {
    this.list = list.map(q => { const m = new THREE.Matrix4().makeRotationY(q[3]); m.scale(new THREE.Vector3(q[4], q[4], q[4])); return m.elements.slice(); });
    this.src = list; this.radius = radius; const cap = Math.max(1, Math.min(list.length, Math.ceil(list.length * Math.min(1, (radius * 2.3 / L) ** 2) + 24)));
    this.cap = cap; this.mesh = new THREE.InstancedMesh(geo, mat, cap); this.mesh.frustumCulled = false; this.mesh.layers.set(layer); this.mesh.count = 0;
  }
  refresh(px, pz) {
    const a = this.mesh.instanceMatrix.array, r2 = this.radius ** 2; let n = 0;
    for (let i = 0; i < this.src.length && n < this.cap; i++) {
      const q = this.src[i], x = near(q[0], px), z = near(q[2], pz); if ((x - px) ** 2 + (z - pz) ** 2 > r2) continue;
      const m = this.list[i], o = n * 16; for (let k = 0; k < 12; k++) a[o + k] = m[k]; a[o + 12] = x; a[o + 13] = q[1]; a[o + 14] = z; a[o + 15] = 1; n++;
    }
    this.mesh.count = n; this.mesh.visible = n > 0; this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- the wet street ----------
function streetMaterial(tex, U, walk, low) {
  const taps = low ? 1 : 3;
  const m = low ? new THREE.MeshLambertMaterial() : new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: walk ? .55 : .35 });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { tAsp: { value: tex.asphalt }, tWalk: { value: tex.walk }, tNoi: { value: tex.noise } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vG; varying vec4 vR; uniform mat4 reflMat;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
      vec4 gw = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        gw = instanceMatrix * gw;
      #endif
      gw = modelMatrix * gw; vG = gw.xyz; vR = reflMat * gw;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vG; varying vec4 vR; uniform sampler2D tAsp, tWalk, tNoi, tRefl; uniform float uTime, uRain;
      float band(float x, float a, float b, float w){ return smoothstep(a - w, a + w, x) * (1. - smoothstep(b - w, b + w, x)); }`)
      .replace('#include <map_fragment>', `
      vec2 g = vG.xz; vec2 rc = g - round(g / ${P}.) * ${P}.; vec2 ab = abs(rc); float fw = clamp(length(fwidth(g)), .004, .5);
      vec4 n1 = texture2D(tNoi, g / 23.), n2 = texture2D(tNoi, g / 5.7 + .3), n3 = texture2D(tNoi, g / 71.);
      float wet, pud; vec2 hN = vec2(0.);
      ${walk ? `
      vec3 col = texture2D(tWalk, g / 3.).rgb; col = mix(col, texture2D(tWalk, g.yx / 3. + .5).rgb, step(.5, cHash(floor(g / 3.)))) ;
      vec2 e = vec2(min(ab.x, 100.), ab.y); float dRoad = min(max(ab.x - ${RA}., 0.) , max(ab.y - ${RS}., 0.));
      col *= vec3(.62, .60, .57) * (.72 + .5 * n1.r); float curb = 1. - smoothstep(.26, .30, min(ab.x - ${RA}., ab.y - ${RS}.));
      col = mix(col, vec3(.30, .29, .27) * (.7 + .5 * n2.g), curb * .8);
      pud = smoothstep(.56, .66, n1.g * .7 + n3.r * .4) * .75; wet = .55;
      if (vG.y < .12) { col *= .55; pud = 0.; }`
      : `
      vec3 col = mix(texture2D(tAsp, g / 4.6).rgb, texture2D(tAsp, g.yx / 7.3 + .37).rgb, smoothstep(.42, .58, n1.b));
      col *= mix(vec3(.62, .60, .58), vec3(1.02, 1., .98), n3.g) * .78;
      float av = step(ab.y, ${RS}. + .001) , st = step(ab.x, ${RA}. + .001);
      float onA = st * smoothstep(${RS + 4.4}, ${RS + 4.5}, ab.y), onS = (1. - st) * smoothstep(${RA + 4.4}, ${RA + 4.5}, ab.x) * step(ab.y, ${RS}.);
      float w = max(fw * .6, .012), pY = 0., pW = 0.;
      pY += onA * band(ab.x, .11, .23, w);
      pW += onA * band(ab.x, 3.05, 3.17, w) * step(fract(g.y / 9.), .36);
      pW += onA * band(ab.x, 5.72, 5.82, w);
      pW += st * band(ab.y, ${RS + 4.7}, ${RS + 5.15}, w) * step(.28, ab.x) * step(0., rc.x * rc.y);
      pW += (1. - st) * step(ab.y, ${RS}.) * (band(ab.x, ${RA + 4.7}, ${RA + 5.15}, w) * step(rc.x * rc.y, 0.) + smoothstep(${RA + 5.1}, ${RA + 5.2}, ab.x) * (band(ab.y, 0., .07, w) * step(fract(g.x / 6.), .5)));
      float cwA = st * band(ab.y, ${RS + .6}, ${RS + 3.6}, w), cwS = (1. - st) * step(ab.y, ${RS}.) * band(ab.x, ${RA + .6}, ${RA + 3.6}, w);
      pW += cwA * band(fract(rc.x / 1.25 + .5), .24, .76, w / 1.25) + cwS * band(fract(rc.y / 1.25 + .5), .24, .76, w / 1.25);
      float wear = smoothstep(.22, .62, n2.r * .75 + n1.a * .35 + .06); pW = clamp(pW, 0., 1.) * wear; pY = clamp(pY, 0., 1.) * wear;
      col = mix(col, vec3(.62, .61, .58) * (.75 + .4 * n2.b), pW * .82); col = mix(col, vec3(.66, .40, .06) * (.75 + .4 * n2.b), pY * .85);
      vec2 mh = mod(g + vec2(4.2, 11.), vec2(${P / 2}., 28.)) - vec2(4., 5.); float md = length(mh);          // manhole covers
      float mhm = 1. - smoothstep(.42, .43 + fw * .3, md); vec2 mg = abs(fract(mh * 9.) - .5); col = mix(col, vec3(.055, .05, .048) * (.6 + 1.2 * step(.18, min(mg.x, mg.y))), mhm); col *= 1. - .7 * band(md, .42, .46, .01);
      float gut = max(smoothstep(${RA}. - 1.5, ${RA}., ab.x) * st, smoothstep(${RS}. - 1.3, ${RS}., ab.y) * (1. - st)); col *= 1. - gut * .35;
      pud = smoothstep(.50, .60, n1.g * .62 + n3.r * .36 + gut * .12 + .03); wet = .8;`}
      vec4 rp = texture2D(tNoi, g / 1.9 + uTime * .012), rq = texture2D(tNoi, g / .9 - uTime * .02);
      hN = (rp.rg + rq.gb - .98) * mix(.10, .018, pud);
      col *= mix(1. - .42 * wet, .30, pud); diffuseColor.rgb = col;
      float wR = mix(.62 - .22 * wet + (n2.a - .5) * .3, .06, pud);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(wR, ${walk ? '.34' : '.30'}, 1.);`)
      .replace('#include <normal_fragment_maps>', `{ vec4 na = texture2D(tNoi, g / .42); vec2 b = (na.rg - .48) * mix(.55, .0, pud) + hN; float up = step(.5, abs((vec4(normal, 0.) * viewMatrix).y));
        normal = normalize(normal + up * mat3(viewMatrix) * vec3(b.x, 0., b.y) * (1. - smoothstep(18., 60., length(vViewPosition)) * .8)); }`)
      .replace('#include <emissivemap_fragment>', low ? `totalEmissiveRadiance += diffuseColor.rgb * ${AMB} * .6;` : '')
      .replace('#include <opaque_fragment>', `{
        vec3 V = normalize(cameraPosition - vG); float nv = clamp(V.y, 0., 1.); float fr = .035 + .965 * pow(1. - nv, 4.2);
        vec2 uvR = vR.xy / vR.w + hN * vec2(.55, 1.4) * (.35 + 3. / (3. + vR.w));
        float bl = mix(3.6, .4, pud), st2 = mix(.026, .0035, pud); vec3 rf = vec3(0.); float wS = 0.;
        for (int i = -${taps}; i <= ${taps}; i++) { float f = float(i) * ${low ? '2.' : '1.'}, k = exp(-f * f * .14); vec2 o = uvR + vec2((n2.b - .5) * st2 * .5, f * st2);
          rf += min(textureLod(tRefl, clamp(o, .002, .998), bl).rgb, vec3(5.)) * k; wS += k; }
        rf /= wS; float amt = fr * mix(.62 * wet, 1.25, pud) * step(${walk ? '.12' : '-1.'}, vG.y);
        outgoingLight += rf * amt * 1.35; }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'street' + walk; return m;
}

function slabGeometry() {                      // a block of pavement with rounded, stepped kerbs
  const w = P - 2 * RA, d = P - 2 * RS, r = 3, s = new THREE.Shape(); s.moveTo(r, 0); s.lineTo(w - r, 0); s.absarc(w - r, r, r, -Math.PI / 2, 0); s.lineTo(w, d - r); s.absarc(w - r, d - r, r, 0, Math.PI / 2); s.lineTo(r, d); s.absarc(r, d - r, r, Math.PI / 2, Math.PI); s.lineTo(0, r); s.absarc(r, r, r, Math.PI, Math.PI * 1.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: CURB, bevelEnabled: false, curveSegments: 8 }); g.rotateX(Math.PI / 2); g.translate(RA, CURB, RS); return g;
}

export function buildCity(scene, tex, tier) {
  const U = { reflMat: { value: new THREE.Matrix4() }, tRefl: { value: null }, uTime: { value: 0 }, uRain: { value: 1 } };
  tex.noise = noiseTexture();
  const size = tier === 'low' ? 512 : 1024;
  const facMat = buildingMaterial(layerArray([...tex.layers, neonSheet(size)], size, true), layerArray([...tex.packs, flatPack(size)], size, false), tier === 'low');
  const blocks = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const m = new THREE.Mesh(buildBlock(i, j), facMat); m.userData.o = [i * P, j * P]; m.userData.c = [i * P + P / 2, j * P + P / 2]; m.renderOrder = 3; scene.add(m); blocks.push(m); }

  const V = { vertexColors: true };
  const plain = () => { const m = new THREE.MeshLambertMaterial(V); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ${AMB};`); }; return m; }, low = tier === 'low';
  const mats = { solid: low ? plain() : new THREE.MeshStandardMaterial({ ...V, roughness: .72, metalness: 0 }), metal: low ? plain() : new THREE.MeshStandardMaterial({ ...V, roughness: .34, metalness: .55 }), glow: new THREE.MeshBasicMaterial({ ...V, fog: true }) };
  const range = { lampPost: 230, trafficLight: 170, waterTower: 260, rooftopClutter: 200, fireEscapeUnit: 95, acUnit: 60, scaffoldShed: 110, streetTree: 120, subwayEntrance: 90 };
  // light mode: shorter reach, and only the glowing parts show up in the wet street
  const near_ = { lampPost: 105, trafficLight: 90, waterTower: 125, rooftopClutter: 60, fireEscapeUnit: 42, acUnit: 26, scaffoldShed: 50, streetTree: 46, subwayEntrance: 50 };
  const swarms = [];
  for (const key of Object.keys(items)) {
    const m = key.match(/^(\D+)(\d?)$/), geo = PROPS[m[1]](m[1] === 'subwayEntrance' ? { flat: true } : m[2] === '' ? undefined : +m[2] + 3), R = low ? near_[m[1]] || 34 : range[m[1]] || 62;
    if (m[1] === 'trafficLight') city.lampDefs = geo.lamps;
    for (const part of ['solid', 'metal', 'glow']) if (geo[part]) { const big = (!low && R > 150) || part === 'glow'; const s = new Swarm(geo[part], mats[part], items[key], low && part === 'glow' ? R * 1.5 : R, big ? 0 : 1); if (part !== 'glow' && R < 120 && !low) s.mesh.castShadow = true; if (part !== 'glow') s.mesh.receiveShadow = !low; s.mesh.renderOrder = 2; scene.add(s.mesh); swarms.push(s); }
  }

  // ---------- billboards ----------
  const plane = new THREE.PlaneGeometry(1, 1), boardMats = tex.ads.map((t, i) => {
    t.anisotropy = 8; if (i === 4) t.wrapS = THREE.RepeatWrapping;
    const m = new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.75, 1.75, 1.75) });
    m.onBeforeCompile = s => { s.uniforms.uTime = U.uTime;
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <map_fragment>', `
        vec2 bu = vMapUv; ${i === 4 ? 'bu.x = bu.x * 1.6 + uTime * .035;' : 'float gl = step(.985, fract(sin(floor(uTime * 9.) + 3.) * 437.5)) * .012; bu.x += gl * sin(bu.y * 60.);'}
        vec4 sd = texture2D(map, bu); vec2 px = vMapUv * ${i === 4 ? 'vec2(1200., 46.)' : i === 0 || i === 3 ? 'vec2(400., 225.)' : 'vec2(225., 400.)'};
        vec2 lf = abs(fract(px) - .5); float fa = clamp(1.6 - length(fwidth(px)) * 2.2, 0., 1.); sd.rgb *= mix(1., (1. - smoothstep(.30, .48, max(lf.x, lf.y))) * 1.7, fa); diffuseColor *= sd;`); };
    m.customProgramCacheKey = () => 'ad' + i; return m; });
  const frameG = new THREE.BoxGeometry(1, 1, 1), frameM = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: .5, metalness: .6 });
  const byAd = tex.ads.map((_, i) => boards.filter(b => b[6] === i)), sheets = [];
  const sheet = (geo, mat, list, off, pad, dep) => { const im = new THREE.InstancedMesh(geo, mat, list.length); im.frustumCulled = false; scene.add(im); sheets.push({ im, list, off, pad, dep }); };
  byAd.forEach((l, i) => l.length && sheet(plane, boardMats[i], l, .02, 0, 1)); sheet(frameG, frameM, boards, -.32, .35, .6);
  const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const placeBoards = (px, pz) => { for (const s of sheets) { s.list.forEach((b, i) => { Q.setFromAxisAngle(UP, b[3]); v1.set(near(b[0], px) + Math.sin(b[3]) * s.off, b[1] + b[5] / 2, near(b[2], pz) + Math.cos(b[3]) * s.off); v2.set(b[4] + s.pad, b[5] + s.pad, s.dep); s.im.setMatrixAt(i, M.compose(v1, Q, v2)); }); s.im.instanceMatrix.needsUpdate = true; } };

  // ---------- ground ----------
  const roadG = new THREE.PlaneGeometry(640, 640, 32, 32); roadG.rotateX(-Math.PI / 2);
  const road = new THREE.Mesh(roadG, streetMaterial(tex, U, false, tier === 'low')); road.receiveShadow = true; road.layers.set(2); road.renderOrder = 4; scene.add(road);
  const slabs = new THREE.InstancedMesh(slabGeometry(), streetMaterial(tex, U, true, tier === 'low'), 64); slabs.receiveShadow = true; slabs.frustumCulled = false; slabs.layers.set(2); slabs.renderOrder = 4; scene.add(slabs);

  // ---------- lamp halos and signal lenses ----------
  const soft = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); [[0, 1], [.08, .55], [.22, .2], [.5, .055], [1, 0]].forEach(([o, a]) => r.addColorStop(o, `rgba(255,255,255,${a})`)); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const halo = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ map: soft, color: new THREE.Color(1.5, .72, .25), size: 5.2, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
  halo.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lampHeads.length * 3), 3)); halo.frustumCulled = false; halo.layers.set(1); scene.add(halo);
  const defs = city.lampDefs || [], lens = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14), new THREE.MeshBasicMaterial({ color: 0xffffff }), Math.max(1, 26 * defs.length)); lens.frustumCulled = false; scene.add(lens);
  const cols = { red: new THREE.Color(5, .22, .12), yellow: new THREE.Color(4, 2, .15), green: new THREE.Color(.15, 3.6, 1.7), off: new THREE.Color(.03, .03, .03) };

  // ---------- steam ----------
  const SN = tier === 'low' ? 9 : 16, stM = new THREE.InstancedMesh(plane, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { tN: { value: tex.noise }, uTime: U.uTime },
    vertexShader: `varying vec2 vUv; varying float vA; varying float vS; uniform float uTime; void main(){ vUv = uv; vec4 b = instanceMatrix[3]; float s = instanceMatrix[0].x; float t = fract(uTime * .13 + s); vS = s; vA = smoothstep(0., .12, t) * (1. - smoothstep(.35, 1., t));
      float sz = 1. + t * 5.5; vec4 c = viewMatrix * vec4(b.xyz + vec3(sin(s * 40.) * .4 + t * 2.4, t * 6.5, cos(s * 31.) * .4 + t * 1.1), 1.); c.xy += position.xy * sz; gl_Position = projectionMatrix * c; }`,
    fragmentShader: `uniform sampler2D tN; uniform float uTime; varying vec2 vUv; varying float vA; varying float vS; void main(){ vec2 p = vUv - .5; float r = 1. - smoothstep(.08, .5, length(p)); float n = texture2D(tN, vUv * .32 + vS * 7. + vec2(0., -uTime * .03)).r; gl_FragColor = vec4(vec3(.62, .40, .25) * .75, r * smoothstep(.28, .8, n) * vA * .42); }`
  }), steam.length * SN); stM.frustumCulled = false; stM.layers.set(1); scene.add(stM); stM.renderOrder = 5;

  // ---------- sky and the far skyline ----------
  const sky = new THREE.Group(); scene.add(sky);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { tN: { value: tex.noise }, uTime: U.uTime },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 vD; uniform sampler2D tN; uniform float uTime; void main(){ float h = max(vD.y, 0.); vec3 c = mix(vec3(.105, .064, .040), vec3(.014, .017, .034), pow(h, .42)); vec2 q = vD.xz / (h + .22); float cl = texture2D(tN, q * .10 + uTime * .0012).r * .65 + texture2D(tN, q * .31 - uTime * .002).g * .35; c += vec3(.075, .044, .030) * smoothstep(.38, .75, cl) * (1. - h * .55); gl_FragColor = vec4(c, 1.); }` }));
  dome.renderOrder = 6; sky.add(dome);
  tex.skyline.wrapS = THREE.MirroredRepeatWrapping; tex.skyline.repeat.set(4, 1);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(560, 560, 150, 64, 1, true), new THREE.MeshBasicMaterial({ map: tex.skyline, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, color: new THREE.Color(.62, .50, .44) }));
  ring.position.y = 68; ring.renderOrder = -9; sky.add(ring);

  // ---------- drizzle ----------
  const RN = tier === 'low' ? 700 : 2200, rp = new Float32Array(RN * 6), rs = new Float32Array(RN * 2);
  for (let i = 0; i < RN; i++) { const x = Math.random() * 40, y = Math.random() * 18, z = Math.random() * 40; rp.set([x, y, z, x, y, z], i * 6); rs[i * 2 + 1] = 1; }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); rg.setAttribute('e', new THREE.BufferAttribute(rs, 1));
  const rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: U.uTime },
    vertexShader: `attribute float e; uniform float uTime; varying float vA; void main(){ vec3 p = position; p.y -= uTime * 13.; vec3 c = cameraPosition; p = mod(p - c + vec3(20., 9., 20.), vec3(40., 18., 40.)) + c - vec3(20., 9., 20.); p += e * vec3(.02, .42, .01); vA = (1. - smoothstep(6., 20., length(p.xz - c.xz))); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
    fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(vec3(.62, .52, .44) * .13 * vA, 1.); }' })); rain.frustumCulled = false; rain.layers.set(1); scene.add(rain);

  let last = [1e9, 1e9], sigKey = '';
  return {
    U, blocks, solids, mats, soft,
    update(px, pz, t, phase, force) {
      U.uTime.value = t; sky.position.set(px, 0, pz);
      const move = Math.hypot(px - last[0], pz - last[1]) > 8 || force;
      if (move) {
        last = [px, pz]; road.position.set(Math.round(px / P) * P, 0, Math.round(pz / P) * P);
        for (const b of blocks) b.position.set(near(b.userData.c[0], px) - P / 2, 0, near(b.userData.c[1], pz) - P / 2);
        for (const s of swarms) s.refresh(px, pz);
        const bi = Math.floor(px / P), bj = Math.floor(pz / P); for (let k = 0; k < 64; k++) { M.makeTranslation((bi + k % 8 - 3) * P, 0, (bj + (k >> 3) - 3) * P); slabs.setMatrixAt(k, M); } slabs.instanceMatrix.needsUpdate = true;
        placeBoards(px, pz);
        const h = halo.geometry.attributes.position; lampHeads.forEach((l, i) => h.setXYZ(i, near(l[0], px), l[1], near(l[2], pz))); h.needsUpdate = true;
        steam.forEach((s, i) => { for (let k = 0; k < SN; k++) { M.makeTranslation(near(s[0], px), s[1], near(s[2], pz)); M.elements[0] = (k + (i * .37) % 1) / SN; stM.setMatrixAt(i * SN + k, M); } }); stM.instanceMatrix.needsUpdate = true;
      }
      if (move || phase.key !== sigKey) {
        sigKey = phase.key; let n = 0; const s = signals.map(q => [near(q[0], px), near(q[1], pz), q[2], q[3]]).map(q => [(q[0] - px) ** 2 + (q[1] - pz) ** 2, q]).sort((a, b) => a[0] - b[0]).slice(0, 26);
        for (const [, q] of s) for (const d of defs) {
          Q.setFromAxisAngle(UP, q[2]); v1.set(d.x + d.nx * .015, d.y + d.ny * .015, d.z + d.nz * .015).applyQuaternion(Q).add(v2.set(q[0], CURB, q[1]));
          M.makeRotationY(q[2] + Math.atan2(d.nx, d.nz)); M.scale(v2.set(d.r, d.r, d.r)); M.setPosition(v1); lens.setMatrixAt(n, M); lens.setColorAt(n, phase[q[3] ? 'ave' : 'str'] === d.color ? cols[d.color] : cols.off); n++;
        }
        lens.count = n; lens.instanceMatrix.needsUpdate = true; if (lens.instanceColor) lens.instanceColor.needsUpdate = true;
      }
    },
  };
}
