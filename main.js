// duk: loading, rendering, the player, his friend and the controls.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { P, N, L, RA, SA, RS, SS, FX, FZ, CURB, mod, near, cell, installCityLight } from './light.js';
import { buildCity } from './city.js';
import { Crowd, keepOut } from './crowd.js';
import { Traffic, signalPhase } from './traffic.js';
import { Sound } from './audio.js';

const $ = id => document.getElementById(id), q0 = new URLSearchParams(location.search);
const touch = matchMedia('(pointer: coarse)').matches; if (touch) document.body.classList.add('touch');
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { } } };
function chip() { try { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'), s = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER)); g.getExtension('WEBGL_lose_context')?.loseContext(); return s; } catch { return ''; } }
// built-in laptop graphics and phones get the light version; add ?q=high or ?q=low to choose
const weak = s => /Intel|Mali|Adreno|PowerVR|SwiftShader|llvmpipe|Basic Render|Vega \d+ |Radeon\(TM\) Graphics|Radeon Graphics/i.test(s) && !/Arc/i.test(s);
const tier = self.QC_TIER || ({ low: 'low', high: 'high' })[q0.get('q')] || store.get('duk-tier') || (touch || (navigator.deviceMemory || 8) < 4 || weak(chip()) ? 'low' : 'high'), low = tier === 'low';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerpA = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

installCityLight(tier);
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!self.QC_TEST });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = low ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap; renderer.info.autoReset = false;
const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(0x2a190f, .0062);
const cam = new THREE.PerspectiveCamera(58, 1, .12, 1400); cam.layers.enable(1); cam.layers.enable(2);

// ---------- loading ----------
const jobs = []; let done = 0; const bar = $('go').querySelector('i');
const track = p => { jobs.push(p); return p.then(v => { done++; bar.style.transform = `scaleX(${done / jobs.length})`; return v; }); };
const tl = new THREE.TextureLoader(), gl = new GLTFLoader().register(p => { p.textureLoader = new THREE.TextureLoader(p.options.manager); return { name: 'plain-images' }; });   // pictures inside the models load as <img>, which the page's policy allows
const once = {};                               // models travel as text so that they also load on a shared link
const model = f => once[f] ||= track(import('./models/' + f + '.js').then(async m => { const s = atob(m.default), b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return gl.parseAsync(b.buffer, ''); }));
const image = f => track(new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Missing picture ' + f)); i.src = 'tex/' + f; }));
const texture = (f, srgb = true, rep = false) => track(tl.loadAsync('tex/' + f)).then(t => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = low ? 4 : 12; return t; });

const FACES = ['brick', 'deco', 'glass', 'loft', 'prewar', 'shop0', 'shop1', 'shop2', 'shop3', 'shop4', 'shop5', 'shop6', 'shop7'];
const KINDS = ['duck', 'puffer', 'varsity', 'suit', 'pink'];
const pre = Promise.all([
  Promise.all(FACES.map(f => image(f + '.webp'))), Promise.all(FACES.map(f => image(f + '_p.webp'))),
  texture('asphalt.webp', true, true), texture('walk.webp', true, true), texture('skyline.webp'),
  Promise.all(['ad_mobile', 'ad_album', 'ad_shoe', 'ad_crew'].map(f => texture(f + '.webp'))),
  Promise.all(KINDS.map(k => Promise.all([model(k + '_near'), model(k + '_mid'), model(k + '_far')]))),
  model('duck'), model('man'), Promise.all([model('taxi'), model('taxi_far'), model('sedan'), model('sedan_far')]), model('cart'), document.fonts ? document.fonts.load('900 40px Archivo').catch(() => 0) : 0,
]);

function ticker() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 80; const g = c.getContext('2d'); g.fillStyle = '#120600'; g.fillRect(0, 0, 2048, 80); g.font = '800 58px Archivo, Arial'; g.textBaseline = 'middle';
  let x = 20; for (const [t, col] of [['DUCK CREW SEEN HEADING UPTOWN', '#ffb020'], ['BREAD FUTURES UP 12%', '#5dff9a'], ['PUDDLES EXPECTED ALL WEEK', '#ffb020']]) { g.fillStyle = col; g.fillText(t, x, 43); x += g.measureText(t).width + 26; g.fillStyle = '#ff4a1c'; g.beginPath(); g.arc(x + 10, 41, 11, 0, 7); g.fill(); x += 46; }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.x = Math.min(1, x / 2048); return t;
}

