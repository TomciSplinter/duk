// Taxis and old sedans: lanes, traffic lights, braking for whoever is standing in the road.
import * as THREE from 'three';
import { P, N, L, RA, RS, FX, FZ, mod, near, cell } from './light.js';
import { rng, Swarm } from './city.js';

const CYCLE = 26;
export function signalPhase(t) {
  const c = mod(t, CYCLE), ave = c < 12 ? 'green' : c < 14 ? 'yellow' : 'red', str = c < 14.6 ? 'red' : c < 23.4 ? 'green' : c < 25.3 ? 'yellow' : 'red';
  return { ave, str, key: ave + str };
}
const TINT = [0xffffff, 0xffffff, 0x9fb3d6, 0xd6a29a, 0xf2efe6, 0x8fa694].map(h => new THREE.Color(h));

export class Traffic {
  constructor(scene, cars, count, tier, soft) {
    const R = this.R = rng(9); this.cars = []; this.low = tier === 'low';
    this.meshes = cars.map(c => [c.near, c.far].map((g, l) => { const s = []; g.scene.updateMatrixWorld(true); g.scene.traverse(o => { if (o.isMesh) s.push(o); }); const o = s[0], geo = o.geometry.clone().applyMatrix4(o.matrixWorld); c.near.mat ||= o.material; const m = c.near.mat; m.envMapIntensity = 1.5; if (!m.roughnessMap) { m.roughness = .34; m.metalness = .12; } const im = new THREE.InstancedMesh(geo, m, count + 4); im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array((count + 4) * 3).fill(1), 3); im.frustumCulled = false; im.castShadow = l === 0; im.receiveShadow = true; im.count = 0; im.renderOrder = 1; scene.add(im); return im; }));
    // parked cars, one list for the repeating city
    const pk = [[], []];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      for (const sd of [1, -1]) for (let z = 17; z < P - 15; z += 6.1) if (R() < .5 && Math.abs(z - 20) > 6 && !(i === 0 && j === 0 && sd < 0 && z < 40)) pk[R() < .12 ? 0 : 1].push([i * P + sd * 6.95, 0, j * P + z, sd > 0 ? Math.PI : 0, 1]);
      for (const sd of [1, -1]) for (let x = 21; x < P - 19; x += 6.3) if (R() < .34) pk[1].push([i * P + x, 0, j * P + sd * 4.02, sd > 0 ? Math.PI / 2 : -Math.PI / 2, 1]);
    }
    this.parked = pk.map((l, k) => { const s = new Swarm(this.meshes[k][1].geometry, this.meshes[k][1].material, l, this.low ? 58 : 130, this.low ? 1 : 0); s.mesh.receiveShadow = s.mesh.castShadow = true; s.mesh.renderOrder = 1; scene.add(s.mesh); return s; }); this.lot = pk.flat();
    for (let i = 0; i < count; i++) this.cars.push({ k: R() < .55 ? 0 : 1, tint: R() * TINT.length | 0, x: 1e9, z: 1e9, v: 6, vm: 7 + R() * 4, honk: 0 });
    // lamps on the cars and the pools they throw on the road
    const n = (count + 2) * 4, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ map: soft, vertexColors: true, size: 1.7, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.pts.frustumCulled = false;
    // glows stay small up close and sit just in front of the lamp, so they never cut into the road or the bumper
    this.pts.material.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\ngl_PointSize = min(gl_PointSize, scale * .26); gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1. - .45 / max(length(mvPosition.xyz), .9)), 1.);'); }; scene.add(this.pts);
    const c = document.createElement('canvas'); c.width = 128; c.height = 256; const x = c.getContext('2d'); x.filter = 'blur(12px)'; const gr = x.createLinearGradient(0, 240, 0, 10); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(.35, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.beginPath(); x.moveTo(48, 236); x.lineTo(80, 236); x.lineTo(112, 14); x.lineTo(16, 14); x.fill();
    const pg = new THREE.PlaneGeometry(5.4, 13); pg.rotateX(-Math.PI / 2); pg.rotateY(Math.PI); pg.translate(0, .035, 8.4);
    this.pool = new THREE.InstancedMesh(pg, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: new THREE.Color(.34, .29, .2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 }), count + 2); this.pool.frustumCulled = false; this.pool.layers.set(1); scene.add(this.pool);
    this.hero = null; this.lastP = [1e9, 1e9];
  }
  place(c, px, pz, any) {
    const R = this.R; for (let tries = 0; tries < 12; tries++) {
      c.ave = R() < .72; c.dir = R() < .5 ? 1 : -1; const half = this.low ? 100 : 165;
      if (c.ave) { c.ax = Math.round(px / P + (R() * 3 | 0) - 1) * P; c.lane = R() < .5 ? 1.65 : 4.4; c.x = c.ax - c.dir * c.lane; c.z = pz + (any ? (R() * 2 - 1) * half : (R() < .5 ? -1 : 1) * (half - R() * 20)); }
      else { c.ax = Math.round(pz / P + (R() * 3 | 0) - 1) * P; c.lane = 1.55; c.z = c.ax + c.dir * c.lane; c.x = px + (any ? (R() * 2 - 1) * half : (R() < .5 ? -1 : 1) * (half - R() * 20)); }
      const a = cell(c.ave ? c.z : c.x), clear = Math.hypot(c.x - px, c.z - pz) > (any ? 14 : 60) && Math.abs(a) > (c.ave ? FZ + 4 : FX + 4);
      if (clear && this.cars.every(o => o === c || Math.hypot(o.x - c.x, o.z - c.z) > 9)) { c.v = c.vm * .8; return; }
    }
    c.x = c.z = 1e9;
  }
  update(dt, t, pl, people, phase, cam, onHonk) {
    const far = this.low ? 108 : 178; let honked = false;
    if (Math.hypot(pl.x - this.lastP[0], pl.z - this.lastP[1]) > 8) { this.lastP = [pl.x, pl.z]; this.parked.forEach(s => s.refresh(pl.x, pl.z)); }
    const list = [[[], []], [[], []]], pos = this.pts.geometry.attributes.position, col = this.pts.geometry.attributes.color, M = new THREE.Matrix4(); let n = 0, w = 0;
    for (const c of this.cars) {
      if (Math.hypot(c.x - pl.x, c.z - pl.z) > far) this.place(c, pl.x, pl.z, this.started !== true); if (c.x > 1e8) continue;
      const s = (c.ave ? c.z : c.x) * c.dir; let room = 60;
      const hf = c.ave ? FZ + 1.2 : FX + 1.2, d = -cell(c.ave ? c.z : c.x) * c.dir - hf - 2.4, light = phase[c.ave ? 'ave' : 'str'];   // stop line
      if (light !== 'green' && d > -1 && !(light === 'yellow' && d < 5)) room = Math.min(room, Math.max(0, d));
      for (const o of this.cars) { if (o === c || o.x > 1e8) continue; if (o.ave === c.ave && o.dir === c.dir && o.ax === c.ax && o.lane === c.lane) { const g = (o.ave ? o.z : o.x) * o.dir - s; if (g > 0) room = Math.min(room, g - 6.4); } else if (o.ave !== c.ave) { const g = (c.ave ? o.z - c.z : o.x - c.x) * c.dir, sd = Math.abs(c.ave ? o.x - c.x : o.z - c.z); if (g > 0 && g < 9 && sd < 3.4) room = Math.min(room, g - 5); } }
      const block = q => { const g = (c.ave ? q.z - c.z : q.x - c.x) * c.dir, sd = Math.abs(c.ave ? q.x - c.x : q.z - c.z); return g > 0 && g < 14 && sd < 1.7 ? g : 99; };
      let b = block(pl); for (let i = 0; i < people.length && b > 4; i++) b = Math.min(b, block(people[i])); if (b < 99) { room = Math.min(room, Math.max(0, b - 4.1)); c.wait = (c.wait || 0) + dt; if (c.wait > 1.2 && c.honk < t && b < 7) { c.honk = t + 3 + this.R() * 5; if (!honked) { honked = true; onHonk(c); } } } else c.wait = 0;
      const want = Math.min(c.vm, room < .4 ? 0 : Math.sqrt(2 * 3.4 * room)); c.brake = want < c.v - .15 || c.v < .3; c.v += Math.max(-9 * dt, Math.min(2.4 * dt, want - c.v)); if (c.v < .02) c.v = 0;
      if (c.ave) { c.z += c.v * c.dir * dt; c.r = c.dir > 0 ? 0 : Math.PI; } else { c.x += c.v * c.dir * dt; c.r = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
      const cd = Math.hypot(c.x - cam.x, c.z - cam.z); list[c.k][cd < (this.low ? 9 : 30) ? 0 : 1].push(c); n = this.lamps(c, pos, col, n); this.lay(c, M, w++);
    }
    this.started = true; if (this.hero) { list[1][0].push(this.hero); n = this.lamps(this.hero, pos, col, n); this.lay(this.hero, M, w++); }
    this.meshes.forEach((ls, k) => ls.forEach((im, l) => { list[k][l].forEach((c, i) => { M.makeRotationY(c.r).setPosition(c.x, 0, c.z); im.setMatrixAt(i, M); im.setColorAt(i, k ? TINT[c.tint] : TINT[0]); }); im.count = list[k][l].length; im.visible = im.count > 0; im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = true; }));
    this.pts.geometry.setDrawRange(0, n); pos.needsUpdate = col.needsUpdate = true; this.pool.count = w; this.pool.instanceMatrix.needsUpdate = true;
  }
  lay(c, M, i) { M.makeRotationY(c.r).setPosition(c.x, 0, c.z); this.pool.setMatrixAt(i, M); }
  lamps(c, pos, col, n) {
    const s = Math.sin(c.r), k = Math.cos(c.r); for (const [f, sd, hd] of [[2.62, .68, 1], [2.62, -.68, 1], [-2.62, .7, 0], [-2.62, -.7, 0]]) { const y = hd ? .66 : .74; pos.setXYZ(n, c.x + s * f + k * sd, y, c.z + k * f - s * sd); const b = c.brake ? 2.6 : .8; hd ? col.setXYZ(n, 2.1, 1.75, 1.25) : col.setXYZ(n, b, b * .06, b * .03); n++; } return n;
  }
  collide(x, z, r) {                            // keep the player out of car bodies
    const hit = (cx, cz, rot) => { const s = Math.sin(rot), k = Math.cos(rot), dx = x - cx, dz = z - cz, f = dx * s + dz * k, d = dx * k - dz * s, a = 2.6 + r - Math.abs(f), b = .98 + r - Math.abs(d); if (a > 0 && b > 0) { let nf = f, nd = d; if (a < b) nf = Math.sign(f) * (2.6 + r); else nd = Math.sign(d) * (.98 + r); x = cx + nf * s + nd * k; z = cz + nf * k - nd * s; } };
    for (const c of this.cars) if (Math.abs(c.x - x) < 5 && Math.abs(c.z - z) < 5) hit(c.x, c.z, c.r); if (this.hero) hit(this.hero.x, this.hero.z, this.hero.r);
    for (const q of this.lot) { const qx = near(q[0], x), qz = near(q[2], z); if (Math.abs(qx - x) < 5 && Math.abs(qz - z) < 5) hit(qx, qz, q[3]); }
    return [x, z];
  }
}
