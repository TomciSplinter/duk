// The duck swarm: hundreds of skinned characters drawn as instances. Each clip is baked once
// into a texture of bone matrices, and every instance just points at the row it is on.
import * as THREE from 'three';
import { P, L, RA, RS, FX, FZ, CURB, mod, near, cell } from './light.js';
import { rng } from './city.js';

const FPS = 30;
const VERT_HEAD = `
attribute vec4 skinIndex; attribute vec4 skinWeight; attribute vec4 aAnim; attribute float aHue; uniform highp sampler2D tBones; varying float vHue; varying vec3 vRest;
mat4 boneAt(int b, int row){ vec4 a = texelFetch(tBones, ivec2(b * 3, row), 0), c = texelFetch(tBones, ivec2(b * 3 + 1, row), 0), d = texelFetch(tBones, ivec2(b * 3 + 2, row), 0); return transpose(mat4(a, c, d, vec4(0., 0., 0., 1.))); }
mat4 poseAt(int row){ return boneAt(int(skinIndex.x), row) * skinWeight.x + boneAt(int(skinIndex.y), row) * skinWeight.y + boneAt(int(skinIndex.z), row) * skinWeight.z + boneAt(int(skinIndex.w), row) * skinWeight.w; }
`;
function skinPatch(mat, tex, hue) {
  mat.onBeforeCompile = s => {
    s.uniforms.tBones = { value: tex };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + VERT_HEAD)
      .replace('#include <beginnormal_vertex>', `mat4 sk = poseAt(int(aAnim.x)); if (aAnim.z > .001) sk = sk * (1. - aAnim.z) + poseAt(int(aAnim.y)) * aAnim.z; vHue = aHue; vRest = position;
        vec3 objectNormal = normalize(mat3(sk) * normal);`)
      .replace('#include <begin_vertex>', `${hue ? '' : 'mat4 sk = poseAt(int(aAnim.x)); if (aAnim.z > .001) sk = sk * (1. - aAnim.z) + poseAt(int(aAnim.y)) * aAnim.z; vHue = 0.; vRest = position;'}
        vec3 transformed = (sk * vec4(position, 1.)).xyz;`);
    if (hue) s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHue; varying vec3 vRest;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float bd = (1. - smoothstep(1.40, 1.44, vRest.y)) * (1. - smoothstep(.44, .47, abs(vRest.x))) * step(.001, abs(vHue));   // clothes only, never the head or gloves
          float a = vHue * 6.2832; vec3 k = vec3(.57735); vec3 c = diffuseColor.rgb; vec3 h = c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1. - cos(a));
          diffuseColor.rgb = mix(c, clamp(h, 0., 1.) * (.75 + .5 * fract(vHue * 7.)), bd); }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        { vec3 c = diffuseColor.rgb; float y = smoothstep(1.42, 1.48, vRest.y) * smoothstep(.12, .3, c.r - c.b) * smoothstep(.0, .12, c.r); roughnessFactor = mix(roughnessFactor, .24, y); }   // wet-look rubber head`);
  };
  mat.customProgramCacheKey = () => 'crowd' + hue; return mat;
}

function bake(gltf) {
  let sm; gltf.scene.traverse(o => { if (o.isSkinnedMesh) sm = o; }); gltf.scene.updateMatrixWorld(true);
  const bones = sm.skeleton.bones, nB = bones.length, clips = {}, mixer = new THREE.AnimationMixer(gltf.scene); let rows = 0;
  for (const c of gltf.animations) { const n = Math.max(1, Math.round(c.duration * FPS)); clips[c.name] = { start: rows, n }; rows += n; }
  const d = new Float32Array(rows * nB * 3 * 4), m = new THREE.Matrix4();
  for (const c of gltf.animations) {
    mixer.stopAllAction(); const a = mixer.clipAction(c); a.play(); const { start, n } = clips[c.name];
    for (let f = 0; f < n; f++) { mixer.setTime(f / FPS); gltf.scene.updateMatrixWorld(true);
      for (let b = 0; b < nB; b++) { m.multiplyMatrices(bones[b].matrixWorld, sm.skeleton.boneInverses[b]).multiply(sm.bindMatrix); const e = m.elements, o = ((start + f) * nB + b) * 12; for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) d[o + r * 4 + k] = e[k * 4 + r]; } }
  }
  mixer.stopAllAction();
  const t = new THREE.DataTexture(d, nB * 3, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return { tex: t, clips, mesh: sm };
}