// ---------- a hero character with blended clips ----------
class Actor {
  constructor(g, x, z, r) {
    this.o = new THREE.Group(); this.o.add(g.scene); this.x = x; this.z = z; this.r = r; this.y = 0; this.v = 0; this.vy = 0; this.mix = new THREE.AnimationMixer(g.scene); this.act = {};
    for (const c of g.animations) { const a = this.act[c.name] = this.mix.clipAction(c); a.play(); a.setEffectiveWeight(0); }
    this.bone = {}; g.scene.traverse(o => { if (o.isBone) this.bone[o.name] = o; if (o.isSkinnedMesh) { this.mesh = o; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.material.envMapIntensity = 1.15; for (const k of ['map', 'normalMap', 'roughnessMap']) if (o.material[k]) o.material[k].anisotropy = 8; } });
    this.cur = 'idle'; this.w = { idle: 1 }; scene.add(this.o);
  }
  play(n) { if (this.act[n]) this.cur = n; }
  update(dt) {
    for (const n in this.act) { const w = this.w[n] = (this.w[n] || 0) + ((n === this.cur ? 1 : 0) - (this.w[n] || 0)) * (1 - Math.exp(-dt * 9)); this.act[n].setEffectiveWeight(w < .003 ? 0 : w); }
    if (this.act.walk) this.act.walk.timeScale = clamp(this.v / 1.5, .55, 1.6); if (this.act.run) this.act.run.timeScale = clamp(this.v / 4.4, .7, 1.45);
    this.mix.update(dt); this.o.position.set(this.x, this.y, this.z); this.o.rotation.y = this.r;
  }
}
function brickPhone(soft) {
  const g = new THREE.Group(), blk = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: .42, metalness: .1 }), key = new THREE.MeshStandardMaterial({ color: 0x3a3a3f, roughness: .6 });
  const box = (w, h, d, x, y, z, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
  box(.062, .19, .034, 0, 0, 0, blk); box(.054, .05, .038, 0, .055, 0, blk); const s = box(.038, .028, .002, 0, .058, .0205, new THREE.MeshBasicMaterial({ color: new THREE.Color(.55, 1.5, 3.2) })); for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) box(.0115, .0085, .004, (c - 1) * .0165, .012 - r * .0165, .018, key);
  const a = new THREE.Mesh(new THREE.CylinderGeometry(.0065, .009, .085, 10), blk); a.position.set(-.021, .135, 0); g.add(a); g.traverse(o => { if (o.isMesh) o.castShadow = true; }); return g;
}

