// City layout constants and the street lighting that every material in the scene shares.
// The street grid repeats every P metres, so each pixel can work out which street lamps,
// shop windows and Times Square screens are near it: thousands of lights at a fixed cost.
import * as THREE from 'three';

export const P = 84;        // distance between two avenues / two streets
export const N = 6;         // the city repeats every N blocks
export const L = P * N;
export const RA = 8, SA = 5;      // avenue: half roadway, sidewalk (avenues run along z)
export const RS = 5, SS = 4;      // street: half roadway, sidewalk (streets run along x)
export const FX = RA + SA, FZ = RS + SS;   // building line
export const CURB = 0.15;

export const mod = (a, n) => ((a % n) + n) % n;
export const near = (a, c) => a - Math.round((a - c) / L) * L;     // copy of a that is closest to c
export const cell = v => v - Math.round(v / P) * P;                // signed distance to the nearest road axis

export const flash = { value: 0 };

export function installCityLight(tier) {
  const lampLoops = tier === 'low' ? 1 : 2;
  // modest graphics chips get the diffuse part only; the wet street still mirrors the lights themselves
  const lit = tier === 'low' ? 'reflectedLight.directDiffuse += directLight.color * saturate(dot(geometryNormal, directLight.direction)) * BRDF_Lambert(material.diffuseColor);'
    : 'RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);';
  THREE.ShaderChunk.common += /* glsl */`
#ifndef CITY_COMMON
#define CITY_COMMON
float cHash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 cLampCol(vec2 id){ float h = cHash(mod(id, 24.) + 3.7); return h < .7 ? vec3(1., .47, .15) : h < .88 ? vec3(1., .74, .45) : vec3(.80, .90, 1.); }
vec3 cShopCol(float s, float k){
  float a = s / 9. + k * 7.3; float i = floor(a), f = smoothstep(.25, .75, fract(a));
  float h0 = cHash(vec2(mod(i, 56.), k)), h1 = cHash(vec2(mod(i + 1., 56.), k));
  vec3 c0 = h0 < .4 ? vec3(1., .70, .38) : h0 < .6 ? vec3(.85, .95, 1.) : h0 < .74 ? vec3(1., .16, .12) : h0 < .84 ? vec3(.25, .75, 1.) : vec3(.08, .07, .06);
  vec3 c1 = h1 < .4 ? vec3(1., .70, .38) : h1 < .6 ? vec3(.85, .95, 1.) : h1 < .74 ? vec3(1., .16, .12) : h1 < .84 ? vec3(.25, .75, 1.) : vec3(.08, .07, .06);
  return mix(c0, c1, f);
}
#endif
`;
  THREE.ShaderChunk.lights_fragment_end += /* glsl */`
{
  vec3 wP = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
  mat3 wV = mat3(viewMatrix);
  vec2 cC = round(wP.xz / ${P}.0);
  vec2 cL = wP.xz - cC * ${P}.0;
  // street lamps on both sides of the nearest avenue and the nearest street; nothing above the lamp heads is lit by them
  if (wP.y < 8.3) for (int r = 0; r < 2; r++) {
    float across = r == 0 ? cL.x : cL.y;
    if (abs(across) > 34.) continue;
    float along = r == 0 ? wP.z : wP.x;
    float off = r == 0 ? 6.4 : 3.7;
    float ph = r == 0 ? .5 : 0.;
    for (int s = 0; s < 2; s++) {
      float sg = s == 0 ? 1. : -1.;
      float k0 = floor(along / 21. - ph);
      for (int k = 0; k < ${lampLoops}; k++) {
        float id = ${lampLoops === 1 ? 'round(along / 21. - ph)' : 'k0 + float(k)'};
        if (r == 1 && mod(id, 4.) < .5) continue;
        float la = (id + ph) * 21.;
        vec3 lp = r == 0 ? vec3(cC.x * ${P}.0 + sg * off, 8.25, la) : vec3(la, 8.25, cC.y * ${P}.0 + sg * off);
        vec3 d = lp - wP; float l2 = dot(d, d); float l1 = sqrt(l2);
        float win = 1. - smoothstep(12., 23., abs(la - along)) ;
        if (win <= 0. || l1 > 32.) continue;
        vec3 ld = d / l1;
        float cone = smoothstep(.02, .62, ld.y);
        directLight.color = cLampCol(vec2(id + sg * 5., cC[r] * 3. + float(r))) * (118. * win * cone / (l2 + 2.) * (1. - smoothstep(22., 32., l1)));
        directLight.direction = wV * ld; directLight.visible = true;
        ${lit}
      }
    }
  }
  // light spilling out of the shop fronts
  float hF = exp(-max(0., wP.y - 2.6) * .75);
  if (hF > .02) {
    float da = ${FX}.0 - abs(cL.x), ds = ${FZ}.0 - abs(cL.y);
    if (da > -.6 && da < 18.) {
      float open = smoothstep(${FZ}.0, ${FZ + 3}.0, abs(cL.y)); float sx = sign(cL.x);
      directLight.color = cShopCol(wP.z, sx + cC.x * 2.) * (2.3 * hF * open * exp(-max(da, 0.) * .30));
      directLight.direction = wV * normalize(vec3(sx * max(da, .4), 1.9 - wP.y * .8, 0.)); directLight.visible = true;
      ${lit}
    }
    if (ds > -.6 && ds < 12.) {
      float open = smoothstep(${FX}.0, ${FX + 3}.0, abs(cL.x)); float sz = sign(cL.y);
      directLight.color = cShopCol(wP.x, sz + cC.y * 2. + 40.) * (1.3 * hF * open * exp(-max(ds, 0.) * .34));
      directLight.direction = wV * normalize(vec3(0., 1.9 - wP.y * .8, sz * max(ds, .4))); directLight.visible = true;
      ${lit}
    }
  }
  // the giant screens round the square at (0,0)
  vec2 q = wP.xz - round(wP.xz / ${L}.0) * ${L}.0;
  float tsq = 1. - smoothstep(30., 95., length(q));
  if (tsq > 0. && wP.y < 60.) {
    for (int i = 0; i < 4; i++) {
      vec3 lp = i == 0 ? vec3(13., 15., -26.) : i == 1 ? vec3(-13., 15., -26.) : i == 2 ? vec3(13., 15., 26.) : vec3(-13., 15., 26.);
      vec3 lc = i == 0 ? vec3(1., .42, .10) : i == 1 ? vec3(.12, .26, 1.) : i == 2 ? vec3(1., .10, .48) : vec3(1., .82, .55);
      vec3 d = lp - vec3(q.x, wP.y, q.y); float l2 = dot(d, d);
      directLight.color = lc * (tsq * 560. / (l2 + 90.));
      directLight.direction = wV * (d / sqrt(l2)); directLight.visible = true;
      ${lit}
    }
  }
}
`;
  // haze: warm near the street, colder and thinner above the roofs
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth; varying float vFogY;\n#endif`;
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG\n vFogDepth = length(mvPosition.xyz); vFogY = (transpose(mat3(viewMatrix)) * mvPosition.xyz).y + cameraPosition.y;\n#endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n uniform vec3 fogColor; varying float vFogDepth; varying float vFogY;\n uniform float fogDensity;\n#endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
    float fgH = exp(-max(vFogY, 0.) * .011);
    float fgF = 1. - exp(-vFogDepth * fogDensity * (.35 + .65 * fgH) - vFogDepth * vFogDepth * fogDensity * fogDensity * .55);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * mix(vec3(.42, .52, .95), vec3(1.25, 1., .82), fgH), fgF);
  #endif`;
}

// small tiling noise used by the street, puddles and steam
export function noiseTexture(size = 256) {
  const d = new Uint8Array(size * size * 4);
  const rnd = (x, y, s) => { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  const val = (u, v, f, s) => {
    const x = u * f, y = v * f, xi = Math.floor(x), yi = Math.floor(y), a = x - xi, b = y - yi;
    const sx = a * a * (3 - 2 * a), sy = b * b * (3 - 2 * b), g = (i, j) => rnd(mod(xi + i, f), mod(yi + j, f), s);
    return (g(0, 0) * (1 - sx) + g(1, 0) * sx) * (1 - sy) + (g(0, 1) * (1 - sx) + g(1, 1) * sx) * sy;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, i = (y * size + x) * 4;
    for (let c = 0; c < 4; c++) {
      let a = 0, w = .5, f = c === 3 ? 32 : 4;
      for (let o = 0; o < (c === 3 ? 3 : 5); o++) { a += w * val(u, v, f, c * 9 + o); w *= .5; f *= 2; }
      d[i + c] = Math.min(255, a * 265);
    }
  }
  const t = new THREE.DataTexture(d, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true; return t;
}