const meshOf = g => { let r; g.scene.traverse(o => { if (o.isSkinnedMesh) r = o; }); return r; };

export class Crowd {
  constructor(scene, kinds, count, tier) {
    this.n = count; this.kinds = kinds.map(k => {
      const B = bake(k.near), src = B.mesh.material, mat = skinPatch(new THREE.MeshStandardMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalnessMap: src.metalnessMap, roughness: src.roughness, metalness: src.metalness, envMapIntensity: 1.1 }), B.tex, true);
      const matLo = skinPatch(new THREE.MeshStandardMaterial({ map: src.map, roughnessMap: src.roughnessMap, roughness: src.roughness, metalness: 0, envMapIntensity: 1 }), B.tex, true);
      const depth = skinPatch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), B.tex, false);
      const lods = [k.near, k.mid, k.far].map((g, i) => {
        const geo = new THREE.BufferGeometry(), s = meshOf(g).geometry; for (const a of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) geo.setAttribute(a, s.attributes[a]); geo.setIndex(s.index);
        const cap = i === 0 ? 14 : count, im = new THREE.InstancedMesh(geo, i ? matLo : mat, cap);
        geo.setAttribute('aAnim', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4)); geo.setAttribute('aHue', new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
        im.customDepthMaterial = depth; im.castShadow = i < (tier === 'low' ? 1 : 2); im.receiveShadow = i < 2; im.frustumCulled = false; im.count = 0; if (i === 0) im.layers.set(0); scene.add(im); return im;
      });
      return { ...B, lods };
    });
    const R = rng(77); this.R = R; this.a = [];
    for (let i = 0; i < count; i++) this.a.push({ k: i % kinds.length, x: 1e9, z: 1e9, r: 0, hue: 0, h: .93 + R() * .14, st: 'walk', f: R() * 100, clip: 'walk', prev: 'walk', pf: 0, bl: 0, v: 1.2, sp: 1, slot: -1, far: true, T: 0, y: 0 });
    this.tier = tier; this.crew = []; this.grid = new Map();
  }
  spawn(q, px, pz, any) {
    const R = this.R, bi = Math.floor(px / P + (R() + R() - 1) * 1.15), bj = Math.floor(pz / P + (R() + R() - 1) * 1.15);
    q.bx = bi * P; q.bz = bj * P; q.dir = R() < .5 ? 1 : -1; q.off = .2 + R() * (FX - RA - 2.2); q.s = R();
    this.path(q); if (!any && Math.hypot(q.x - px, q.z - pz) < 40) { q.x = 1e9; return; }
    q.st = R() < .17 ? 'stand' : 'walk'; q.idle = R() < .5 ? 'dance' : R() < .5 ? 'talk' : R() < .5 ? 'agree' : 'idle'; if (q.st === 'stand') q.r = R() * 6.28;
    q.v = q.sp = 1.05 + R() * .5; q.hue = R() < .45 ? 0 : R() * .92 + .04; q.slot = -1; q.y = CURB; q.clip = q.prev = q.st === 'walk' ? 'walk' : q.idle; q.bl = 0; q.f = R() * 200;
  }
  path(q) {                                    // the walker's loop round a block, on the pavement
    const x0 = q.bx + FX - .7 - q.off, x1 = q.bx + P - FX + .7 + q.off, oz = Math.min(q.off, 2.0), z0 = q.bz + FZ - .7 - oz, z1 = q.bz + P - FZ + .7 + oz, w = x1 - x0, d = z1 - z0, per = 2 * (w + d);
    let s = mod(q.s, 1) * per, tx, tz; const D = q.dir;
    if (s < w) { q.x = x0 + s; q.z = z0; tx = 1; tz = 0; } else if ((s -= w) < d) { q.x = x1; q.z = z0 + s; tx = 0; tz = 1; } else if ((s -= d) < w) { q.x = x1 - s; q.z = z1; tx = -1; tz = 0; } else { s -= w; q.x = x0; q.z = z1 - s; tx = 0; tz = -1; }
    q.per = per; return Math.atan2(tx * D, tz * D);
  }
  set(q, clip) { if (q.clip === clip) return; q.prev = q.clip; q.pf = q.f; q.clip = clip; q.bl = 1; if (clip !== 'walk' && clip !== 'run') q.f = this.R() * 60; }
  recruit(px, pz, rad) { let n = 0; for (const q of this.a) if (q.slot < 0 && q.x < 1e8 && Math.hypot(q.x - px, q.z - pz) < rad) { q.slot = this.crew.length; q.st = 'crew'; q.wake = .15 + this.R() * .7; this.crew.push(q); n++; } return n; }
  update(dt, t, pl, cam, dancing) {
    const R = this.R, rad = this.tier === 'low' ? 72 : 100, G = this.grid; G.clear();
    const key = (x, z) => Math.floor(x / 1.4) * 73856093 ^ Math.floor(z / 1.4) * 19349663;
    for (const q of this.crew) { const k = key(q.x, q.z); (G.get(k) || G.set(k, []).get(k)).push(q); }
    const fx = Math.sin(pl.r), fz = Math.cos(pl.r), draw = this.kinds.map(() => [[], [], []]);
    for (const q of this.a) {
      let dx = q.x - pl.x, dz = q.z - pl.z, dist = Math.hypot(dx, dz);
      if (dist > rad * (q.slot >= 0 ? 1.2 : 1)) { if (q.slot >= 0) { q.x = pl.x - fx * 30 + (R() - .5) * 8; q.z = pl.z - fz * 30 + (R() - .5) * 8; this.clear(q); } else this.spawn(q, pl.x, pl.z, this.first !== false); if (q.x > 1e8) continue; dist = Math.hypot(q.x - pl.x, q.z - pl.z); }
      if (q.st === 'walk') {
        const r = this.path(q); q.s += q.dir * q.v * dt / q.per; const want = dist < 1.5 ? 0 : q.sp; q.v += (want - q.v) * Math.min(1, dt * 4);
        q.r += Math.atan2(Math.sin(r - q.r), Math.cos(r - q.r)) * Math.min(1, dt * 6); this.set(q, q.v > .35 ? 'walk' : 'idle');
      } else if (q.st === 'stand') this.set(q, q.idle);
      else if (q.wake > 0) { q.wake -= dt; q.r += Math.atan2(Math.sin(Math.atan2(-dx, -dz) - q.r), Math.cos(Math.atan2(-dx, -dz) - q.r)) * Math.min(1, dt * 7); this.set(q, 'agree'); }
      else {                                   // crew: hold a slot in a widening wedge behind the duck
        const i = q.slot, row = Math.floor((Math.sqrt(8 * i + 9) - 1) / 2), col = i - (row * (row + 1)) / 2, wide = Math.min(row + 2, 8), ii = i < 28 ? [row, col - (row) / 2] : [7 + Math.floor((i - 28) / 8), ((i - 28) % 8) - 3.5];
        const bk = 2.3 + ii[0] * 1.25 + Math.sin(i * 7.1) * .25, sd = ii[1] * 1.15 + Math.sin(i * 3.7) * .25; let tx = pl.x - fx * bk + fz * sd, tz = pl.z - fz * bk - fx * sd;
        if (dancing) { const a = i * 2.4, rr = 2.4 + .52 * Math.sqrt(i) * 1.9; tx = pl.x + Math.cos(a) * rr; tz = pl.z + Math.sin(a) * rr; }
        let ax = tx - q.x, az = tz - q.z, d = Math.hypot(ax, az); const sp = d < .35 ? 0 : Math.min(7.4, Math.max(d * 1.5, pl.v * (d > 1 ? 1.05 : .8))); let vx = ax / (d + .001) * sp, vz = az / (d + .001) * sp;
        for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const c = G.get(key(q.x + a * 1.4, q.z + b * 1.4)); if (c) for (const o of c) if (o !== q) { const ex = q.x - o.x, ez = q.z - o.z, e = ex * ex + ez * ez; if (e < .72 && e > 1e-5) { const w = (.85 - Math.sqrt(e)) * 3.2 / Math.sqrt(e); vx += ex * w; vz += ez * w; } } }
        const pd = Math.hypot(q.x - pl.x, q.z - pl.z); if (pd < 1.1) { vx += (q.x - pl.x) / pd * 2.5; vz += (q.z - pl.z) / pd * 2.5; }
        q.vx = (q.vx || 0) + (vx - (q.vx || 0)) * Math.min(1, dt * 6); q.vz = (q.vz || 0) + (vz - (q.vz || 0)) * Math.min(1, dt * 6); q.x += q.vx * dt; q.z += q.vz * dt; this.clear(q); if (dist < 16 && this.bump) [q.x, q.z] = this.bump(q.x, q.z, .32);
        const v = Math.hypot(q.vx, q.vz); q.v = v; const r = v > .6 ? Math.atan2(q.vx, q.vz) : dancing ? Math.atan2(pl.x - q.x, pl.z - q.z) : pl.r; q.r += Math.atan2(Math.sin(r - q.r), Math.cos(r - q.r)) * Math.min(1, dt * 8);
        this.set(q, v > (q.clip === 'run' ? 2.4 : 3) ? 'run' : v > (q.clip === 'walk' ? .35 : .6) ? 'walk' : dancing ? 'dance' : i % 5 === 1 ? 'talk' : i % 7 === 2 ? 'agree' : 'idle');
        const gy = Math.abs(cell(q.x)) < RA || Math.abs(cell(q.z)) < RS ? 0 : CURB; q.y += (gy - q.y) * Math.min(1, dt * 14);
      }
      const rate = q.clip === 'walk' ? Math.max(.5, q.v / 1.45) : q.clip === 'run' ? q.v / 4.1 : 1; q.f += dt * FPS * rate; q.pf += dt * FPS; q.bl = Math.max(0, q.bl - dt * 5);
      // draw list, by distance to the camera; skip what is behind it
      const cx = q.x - cam.x, cz = q.z - cam.z, cd = Math.hypot(cx, cz); if (cd < 1.5 || (cx * cam.fx + cz * cam.fz < -2.5 && cd > 5)) continue;   // nobody stands in the lens
      const lo = this.tier === 'low'; draw[q.k][cd < (lo ? 3.5 : 8) ? 0 : cd < (lo ? 11 : 34) ? 1 : 2].push(q);
    }
    this.first = false;
    const m = new THREE.Matrix4();
    this.kinds.forEach((K, i) => {
      const D = draw[i]; if (D[0].length > 14) D[1].push(...D[0].splice(14));
      K.lods.forEach((im, l) => { const A = im.geometry.attributes.aAnim, H = im.geometry.attributes.aHue, list = D[l]; list.forEach((q, n) => {
        const c = K.clips[q.clip] || K.clips.idle, p = K.clips[q.prev] || K.clips.idle; m.makeRotationY(q.r); const e = m.elements; for (let k = 0; k < 12; k++) e[k] *= q.h; e[12] = q.x; e[13] = q.y; e[14] = q.z; im.setMatrixAt(n, m);
        A.setXYZW(n, c.start + mod(Math.floor(q.f), c.n), p.start + mod(Math.floor(q.pf), p.n), q.bl, 0); H.setX(n, K.lodsHue === false ? 0 : q.hue); });
        im.count = list.length; im.visible = list.length > 0; im.instanceMatrix.needsUpdate = A.needsUpdate = H.needsUpdate = true; });
    });
  }
  clear(q) { [q.x, q.z] = keepOut(q.x, q.z, .4); }
}

// buildings are solid: push a point back to the building line
export function keepOut(x, z, r) {
  const bx = Math.floor(x / P) * P, bz = Math.floor(z / P) * P, x0 = bx + FX - r, x1 = bx + P - FX + r, z0 = bz + FZ - r, z1 = bz + P - FZ + r;
  if (x > x0 && x < x1 && z > z0 && z < z1) { const a = x - x0, b = x1 - x, c = z - z0, d = z1 - z, m = Math.min(a, b, c, d); if (m === a) x = x0; else if (m === b) x = x1; else if (m === c) z = z0; else z = z1; }
  return [x, z];
}