// ---------- final grade: fisheye, film curve, grain ----------
const Grade = { uniforms: { tDiffuse: { value: null }, uT: { value: 0 }, uFish: { value: 0 }, uAsp: { value: 1 }, uExp: { value: 1.25 }, uPx: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uT, uFish, uAsp, uExp; uniform vec2 uPx;
  float lum(vec3 c){ c = min(c, vec3(2.)); return dot(c / (c + .6), vec3(.3, .59, .11)); }
  // edge smoothing for the light mode, which renders without multisampling
  vec3 smooth4(vec2 u){ vec3 m = texture2D(tDiffuse, u).rgb; float a = lum(texture2D(tDiffuse, u + vec2(-1., -1.) * uPx).rgb), b = lum(texture2D(tDiffuse, u + vec2(1., -1.) * uPx).rgb), c = lum(texture2D(tDiffuse, u + vec2(-1., 1.) * uPx).rgb), d = lum(texture2D(tDiffuse, u + vec2(1., 1.) * uPx).rgb), k = lum(m);
    float lo = min(k, min(min(a, b), min(c, d))), hi = max(k, max(max(a, b), max(c, d))); if (hi - lo < .05) return m; vec2 g = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); float r = max((a + b + c + d) * .03, .008); g = clamp(g / (min(abs(g.x), abs(g.y)) + r), -6., 6.) * uPx;
    vec3 p = .5 * (texture2D(tDiffuse, u - g / 6.).rgb + texture2D(tDiffuse, u + g / 6.).rgb), q = p * .5 + .25 * (texture2D(tDiffuse, u - g * .5).rgb + texture2D(tDiffuse, u + g * .5).rgb); float l = lum(q); return l < lo || l > hi ? p : q; }
  vec3 film(vec3 x){ x *= .72; return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
  void main(){ vec2 p = (vUv - .5) * 2.; vec2 a = vec2(max(uAsp, 1.), max(1. / uAsp, 1.)); float r2 = dot(p * a / length(a), p * a / length(a)); float k = uFish * .62; vec2 q = p * (1. + k * r2) / (1. + k); vec2 ca = p * r2 * (.0016 + uFish * .0045);
    ${low ? 'vec3 c = smooth4(q * .5 + .5); if (r2 > .35) { float e = smoothstep(.35, .8, r2); c.r = mix(c.r, texture2D(tDiffuse, q * .5 + .5 + ca).r, e); c.b = mix(c.b, texture2D(tDiffuse, q * .5 + .5 - ca).b, e); }' : 'vec3 c = vec3(texture2D(tDiffuse, q * .5 + .5 + ca).r, texture2D(tDiffuse, q * .5 + .5).g, texture2D(tDiffuse, q * .5 + .5 - ca).b);'}
    c *= uExp * (1. - (.30 + uFish * .35) * smoothstep(.25, 1.05, r2)); c = film(c); float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, 1.10); c = mix(c, c * vec3(.93, .98, 1.10), (1. - smoothstep(0., .22, l)) * .55);
    c = pow(c, vec3(1. / 2.2)); float n = fract(sin(dot(gl_FragCoord.xy + fract(uT) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - .5; c += n * (.034 - .018 * l); gl_FragColor = vec4(c, 1.); }` };

pre.then(async ([faces, packs, asphalt, walk, skyline, ads, kinds, gDuck, gMan, gCars, gCart]) => {
  $('go').querySelector('span').textContent = 'Building the city'; await new Promise(r => setTimeout(r, 30));
  ads.push(ticker());
  const city = buildCity(scene, { layers: faces, packs, asphalt, walk, skyline, ads }, tier);
  const crowd = new Crowd(scene, kinds.map(([near, mid, far]) => ({ near, mid, far })), +q0.get('n') || (low ? 170 : 560), tier);
  const traffic = new Traffic(scene, [{ near: gCars[0], far: gCars[1] }, { near: gCars[2], far: gCars[3] }], low ? 20 : 40, tier, city.soft);
  crowd.bump = (x, z, r) => traffic.collide(x, z, r);
  const sound = new Sound();

  // ---------- light rig: a dim sky, one soft key that casts shadows, the camera flash ----------
  scene.add(new THREE.HemisphereLight(0x857a92, 0x3a2618, 1.0));
  const key = new THREE.DirectionalLight(0xffdcb8, 1.15); key.castShadow = true; key.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048); const sc = key.shadow.camera, SR = low ? 13 : 20; sc.left = sc.bottom = -SR; sc.right = sc.top = SR; sc.near = 1; sc.far = 60; key.shadow.bias = -.0006; key.shadow.normalBias = .03; key.shadow.radius = 5; scene.add(key, key.target);
  const bulb = new THREE.SpotLight(0xfff4e4, 0, 26, .95, .8, 1.35); scene.add(bulb, bulb.target);

  const duck = new Actor(gDuck, 0, 0, 0), man = new Actor(gMan, 0, 0, 0); duck.act.jump = null; delete duck.act.jump;
  const phone = brickPhone(); if (duck.bone.RightHand) { duck.bone.RightHand.add(phone); phone.position.set(0, .085, -.042); phone.rotation.set(0, Math.PI, 0); }
  // the photo: parked nose to camera, headlights on, friend at his side
  const S0 = { x: -6.3, z: 23.5 }; traffic.hero = { k: 1, tint: 0, x: S0.x, z: S0.z, r: 0, v: 0, brake: false };
  duck.x = S0.x + .15; duck.z = S0.z + 3.25; duck.r = .12; man.x = S0.x + 1.18; man.z = S0.z + 3.45; man.r = -.05;
  // a hot dog cart on the corner
  gCart.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.material.envMapIntensity = 1.4; } }); scene.add(gCart.scene); const cartAt = [-(RA + 1.3), 13.4]; city.solids.push([mod(cartAt[0], L), mod(cartAt[1], L), 1.1]);

  // contact shadows
  const blob = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 3, 32, 32, 31); r.addColorStop(0, 'rgba(0,0,0,.85)'); r.addColorStop(.5, 'rgba(0,0,0,.4)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const bg = new THREE.PlaneGeometry(1, 1); bg.rotateX(-Math.PI / 2); const BN = 260, blobs = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ map: blob, color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, fog: false }), BN); blobs.frustumCulled = false; blobs.layers.set(1); blobs.renderOrder = 1; scene.add(blobs);

  // ---------- targets ----------
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: low ? 0 : 4 }), comp = new EffectComposer(renderer, rt);
  comp.addPass(new RenderPass(scene, cam)); const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .42, .72, 1.05); comp.addPass(bloom); const grade = new ShaderPass(Grade); comp.addPass(grade);
  const refl = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), rCam = new THREE.PerspectiveCamera(); rCam.layers.set(0);
  city.U.tRefl.value = refl.texture; let ratio = Math.min(devicePixelRatio || 1, low ? 1 : 1.6);
  const size = () => { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(Math.max(ratio, Math.min(devicePixelRatio || 1, 1))); renderer.setSize(w, h, false); comp.setPixelRatio(ratio); comp.setSize(w, h); if (low) bloom.setSize(w * ratio * .5, h * ratio * .5); const k = (low ? .34 : .6) * ratio; refl.setSize(Math.max(64, w * k | 0), Math.max(64, h * k | 0)); cam.aspect = w / h; cam.updateProjectionMatrix(); grade.uniforms.uAsp.value = w / h; grade.uniforms.uPx.value.set(1 / (w * ratio), 1 / (h * ratio)); };
  addEventListener('resize', size); size();

  // mirrored view of the scene for the wet street
  const plane = new THREE.Plane(), cp = new THREE.Vector4(), qv = new THREE.Vector4(), nrm = new THREE.Vector3(0, 1, 0), f3 = new THREE.Vector3();
  function mirror() {
    const e = cam.matrixWorld.elements; f3.set(-e[8], -e[9], -e[10]); rCam.position.set(cam.position.x, -cam.position.y, cam.position.z); rCam.up.set(e[4], -e[5], e[6]); rCam.lookAt(rCam.position.x + f3.x, rCam.position.y - f3.y, rCam.position.z + f3.z); rCam.near = cam.near; rCam.far = low ? 150 : 420; rCam.updateMatrixWorld(); rCam.projectionMatrix.copy(cam.projectionMatrix);
    city.U.reflMat.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(rCam.projectionMatrix).multiply(rCam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(nrm, f3.set(0, .01, 0)).applyMatrix4(rCam.matrixWorldInverse); cp.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); const pm = rCam.projectionMatrix.elements;
    qv.set((Math.sign(cp.x) + pm[8]) / pm[0], (Math.sign(cp.y) + pm[9]) / pm[5], -1, (1 + pm[10]) / pm[14]); cp.multiplyScalar(2 / cp.dot(qv)); pm[2] = cp.x; pm[6] = cp.y; pm[10] = cp.z + 1; pm[14] = cp.w;
    renderer.shadowMap.needsUpdate = false; renderer.setRenderTarget(refl); renderer.clear(); renderer.render(scene, rCam); renderer.setRenderTarget(null);
  }

  // ---------- input ----------
  const K = {}, look = { yaw: 0, pitch: .12, dist: low ? 4.6 : 4.3 }, st = { mx: 0, mz: 0 }; let playing = false, photo = 0, photoOn = false, dance = 0, T = 0, crewN = 0, idle = 0, grounded = true, stepAt = 0, jumpT = 0, sayT = 0, flashT = 0, lastDrag = -9;
  const say = (t, d = 3.6) => { $('say').textContent = t; $('say').style.opacity = 1; sayT = d; };
  const LINES = { 5: 'Okay, five. That is technically a quartet and me.', 15: 'Fifteen ducks. We need a bigger pond.', 30: 'People are filming us now. Act natural.', 60: 'Sixty! Nobody is getting a table tonight.', 100: 'A hundred ducks. I only came out for a sandwich.', 200: 'Two hundred. We are basically a borough.' };
  function quack() {
    if (!playing) return; sound.quack(); const n = crowd.recruit(duck.x, duck.z, 10); ring.t = 0; ring.position.set(duck.x, .2, duck.z);
    if (n) { const was = crewN; crewN += n; $('num').textContent = crewN; $('crew').classList.remove('pop'); void $('crew').offsetWidth; $('crew').classList.add('pop'); for (let i = 0; i < Math.min(n, 5); i++) sound.quack(.8 + Math.random() * .7, .13, .22 + i * .11 + Math.random() * .08); const hit = Object.keys(LINES).filter(k => was < k && crewN >= k).pop(); if (hit) setTimeout(() => say(LINES[hit]), 700); }
  }
  const toggleDance = () => { dance = dance ? 0 : 1; }, toggleCam = () => { photoOn = !photoOn; $('hud').classList.toggle('photo', photoOn); if (photoOn) { sound.shutter(); flashT = calm ? 0 : .22; } }, jump = () => { if (grounded && playing) { duck.vy = 4.7; grounded = false; dance = 0; } };
  addEventListener('keydown', e => { if (e.repeat && !['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) return; K[e.code] = 1; if (!playing) { if (e.code === 'Enter' && !$('go').disabled && document.activeElement !== $('go')) start(); return; } if (e.code === 'KeyQ' || e.code === 'KeyE') quack(); if (e.code === 'KeyF') toggleDance(); if (e.code === 'KeyC') toggleCam(); if (e.code === 'Space') { e.preventDefault(); jump(); } if (e.code.startsWith('Arrow')) e.preventDefault(); });
  addEventListener('keyup', e => { K[e.code] = 0; }); addEventListener('blur', () => { for (const k in K) K[k] = 0; });
  const cv = $('c'), ptr = new Map(); let stickId = null; const stick = $('stick'), nub = stick.firstElementChild;
  cv.addEventListener('pointerdown', e => { if (!playing) return; cv.setPointerCapture(e.pointerId); if (e.pointerType !== 'mouse' && e.clientX < innerWidth * .45 && e.clientY > innerHeight * .35 && stickId === null) { stickId = e.pointerId; const r = stick.getBoundingClientRect(); st.cx = r.left + r.width / 2; st.cy = r.top + r.height / 2; moveStick(e); } else { ptr.set(e.pointerId, [e.clientX, e.clientY]); if (e.pointerType === 'mouse' && !document.pointerLockElement) { try { cv.requestPointerLock()?.catch?.(() => 0); } catch { } } } });
  const moveStick = e => { let x = (e.clientX - st.cx) / 52, y = (e.clientY - st.cy) / 52; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } st.mx = x; st.mz = y; nub.style.transform = `translate(${x * 38}px,${y * 38}px)`; };
  const turn = (dx, dy, k) => { look.yaw -= dx * k; look.pitch = clamp(look.pitch + dy * k * .8, -.32, 1.1); lastDrag = T; };
  addEventListener('pointermove', e => { if (!playing) return; if (e.pointerId === stickId) return moveStick(e); if (document.pointerLockElement === cv) return turn(e.movementX, e.movementY, .0024); const p = ptr.get(e.pointerId); if (!p) return; if (ptr.size === 2) { const [a, b] = [...ptr.values()], d0 = Math.hypot(a[0] - b[0], a[1] - b[1]); p[0] = e.clientX; p[1] = e.clientY; const [c, d] = [...ptr.values()], d1 = Math.hypot(c[0] - d[0], c[1] - d[1]); look.dist = clamp(look.dist * d0 / (d1 || 1), 2, 11); return; } turn(e.clientX - p[0], e.clientY - p[1], e.pointerType === 'mouse' ? .004 : .0062); p[0] = e.clientX; p[1] = e.clientY; });
  const up = e => { ptr.delete(e.pointerId); if (e.pointerId === stickId) { stickId = null; st.mx = st.mz = 0; nub.style.transform = ''; } }; addEventListener('pointerup', up); addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); look.dist = clamp(look.dist * (1 + e.deltaY * .0011), 2, 11); }, { passive: false });
  for (const [id, f] of [['bQ', quack], ['bF', toggleDance], ['bJ', jump], ['bC', toggleCam]]) $(id).addEventListener('pointerdown', e => { e.preventDefault(); f(); });

  const ring = new THREE.Mesh(new THREE.RingGeometry(.93, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.7, .3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); ring.t = 9; ring.layers.set(1); scene.add(ring);

  // ---------- simulation ----------
  const FWD = new THREE.Vector3(), eye = new THREE.Vector3(), aim = new THREE.Vector3(), M = new THREE.Matrix4(); let camInit = false, near0 = 1;
  const ground = (x, z) => Math.abs(cell(x)) < RA || Math.abs(cell(z)) < RS ? 0 : CURB;
  const blocked = (x, z) => { const a = Math.abs(cell(x)) > FX - .25, b = Math.abs(cell(z)) > FZ - .25; return a && b; };
  function stepPlayer(dt) {
    let ix = (K.KeyD || K.ArrowRight || 0) - (K.KeyA || K.ArrowLeft || 0) + st.mx, iz = (K.KeyS || K.ArrowDown || 0) - (K.KeyW || K.ArrowUp || 0) + st.mz; const il = Math.min(1, Math.hypot(ix, iz)); if (!playing) ix = iz = 0;
    const moving = playing && il > .12, run = K.ShiftLeft || K.ShiftRight || (touch && il > .93), want = moving ? (run ? 5.6 : 1.75 * Math.max(.6, il)) : 0; if (moving) dance = 0;
    duck.v += (want - duck.v) * Math.min(1, dt * (want > duck.v ? 6 : 10)); if (moving) { const a = Math.atan2(ix, iz) + look.yaw + Math.PI * 0; duck.r = lerpA(duck.r, a, Math.min(1, dt * 11)); }
    let x = duck.x + Math.sin(duck.r) * duck.v * dt, z = duck.z + Math.cos(duck.r) * duck.v * dt;
    [x, z] = keepOut(x, z, .42); [x, z] = traffic.collide(x, z, .34);
    const lx = mod(x, L), lz = mod(z, L); for (const s of city.solids) { const dx = near(lx, s[0]) - s[0], dz = near(lz, s[1]) - s[1], r = s[2] + .3; if (Math.abs(dx) < r && Math.abs(dz) < r) { const d = Math.hypot(dx, dz); if (d < r && d > .001) { x += dx / d * (r - d); z += dz / d * (r - d); } } }
    duck.x = x; duck.z = z; const g = ground(x, z); if (!grounded) { duck.vy -= 12.5 * dt; duck.y += duck.vy * dt; if (duck.y <= g && duck.vy < 0) { duck.y = g; grounded = true; sound.foot(true); } } else duck.y += (g - duck.y) * Math.min(1, dt * 16);
    idle = moving ? 0 : idle + dt; duck.play(!grounded ? 'run' : duck.v > 2.7 ? 'run' : duck.v > .25 ? 'walk' : dance ? 'dance' : idle > 1.2 || !playing ? 'phone' : 'idle');
    phone.visible = !dance; if (duck.v > .5 && grounded) { stepAt -= duck.v * dt; if (stepAt < 0) { stepAt = duck.v > 2.7 ? 1.25 : .74; sound.foot(duck.v > 2.7); } }
  }
  function stepMan(dt) {
    if (!playing) { man.play('cross'); return; }
    const fx = Math.sin(duck.r), fz = Math.cos(duck.r), tx = duck.x - fx * .35 + fz * 1.15, tz = duck.z - fz * .35 - fx * 1.15, dx = tx - man.x, dz = tz - man.z, d = Math.hypot(dx, dz);
    if (d > 45) { man.x = duck.x - fx * 9; man.z = duck.z - fz * 9; } const want = d < .3 || (duck.v < .3 && d < 1.3) ? 0 : clamp(d * 1.9, duck.v * .75, 7); man.v += (want - man.v) * Math.min(1, dt * 7);
    if (man.v > .15) { man.r = lerpA(man.r, Math.atan2(dx, dz), Math.min(1, dt * 9)); man.x += Math.sin(man.r) * man.v * dt; man.z += Math.cos(man.r) * man.v * dt; } else man.r = lerpA(man.r, dance ? Math.atan2(duck.x - man.x, duck.z - man.z) : duck.r - .15, Math.min(1, dt * 4));
    const ex = man.x - duck.x, ez = man.z - duck.z, e = Math.hypot(ex, ez); if (e < .8) { man.x += ex / (e + .01) * (.8 - e); man.z += ez / (e + .01) * (.8 - e); } [man.x, man.z] = keepOut(man.x, man.z, .4); [man.x, man.z] = traffic.collide(man.x, man.z, .3); man.y += (ground(man.x, man.z) - man.y) * Math.min(1, dt * 16);
    man.play(man.v > 2.7 ? 'run' : man.v > .3 ? 'walk' : dance ? 'dance' : 'cross');
  }
  const LENS = 1.05;                            // the wide fisheye is the game's only lens
  function stepCam(dt) {
    let fov = 58;
    if (!playing) {                             // the title shot, framed like the photograph
      const tall = innerHeight > innerWidth, s = calm ? 0 : Math.sin(T * .22) * .35; eye.set(S0.x + 1.5 + s, 1.72, S0.z + (tall ? 8.0 : 6.9)); aim.set(S0.x + (tall ? .55 : -.95), tall ? .72 : 1.02, S0.z + 2.4); fov = tall ? 58 : 50; cam.position.copy(eye); cam.lookAt(aim); cam.rotateZ(-.05); camInit = false;
    } else {
      if (duck.v > .4 && T - lastDrag > 1.6 && Math.abs(st.mz) + Math.abs(K.KeyW || 0) + Math.abs(K.ArrowUp || 0) > .2) look.yaw = lerpA(look.yaw, duck.r + Math.PI, Math.min(1, dt * (touch ? 1.1 : .55)));
      const h = 1.52 + duck.y * .6, cy = Math.sin(look.yaw), cz = Math.cos(look.yaw), side = .32, D = (look.dist + Math.min(2.6, crewN * .022) + (dance ? 1.6 : 0)) * (.74 - photo * .12); aim.set(duck.x + cz * side, h, duck.z - cy * side);
      let d = D; for (let k = .4; k <= D; k += .2) if (blocked(aim.x + cy * Math.cos(look.pitch) * k, aim.z + cz * Math.cos(look.pitch) * k)) { d = Math.max(.7, k - .25); break; } near0 += (d / D - near0) * Math.min(1, dt * (d / D < near0 ? 18 : 3)); d = D * near0;
      eye.set(aim.x + cy * Math.cos(look.pitch) * d, Math.max(.28, aim.y + Math.sin(look.pitch) * d), aim.z + cz * Math.cos(look.pitch) * d); if (!camInit) { cam.position.copy(eye); camInit = true; } cam.position.lerp(eye, 1 - Math.exp(-dt * 16)); cam.lookAt(aim); fov = 58 + clamp(duck.v - 3, 0, 3) * 2.4;
    }
    const fish = !playing ? .85 : LENS; fov += fish * (playing ? 40 : 10); if (innerWidth < innerHeight) fov += 8; if (Math.abs(cam.fov - fov) > .05) { cam.fov += (fov - cam.fov) * (playing ? Math.min(1, dt * 7) : 1); cam.updateProjectionMatrix(); }
    grade.uniforms.uFish.value = fish; bulb.intensity = (playing ? .42 + photo * .6 : .87) * 26 * Math.pow(clamp(Math.hypot(cam.position.x - duck.x, cam.position.z - duck.z), .8, 9) / 6.7, 1.35); cam.updateMatrixWorld(); cam.getWorldDirection(FWD); bulb.position.copy(cam.position).addScaledVector(new THREE.Vector3(0, 1, 0), .18); bulb.target.position.copy(cam.position).addScaledVector(FWD, 5);
  }
  const AVN = [7, 6, 5, 4, 3, 2], ord = n => String(n), signEl = $('street'), bul = $('bul'); let signKey = '';
  function hud(dt) {
    const a = AVN[mod(Math.round(duck.x / P), N)], s = 45 + mod(-Math.round(duck.z / P) + 2, N) - 2, t = `${a} Av & ${s} St`; if (t !== signKey) { signKey = t; signEl.textContent = t; bul.textContent = a; }
    if (sayT > 0) { sayT -= dt; if (sayT <= 0) $('say').style.opacity = 0; f3.set(man.x, man.y + 2.0, man.z).project(cam); const x = clamp((f3.x * .5 + .5) * innerWidth, 12, innerWidth - 252), y = clamp((-f3.y * .5 + .5) * innerHeight - 58, 90, innerHeight - 200); $('say').style.transform = `translate(${x}px,${y}px)`; if (f3.z > 1) $('say').style.opacity = 0; }
  }
  function sim(dt) {
    T += dt; photo += ((photoOn ? 1 : 0) - photo) * Math.min(1, dt * 8); stepPlayer(dt); stepMan(dt); duck.update(dt); man.update(dt); stepCam(dt);
    const phase = signalPhase(T); city.update(duck.x, duck.z, T, phase, false);
    crowd.update(dt, T, duck, { x: cam.position.x, z: cam.position.z, fx: FWD.x, fz: FWD.z }, !!dance);
    traffic.update(dt, T, duck, crowd.crew, phase, cam.position, c => sound.horn(1 / (1 + Math.hypot(c.x - duck.x, c.z - duck.z) * .09)));
    gCart.scene.position.set(near(cartAt[0], duck.x), CURB, near(cartAt[1], duck.z));
    key.target.position.set(duck.x, 0, duck.z); key.position.set(duck.x + 7, 26, duck.z + 9); grade.uniforms.uT.value = T;
    ring.t += dt; ring.visible = ring.t < .7; ring.scale.setScalar(.5 + ring.t * 11); ring.material.opacity = Math.max(0, 1 - ring.t / .7) * .7;
    let n = 0; const spot = (x, y, z, r, s, l) => { if (n < BN) { M.makeRotationY(r).scale(f3.set(s, 1, l)).setPosition(x, y + .012, z); blobs.setMatrixAt(n++, M); } }; spot(duck.x, ground(duck.x, duck.z), duck.z, 0, .95, .95); spot(man.x, man.y, man.z, 0, .95, .95); if (traffic.hero) spot(traffic.hero.x, 0, traffic.hero.z, 0, 2.6, 5.9);
    for (const c of traffic.cars) if (Math.abs(c.x - duck.x) + Math.abs(c.z - duck.z) < 90) spot(c.x, 0, c.z, c.r, 2.6, 5.9); for (const q of crowd.a) if (Math.abs(q.x - cam.position.x) + Math.abs(q.z - cam.position.z) < 34) spot(q.x, q.y, q.z, 0, .95, .95); blobs.count = n; blobs.instanceMatrix.needsUpdate = true;
    sound.beat(playing && !!dance); if (flashT > 0) flashT -= dt; $('flash').style.opacity = Math.max(0, flashT * 3.2); if (playing) hud(dt);
  }
  renderer.shadowMap.autoUpdate = false; let frame = 0;
  function draw() { renderer.info.reset(); frame++; if (!low || frame % 3 === 0 || frame < 4) mirror(); renderer.shadowMap.needsUpdate = !low || frame % 3 === 1 || frame < 4; comp.render(); }

  // everything shiny reflects the square, photographed once from the middle of the avenue
  sim(1 / 60); city.update(duck.x, duck.z, T, signalPhase(T), true);
  { const cr = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cc = new THREE.CubeCamera(.5, 600, cr); cc.layers.set(0); cc.children.forEach(c => c.layers.set(0)); cc.position.set(-2, 3.4, 13); duck.o.visible = man.o.visible = false; cc.update(renderer, scene); duck.o.visible = man.o.visible = true; const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromCubemap(cr.texture).texture; scene.environmentIntensity = .85; pm.dispose(); cr.dispose(); }

  function start(saved) {
    if (playing) return; playing = true; sound.start(); sound.quack(); $('title').classList.add('off'); setTimeout(() => $('title').remove(), 700); $('hud').hidden = false; cv.focus({ preventScroll: true }); look.yaw = -.75; look.pitch = .1; idle = 0; near0 = 1;
    setTimeout(() => say(touch ? 'You call them. I will watch.' : 'Go on then. Press Q and call them.'), 1500); setTimeout(() => { $('keys').style.opacity = 0; }, 16000);
  }
  $('go').addEventListener('click', () => start()); $('go').disabled = false; bar.style.transform = 'scaleX(0)'; $('go').querySelector('span').textContent = 'Hit the street';
  const hot = self.claude?.hot; hot?.snapshot?.(() => ({ x: duck.x, z: duck.z }));

  // ---------- the loop, trading resolution for frame rate ----------
  let prev = 0, acc = 0, cnt = 0, drops = 0, warm = 0;
  function loop(ms) {
    const dt = Math.min(.05, (ms - prev) / 1000 || .016); acc += ms - prev; prev = ms; cnt++; sim(dt); draw();
    if (warm < 8) { warm++; cnt = acc = 0; return; }                // the first frames only compile shaders
    if (cnt >= 30 || acc > 900) {
      const avg = acc / cnt, top = Math.min(devicePixelRatio || 1, low ? 1 : 1.6), floor = .7; cnt = acc = 0; if (avg > 1500) return;
      if (avg > 34 && ratio > floor) { ratio = Math.max(floor, ratio * clamp(Math.sqrt(27 / avg), .6, .93)); size(); drops++; }
      else if (avg > 45 && !low && ratio <= floor && !q0.get('q')) store.set('duk-tier', 'low');       // next visit starts light
      else if (avg < 15 && ratio < top && drops < 4) { ratio = Math.min(top, ratio * 1.12); size(); }
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) sound.c?.suspend(); else if (playing) sound.c?.resume(); });
  self.QC = { duck, man, look, crowd, traffic, city, cam, scene, renderer, sim, draw, start, quack, K, THREE, phone, setDance: v => dance = v, setPhoto: v => { photoOn = v; }, set T(v) { T = v; } };
  if (!self.QC_TEST) renderer.setAnimationLoop(loop); else self.QC_READY = true;
}).catch(e => { console.error(e); $('go').querySelector('span').textContent = 'Could not load. Reload to retry'; });
