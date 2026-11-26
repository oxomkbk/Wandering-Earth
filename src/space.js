/* 深空环境
     天空      程序化银河 / 尘埃带 / 弥散星云，启动时一次性烘焙到 HDR 立方体贴图
     环境反射  同一着色器再烘一张带「太阳 + key 柔光箱」的低清版 → PMREM
     星点      原模型里的 1.9 万颗恒星 → GPU 点精灵（大小 / 色温 / 闪烁各异）
     星云      原模型的 9 个椭球体 → 椭球内光线步进的真体积
     星系 / 太阳 / 日冕 / 12 颗行星 / 行星环 → 各自的程序化着色器 */
import * as THREE from 'three';
import { LIGHT, LIGHT_PARS } from './lighting.js';
import { HASH_GLSL } from './noise.js';

/* ------------------------------------------------------------ 天空烘焙 */
const SKY_BAKE_FS = /* glsl */`
varying vec3 vDir;
uniform float uEnv;
uniform vec3 uSunDir, uKeyDir;
${HASH_GLSL}
float vn(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float ridged(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * (1.0 - abs(2.0 * vn(p) - 1.0)); p = p * 2.1 + 9.3; a *= 0.5; } return s; }

vec3 starLayer(vec3 d, float scale, float density){
  vec3 p = d * scale, id = floor(p), f = fract(p) - 0.5;
  vec3 h = hash33(id);
  float present = step(1.0 - density, h.x);
  vec3 off = (hash33(id + 31.7) - 0.5) * 0.7;
  float r = length(f - off);
  float mag = pow(h.y, 9.0) * 6.0 + 0.05;
  float core = exp(-r * r * 900.0) * mag;
  vec3 tint = mix(vec3(1.0, 0.72, 0.48), vec3(0.62, 0.78, 1.0), h.z);
  tint = mix(tint, vec3(1.0), 0.45);
  return tint * core * present;
}

void main(){
  vec3 d = normalize(vDir);
  // 银河坐标系：GN 为盘面法线，GC 指向银心（落在主镜头的画面深处）
  const vec3 GN = normalize(vec3(-0.45, 0.85, -0.07));
  vec3 GC = normalize(vec3(-0.62, -0.30, -0.72) - GN * dot(vec3(-0.62, -0.30, -0.72), GN));
  vec3 GT = cross(GN, GC);
  float lat = dot(d, GN);
  vec3 gp = vec3(dot(d, GC), dot(d, GT), lat);
  float toCore = max(dot(d, GC), -1.0);

  float warp = fbm(gp * 2.4 + 1.7);
  float band = exp(-pow((lat + (warp - 0.5) * 0.10) / 0.19, 2.0));
  float bulge = exp(-pow(acos(clamp(toCore, -1.0, 1.0)) / 0.42, 2.0)) * exp(-pow(lat / 0.24, 2.0));
  float clouds = fbm(gp * vec3(3.2, 3.2, 8.0) + warp * 1.5);
  float lanes = smoothstep(0.42, 0.66, ridged(gp * vec3(4.0, 4.0, 15.0) + 5.0) * 0.8 + clouds * 0.3);
  lanes *= exp(-pow(lat / 0.085, 2.0));

  vec3 col = vec3(0.0012, 0.0016, 0.0034);
  float glow = band * (0.25 + 1.1 * clouds * clouds) * (0.45 + 0.55 * smoothstep(-0.6, 0.9, toCore)) + bulge * 1.5;
  vec3 mw = mix(vec3(0.20, 0.30, 0.56), vec3(0.92, 0.80, 0.66), clamp(bulge * 1.2, 0.0, 1.0));
  col += mw * glow * 0.052;
  col *= 1.0 - 0.90 * lanes;
  // 尘埃带边缘被背光染成暖棕
  col += vec3(0.030, 0.018, 0.012) * lanes * (1.0 - lanes) * band * 0.4;

  // 远离银盘的弥散发射星云：低饱和，蓝绿 / 玫红 / 琥珀各占一片
  float w1 = fbm(d * 1.9 + fbm(d * 3.7 + 4.0) * 1.1);
  float w2 = fbm(d * 2.6 + 11.0 + fbm(d * 5.1) * 0.9);
  float w3 = ridged(d * 3.1 + 21.0);
  col += vec3(0.020, 0.075, 0.120) * pow(smoothstep(0.50, 0.95, w1), 2.0) * 0.20 * (0.4 + 0.6 * w3);
  col += vec3(0.130, 0.030, 0.060) * pow(smoothstep(0.55, 0.95, w2), 2.0) * 0.13 * smoothstep(-0.2, 0.7, dot(d, normalize(vec3(-0.3, -0.5, -0.8))));
  col += vec3(0.120, 0.070, 0.022) * pow(smoothstep(0.58, 0.98, w1 * w3 * 1.8), 2.0) * 0.10;

  // 四个各有身份的天区：靛紫裂谷 / 琥珀尘幕 / 冰青薄纱 / 暗红余烬。
  // 每片都是「大形 × 脊状纤维」，纤维走向被低频场扭曲，亮度集中在薄壁上
  {
    float fil = ridged(d * 5.5 + fbm(d * 2.2) * 2.2);
    float fil2 = ridged(d * 11.0 + 3.0 + w1 * 2.5);
    float lace = pow(fil, 3.0) * 0.8 + pow(fil2, 4.0) * 0.5;
    vec3 A = normalize(vec3(0.75, 0.35, 0.55)), B = normalize(vec3(0.20, -0.75, 0.62));
    vec3 C2 = normalize(vec3(-0.85, 0.40, 0.30)), D = normalize(vec3(0.55, 0.20, -0.80));
    float ra = smoothstep(0.35, 0.95, dot(d, A)) * smoothstep(0.35, 0.75, w2);
    float rb = smoothstep(0.40, 0.95, dot(d, B)) * smoothstep(0.30, 0.70, w1);
    float rc = smoothstep(0.30, 0.95, dot(d, C2)) * smoothstep(0.38, 0.78, w3 * 0.6 + w2 * 0.4);
    float rd = smoothstep(0.45, 0.97, dot(d, D)) * smoothstep(0.35, 0.72, w1 * 0.5 + w2 * 0.5);
    col += (vec3(0.090, 0.040, 0.210) + vec3(0.200, 0.030, 0.140) * lace) * ra * (0.05 + 0.20 * lace);
    col += (vec3(0.150, 0.080, 0.020) + vec3(0.220, 0.120, 0.040) * lace) * rb * (0.04 + 0.16 * lace);
    col += (vec3(0.015, 0.090, 0.120) + vec3(0.040, 0.160, 0.200) * lace) * rc * (0.04 + 0.18 * lace);
    col += (vec3(0.120, 0.020, 0.018) + vec3(0.200, 0.050, 0.030) * lace) * rd * (0.04 + 0.15 * lace);
    // 尘埃吸收：让亮区前面有暗的轮廓，产生前后层次
    float dustv = smoothstep(0.52, 0.80, fbm(d * 4.3 + 31.0));
    col *= 1.0 - 0.55 * dustv * (ra + rb + rc + rd);
  }
  // 宇宙背景的极低频冷暖渐变，避免「纯黑底」
  col += mix(vec3(0.0010, 0.0016, 0.0040), vec3(0.0036, 0.0020, 0.0016), smoothstep(-0.6, 0.6, dot(d, normalize(vec3(0.3, -0.2, 0.9))))) * (0.6 + 0.8 * w1);

  if (uEnv < 0.5) {
    // 未解析的恒星尘 + 四层星点，密度随银盘升高
    float dens = 0.07 + 0.75 * band + 0.8 * bulge;
    col += starLayer(d, 70.0, dens * 0.35) * 0.9;
    col += starLayer(d, 150.0, dens * 0.5) * 0.45;
    col += starLayer(d, 310.0, dens * 0.7) * 0.22;
    col += starLayer(d, 520.0, dens) * 0.10 * (1.0 - 0.8 * lanes);
    col += mw * band * hash31(floor(d * 900.0)) * 0.03;
    // 深空背景星系：稀疏的椭圆 / 旋涡小光斑，各有朝向与色温
    {
      vec3 p = d * 9.0, id = floor(p), f = fract(p) - 0.5;
      vec3 h = hash33(id + 7.0);
      if (h.x > 0.80) {
        vec3 o = (hash33(id + 19.0) - 0.5) * 0.5;
        vec3 ax = normalize(hash33(id + 3.0) - 0.5);
        vec3 r = f - o;
        float along = dot(r, ax);
        float e = length(r - ax * along * 0.72) * (26.0 + 30.0 * h.y);
        float g = exp(-e * e) * (0.5 + 0.5 * cos(along * 90.0 + e * 3.0)) + exp(-e * e * 6.0) * 1.6;
        col += mix(vec3(1.0, 0.80, 0.58), vec3(0.62, 0.76, 1.0), h.z) * g * 0.030 * (1.0 - 0.8 * lanes);
      }
    }
  } else {
    // 环境反射用：补进太阳、key 柔光箱和一点底光，金属才有东西可反射
    float s = max(dot(d, uSunDir), 0.0), k = max(dot(d, uKeyDir), 0.0);
    col = col * 6.0 + vec3(0.010, 0.014, 0.022);
    col += vec3(1.0, 0.78, 0.55) * (pow(s, 600.0) * 120.0 + pow(s, 24.0) * 1.2);
    col += vec3(0.45, 0.62, 1.0) * (pow(k, 10.0) * 2.2 + pow(k, 2.0) * 0.28);
    col += vec3(0.20, 0.34, 0.60) * 0.05 * (1.0 - abs(d.y));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const SKY_VS = /* glsl */`
varying vec3 vDir;
void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export function bakeSky(renderer, size = 1024) {
  const scene = new THREE.Scene();
  const m = new THREE.ShaderMaterial({
    vertexShader: SKY_VS, fragmentShader: SKY_BAKE_FS, side: THREE.BackSide,
    uniforms: { uEnv: { value: 0 }, uSunDir: LIGHT.uSunDir, uKeyDir: LIGHT.uKeyDir },
  });
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), m));
  const mk = (s) => new THREE.WebGLCubeRenderTarget(s, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const sky = mk(size);
  new THREE.CubeCamera(0.1, 100, sky).update(renderer, scene);
  m.uniforms.uEnv.value = 1;
  const envRT = mk(128);
  new THREE.CubeCamera(0.1, 100, envRT).update(renderer, scene);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromCubemap(envRT.texture).texture;
  pm.dispose(); envRT.dispose(); m.dispose();
  return { sky: sky.texture, env };
}

export function makeSkyDome(cube) {
  const m = new THREE.ShaderMaterial({
    uniforms: { tSky: { value: cube }, uTime: LIGHT.uTime, uGain: { value: 1.35 } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`
      uniform samplerCube tSky; uniform float uTime, uGain; varying vec3 vDir;
      ${HASH_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        vec3 c = textureCube(tSky, d).rgb;
        // 亮星闪烁：按方向分格取相位
        float l = dot(c, vec3(0.3, 0.5, 0.2));
        float ph = hash31(floor(d * 260.0));
        c *= 1.0 + 0.35 * sin(uTime * (1.5 + ph * 4.0) + ph * 50.0) * smoothstep(0.03, 0.25, l);
        gl_FragColor = vec4(c * uGain, 1.0);
      }`,
    side: THREE.BackSide, depthTest: false, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), m);
  mesh.frustumCulled = false; mesh.renderOrder = -1000; mesh.name = 'SkyDome';
  return mesh;
}

/* ---------------------------------------------------------------- 星点 */
const STAR_TINT = {
  M16_Starlight: [[0.62, 0.78, 1.0], 1.0], M17_Starlight_gold: [[1.0, 0.70, 0.36], 1.1],
  V5_Distant_Starlight: [[0.55, 0.70, 1.0], 0.55], V5_Distant_Gold_Starlight: [[1.0, 0.66, 0.38], 0.6],
  Galaxy_Blue_O_B_Stars: [[0.42, 0.62, 1.0], 0.8], Galaxy_Core_White: [[1.0, 0.95, 0.86], 1.3],
  Galaxy_Old_Gold_Stars: [[1.0, 0.60, 0.26], 0.8], Galaxy_Purple_HII: [[0.75, 0.40, 1.0], 0.7],
};

export function makeStars(manifest, buf) {
  const total = manifest.stars.reduce((s, x) => s + x.count, 0);
  const pos = new Float32Array(total * 3), col = new Float32Array(total * 3), dat = new Float32Array(total * 3);
  let k = 0, seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (const s of manifest.stars) {
    const src = new Float32Array(buf, s.off, s.count * 4);
    const [tint, gain] = STAR_TINT[s.material] || [[1, 1, 1], 1];
    for (let i = 0; i < s.count; i++, k++) {
      pos.set([src[i * 4], src[i * 4 + 1], src[i * 4 + 2]], k * 3);
      const r = rnd(), t = (rnd() - 0.5) * 0.5;
      // 少数极亮、多数暗弱：亮度按幂律分布
      const mag = (0.10 + 4.2 * Math.pow(r, 9)) * gain;
      col.set([tint[0] + t * 0.25, tint[1] + Math.abs(t) * 0.05, tint[2] - t * 0.25], k * 3);
      dat.set([src[i * 4 + 3], mag, rnd()], k * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3000);
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: { value: 1000 } },
    vertexShader: /* glsl */`
      attribute vec3 aCol, aDat; uniform float uTime, uPx;
      varying vec3 vCol; varying float vSpike;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = aDat.x * uPx / max(-mv.z, 1.0) * 2.0;
        float tw = 1.0 + 0.30 * sin(uTime * (1.2 + aDat.z * 3.5) + aDat.z * 80.0);
        float size = clamp(max(px * 3.0, 1.25 + aDat.y * 1.5), 1.25, 40.0);
        // 亚像素恒星：尺寸不再缩小，改为降低亮度，杜绝闪点
        float cover = clamp(px * px / 1.2, 0.18, 1.0);
        vCol = aCol * aDat.y * tw * mix(1.0, 2.2, cover);
        vSpike = smoothstep(2.2, 4.2, aDat.y);
        gl_PointSize = size;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol; varying float vSpike;
      void main(){
        vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q);
        float core = exp(-r2 * 34.0), halo = exp(-r2 * 9.0) * 0.16;
        // 最亮的几颗带十字星芒
        float spike = (exp(-abs(q.x) * 46.0) + exp(-abs(q.y) * 46.0)) * exp(-r2 * 14.0) * 0.5 * vSpike;
        float a = (core + halo + spike) * smoothstep(0.25, 0.16, r2);
        gl_FragColor = vec4(vCol * a, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.name = 'StarSprites'; pts.renderOrder = -900; pts.frustumCulled = false;
  return pts;
}

export const starMeshMaterial = (name) => {
  const [tint, gain] = STAR_TINT[name] || [[1, 1, 1], 1];
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(tint[0], tint[1], tint[2]).multiplyScalar(2.5 * gain) });
};

/* ------------------------------------------------------------ 体积星云 */
const NEB_LOOK = {
  NEB01: { a: [0.03, 0.14, 0.42], b: [0.10, 0.36, 0.62], c: [0.55, 0.80, 1.0], gain: 0.85, cut: 0.30, freq: 1.5, absorb: 0.75 },
  NEB02: { a: [0.14, 0.05, 0.34], b: [0.42, 0.12, 0.36], c: [0.95, 0.60, 0.80], gain: 0.8, cut: 0.32, freq: 1.3, absorb: 0.8 },
  NEB03: { a: [0.36, 0.03, 0.05], b: [0.62, 0.12, 0.10], c: [1.0, 0.62, 0.45], gain: 0.85, cut: 0.31, freq: 1.7, absorb: 0.8 },
  NEB04: { a: [0.26, 0.12, 0.03], b: [0.55, 0.30, 0.09], c: [1.0, 0.80, 0.52], gain: 0.8, cut: 0.32, freq: 1.4, absorb: 0.9 },
  NEB05: { a: [0.012, 0.010, 0.009], b: [0.05, 0.028, 0.016], c: [0.12, 0.07, 0.04], gain: 0.5, cut: 0.26, freq: 1.2, absorb: 1.0, dark: 1 },
  NEB06: { a: [0.02, 0.09, 0.36], b: [0.08, 0.26, 0.55], c: [0.55, 0.80, 1.0], gain: 0.8, cut: 0.32, freq: 1.2, absorb: 0.7 },
  NEB07: { a: [0.30, 0.14, 0.03], b: [0.58, 0.34, 0.11], c: [1.0, 0.84, 0.60], gain: 0.8, cut: 0.32, freq: 1.2, absorb: 0.8 },
  V7_Blue: { a: [0.02, 0.07, 0.28], b: [0.07, 0.22, 0.50], c: [0.50, 0.75, 1.0], gain: 0.7, cut: 0.34, freq: 1.8, absorb: 0.7 },
  V7_Violet: { a: [0.10, 0.03, 0.26], b: [0.28, 0.10, 0.42], c: [0.85, 0.60, 1.0], gain: 0.7, cut: 0.34, freq: 1.6, absorb: 0.7 },
};

export function makeNebulaMaterial(name, ell, steps, look) {
  const key = /^NEB/.test(name) ? name.slice(0, 5) : /Blue/.test(name) ? 'V7_Blue' : 'V7_Violet';
  const L = look || NEB_LOOK[key] || NEB_LOOK.NEB01;
  // 世界 → 单位球 的仿射矩阵
  const M = new THREE.Matrix4();
  const [a0, a1, a2] = ell.axes, r = ell.radii;
  M.set(a0[0] * r[0], a1[0] * r[1], a2[0] * r[2], ell.c[0],
        a0[1] * r[0], a1[1] * r[1], a2[1] * r[2], ell.c[1],
        a0[2] * r[0], a1[2] * r[1], a2[2] * r[2], ell.c[2],
        0, 0, 0, 1);
  const inv = M.clone().invert();
  const seed = [...name].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) % 997, 7) / 997;
  return new THREE.ShaderMaterial({
    defines: { STEPS: steps },
    uniforms: {
      uInv: { value: inv }, uNoise3: LIGHT.uNoise3, uTime: LIGHT.uTime,
      uA: { value: new THREE.Vector3(...L.a) }, uB: { value: new THREE.Vector3(...L.b) }, uC: { value: new THREE.Vector3(...L.c) },
      uP: { value: new THREE.Vector4(L.gain, L.cut, L.freq, L.absorb) },
      uSeed: { value: seed * 10 }, uDark: { value: L.dark ? 1 : 0 }, uFrame: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      varying vec3 vW;
      uniform mat4 uInv; uniform sampler3D uNoise3; uniform float uTime, uSeed, uDark, uFrame;
      uniform vec3 uA, uB, uC; uniform vec4 uP;
      ${HASH_GLSL}
      void main(){
        vec3 ro = (uInv * vec4(cameraPosition, 1.0)).xyz;
        vec3 rd = (uInv * vec4(normalize(vW - cameraPosition), 0.0)).xyz;
        float rl = length(rd); rd /= rl;
        float b = dot(ro, rd), c = dot(ro, ro) - 1.0, h = b * b - c;
        if (h < 0.0) discard;
        h = sqrt(h);
        float t0 = max(-b - h, 0.0), t1 = -b + h;
        if (t1 <= t0) discard;
        float dt = (t1 - t0) / float(STEPS);
        float t = t0 + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0); float T = 1.0;
        vec3 drift = vec3(uTime * 0.0020, uTime * 0.0011, -uTime * 0.0016);
        // 星云内部的年轻星团：照亮空腔内壁，被尘埃遮住的一侧保持昏暗
        vec3 lp = vec3(0.18, 0.05, -0.12) + (vec3(fract(uSeed * 1.7), fract(uSeed * 2.3), fract(uSeed * 3.1)) - 0.5) * 0.5;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * t; t += dt;
          float edge = 1.0 - dot(p, p);
          vec3 q = p * uP.z + uSeed;
          vec3 w = texture(uNoise3, q * 0.37 + drift).rgb - 0.5;
          vec3 qw = q + w * 1.35;
          float n1 = texture(uNoise3, qw * 0.8 + drift).r;
          // 大形：低频云团，朝椭球边界侵蚀
          float shape = smoothstep(uP.y + 0.08, uP.y + 0.55, n1 * (0.25 + 1.45 * smoothstep(0.0, 0.95, edge)));
          if (shape < 0.004) continue;
          // 细节：两级脊状噪声 → 纤维 / 激波前沿，星云的亮度主要来自这些薄壁而不是云团本体
          float n2 = texture(uNoise3, qw * 1.15 + 0.3).g;
          float n3 = texture(uNoise3, qw * 3.1 + w * 0.7).b;
          float n4 = texture(uNoise3, qw * 13.0).a;
          float r2 = 1.0 - abs(2.0 * n2 - 1.0), r3 = 1.0 - abs(2.0 * n3 - 1.0);
          float wisps = pow(r2, 9.0) * 1.3 + pow(r3, 9.0) * 0.55;
          float d = shape * (0.012 + wisps * (0.6 + 0.8 * n4));
          float a = 1.0 - exp(-d * dt * 2.4);
          vec3 toL = lp - p; float dl = length(toL);
          float glow = 1.0 / (1.0 + dl * dl * 4.0);
          vec3 em = mix(uA, uB, smoothstep(0.2, 0.8, n2 * 0.6 + n3 * 0.4));
          em = em * (0.22 + 1.3 * glow) + uC * glow * glow * wisps * 0.5;
          // 云团深处的暗尘
          em *= 1.0 - 0.7 * smoothstep(0.55, 0.85, n1) * (1.0 - glow) * (1.0 - uDark);
          acc += T * a * em * uP.x;
          T *= 1.0 - a * uP.w * mix(0.5, 1.0, uDark) - shape * dt * 0.10 * uDark;
          if (T < 0.03) break;
        }
        gl_FragColor = vec4(acc, 1.0 - T);
      }`,
    side: THREE.BackSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    premultipliedAlpha: true,
  });
}

/* ---------------------------------------------------------------- 星系 */
export function makeGalaxyMaterial(tex, seed) {
  return new THREE.ShaderMaterial({
    uniforms: { tMap: { value: tex }, uTime: LIGHT.uTime, uSeed: { value: seed } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tMap; uniform float uTime, uSeed; varying vec2 vUv;
      void main(){
        vec2 q = vUv - 0.5;
        float r = length(q) * 2.0;
        // 较差自转：内圈转得快
        float a = uTime * 0.004 * (1.0 + uSeed * 0.5) / (0.25 + r);
        float cs = cos(a), sn = sin(a);
        vec4 t = texture2D(tMap, mat2(cs, -sn, sn, cs) * q + 0.5);
        float feather = pow(clamp(1.0 - smoothstep(0.55, 1.0, r), 0.0, 1.0), 1.6);
        vec3 c = t.rgb * t.a * feather;
        c = c * 1.5 + pow(c, vec3(2.2)) * 5.0;     // 核球进入 HDR，交给辉光
        gl_FragColor = vec4(c, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

/* ---------------------------------------------------------- 太阳与日冕 */
/** 太阳活动强度（0 = 平静，1 = 耀斑峰值），由事件系统驱动 */
export const SUN = { uFlare: { value: 0 } };

export function makeSunMaterials(tex, center, radius) {
  const u = { uCenter: { value: center }, uR: { value: radius }, uNoise3: LIGHT.uNoise3, uTime: LIGHT.uTime, tMap: { value: tex }, uFlare: SUN.uFlare };
  const vs = 'varying vec3 vW; varying vec2 vUv; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vUv = uv; gl_Position = projectionMatrix * viewMatrix * w; }';
  const head = /* glsl */`
    precision highp sampler3D;
    varying vec3 vW; varying vec2 vUv;
    uniform vec3 uCenter; uniform float uR, uTime, uFlare; uniform sampler3D uNoise3; uniform sampler2D tMap;`;
  const surface = new THREE.ShaderMaterial({
    uniforms: u, vertexShader: vs,
    fragmentShader: head + /* glsl */`
      void main(){
        vec3 n = normalize(vW - uCenter), V = normalize(cameraPosition - vW);
        float mu = max(dot(n, V), 0.0);
        vec3 q = n * 2.2;
        vec3 w = texture(uNoise3, q * 0.6 + uTime * 0.004).rgb - 0.5;
        float cell = texture(uNoise3, q * 5.0 + w * 0.6 + vec3(0.0, uTime * 0.010, 0.0)).b;     // 米粒组织
        float big = texture(uNoise3, q * 0.9 + w * 0.8 - uTime * 0.003).r;                     // 超米粒 / 活动区
        float spot = smoothstep(0.86, 0.95, texture(uNoise3, q * 1.3 + 3.0).g + big * 0.12);  // 黑子
        float flare = smoothstep(0.74, 0.95, big * 0.6 + texture(uNoise3, q * 1.7 + uTime * 0.012).g * 0.6); // 耀斑亮区
        vec3 tx = texture2D(tMap, vUv).rgb;
        float lumT = dot(tx, vec3(0.4, 0.4, 0.2));
        float fine = texture(uNoise3, q * 14.0 + w + vec3(uTime * 0.02, 0.0, 0.0)).a;
        float heat = 0.30 + 0.50 * cell + 0.30 * big + 0.25 * fine + 0.0 * lumT;
        heat *= 1.0 - 0.7 * spot;
        // 临边昏暗 + 色温梯度：边缘更红
        float limb = 0.42 + 0.58 * pow(mu, 0.55);
        vec3 col = mix(vec3(0.95, 0.16, 0.01), vec3(1.0, 0.62, 0.16), clamp(heat * limb * 1.15, 0.0, 1.0));
        col = mix(col, vec3(1.0, 0.86, 0.55), smoothstep(0.72, 1.0, heat * limb));
        col = mix(col, vec3(1.0, 0.92, 0.70), flare * 0.7);
        col *= (1.6 + 6.0 * heat * heat) * limb + flare * 9.0;
        // 耀斑：活动区整体爆亮，并沿米粒组织向外扩散
        float act = smoothstep(0.55, 0.9, big * 0.7 + cell * 0.3);
        col += vec3(1.0, 0.86, 0.62) * uFlare * (act * 28.0 + 2.0) * limb;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const corona = (gain, power, streamers) => new THREE.ShaderMaterial({
    uniforms: { ...u, uGain: { value: gain }, uPow: { value: power }, uStr: { value: streamers } },
    vertexShader: vs,
    fragmentShader: head + /* glsl */`
      uniform float uGain, uPow, uStr;
      void main(){
        vec3 n = normalize(vW - uCenter), V = normalize(cameraPosition - vW);
        float mu = min(abs(dot(n, V)), 1.0);   // 归一化误差可能让点积略大于 1，pow(负数) = NaN
        // 贴边最亮、向外衰减；流光沿磁力线方向拉丝并缓慢起伏
        float rim = pow(1.0 - mu, uPow);
        float st = texture(uNoise3, n * 2.4 + vec3(0.0, uTime * 0.006, 0.0)).r * 0.6 + texture(uNoise3, n * 7.0 - uTime * 0.004).g * 0.4;
        float I = rim * mix(1.0, 0.25 + 1.6 * st * st, uStr) * (1.0 + 2.2 * uFlare * (0.4 + st));
        gl_FragColor = vec4(vec3(1.0, 0.50, 0.16) * I * uGain, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  return { Sun_Granulated_Plasma: surface, Sol_Corona_Optical_Shell: corona(1.6, 2.2, 0.7), Sol_Faint_Outer_Corona: corona(0.7, 1.6, 0.9) };
}

/** 太阳眩光：永远朝向相机的大幅柔光片（受深度遮挡 → 被地球挡住时自然形成日冕环） */
export function makeSunGlare(center, radius) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uK: { value: 1 }, uFlare: SUN.uFlare },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      varying vec2 vUv; uniform float uTime, uK, uFlare;
      void main(){
        float r = length(vUv);
        float core = 0.020 / (r * r + 0.012);
        float halo = exp(-r * 3.2) * 0.9;
        // 横向拉丝 + 六道极淡的衍射芒
        float streak = exp(-abs(vUv.y) * 26.0) * exp(-abs(vUv.x) * 1.6) * 0.9;
        float ang = atan(vUv.y, vUv.x + 1e-6);
        float rays = pow(abs(cos(ang * 3.0 + 0.3)), 40.0) * exp(-r * 2.4) * 0.35;
        float I = (core + halo + streak + rays) * smoothstep(1.0, 0.55, r);
        gl_FragColor = vec4(vec3(1.0, 0.70, 0.42) * I * 1.7 * uK * (1.0 + 1.4 * uFlare), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 16, radius * 16), m);
  mesh.position.copy(center);
  mesh.name = 'SunGlare'; mesh.renderOrder = 20;
  mesh.onBeforeRender = (r, s, cam) => {
    mesh.quaternion.copy(cam.quaternion); mesh.updateMatrixWorld();
    // 贴近太阳时眩光让位给光球层细节
    m.uniforms.uK.value = THREE.MathUtils.smoothstep(cam.position.distanceTo(center), radius * 4, radius * 14);
  };
  return mesh;
}

/* ---------------------------------------------------------------- 行星 */
// [底色A, 底色B, 点缀C, 条带数, 噪声频率, 条带占比, 点缀量, 自发光色, 发光阈值, 大气色, 大气强度, 高光, 自转, 陨坑]
const PLANETS = {
  P01: { a: [0.05, 0.12, 0.09], b: [0.20, 0.24, 0.14], c: [0.75, 0.80, 0.84], bands: 0, freq: 1.6, mix: 0, cAmt: 0.75, atmo: [0.30, 0.55, 1.0], aK: 0.9, spec: 0.3, rot: 0.010 },
  P02: { a: [0.42, 0.62, 0.78], b: [0.82, 0.90, 0.97], c: [0.16, 0.34, 0.55], bands: 0, freq: 2.2, mix: 0, cAmt: 0.55, atmo: [0.55, 0.80, 1.0], aK: 0.6, spec: 0.8, rot: 0.007, crack: 1 },
  P03: { a: [0.42, 0.17, 0.07], b: [0.78, 0.44, 0.20], c: [0.25, 0.09, 0.05], bands: 5, freq: 1.8, mix: 0.25, cAmt: 0.5, atmo: [1.0, 0.55, 0.30], aK: 0.5, spec: 0.05, rot: 0.008 },
  P04: { a: [0.01, 0.06, 0.22], b: [0.03, 0.18, 0.42], c: [0.85, 0.90, 0.95], bands: 0, freq: 1.5, mix: 0, cAmt: 0.6, atmo: [0.30, 0.60, 1.0], aK: 1.1, spec: 1.2, rot: 0.012 },
  P05: { a: [0.62, 0.42, 0.26], b: [0.90, 0.78, 0.60], c: [0.50, 0.20, 0.10], bands: 13, freq: 1.2, mix: 0.9, cAmt: 0.45, atmo: [1.0, 0.80, 0.60], aK: 0.5, spec: 0.0, rot: 0.02, gas: 1 },
  P06: { a: [0.50, 0.56, 0.68], b: [0.82, 0.80, 0.70], c: [0.30, 0.38, 0.55], bands: 9, freq: 1.0, mix: 0.92, cAmt: 0.3, atmo: [0.70, 0.80, 1.0], aK: 0.6, spec: 0.0, rot: 0.018, gas: 1 },
  P07: { a: [0.030, 0.022, 0.020], b: [0.10, 0.07, 0.06], c: [0.02, 0.01, 0.01], bands: 0, freq: 2.0, mix: 0, cAmt: 0.5, emis: [1.0, 0.24, 0.03], eK: 3.5, atmo: [1.0, 0.35, 0.12], aK: 0.5, spec: 0.1, rot: 0.006 },
  P08: { a: [0.05, 0.02, 0.01], b: [0.16, 0.06, 0.02], c: [0.02, 0.01, 0.0], bands: 0, freq: 1.4, mix: 0, cAmt: 0.4, emis: [1.0, 0.38, 0.05], eK: 6.0, atmo: [1.0, 0.45, 0.12], aK: 0.9, spec: 0.1, rot: 0.009, lava: 1 },
  P09: { a: [0.36, 0.42, 0.50], b: [0.70, 0.76, 0.84], c: [0.20, 0.24, 0.30], bands: 0, freq: 2.4, mix: 0, cAmt: 0.5, atmo: [0.6, 0.75, 1.0], aK: 0.15, spec: 0.5, rot: 0.004, crater: 1, crack: 1 },
  P10: { a: [0.62, 0.42, 0.14], b: [0.90, 0.74, 0.40], c: [0.45, 0.24, 0.08], bands: 6, freq: 1.1, mix: 0.55, cAmt: 0.4, atmo: [1.0, 0.72, 0.30], aK: 1.6, spec: 0.0, rot: 0.014, gas: 1 },
  P11: { a: [0.16, 0.16, 0.17], b: [0.44, 0.43, 0.42], c: [0.08, 0.08, 0.09], bands: 0, freq: 2.2, mix: 0, cAmt: 0.6, atmo: [0.5, 0.5, 0.5], aK: 0.0, spec: 0.0, rot: 0.003, crater: 1 },
  P12: { a: [0.012, 0.018, 0.026], b: [0.05, 0.07, 0.10], c: [0.0, 0.0, 0.0], bands: 4, freq: 1.5, mix: 0.4, cAmt: 0.3, emis: [0.25, 0.75, 1.0], eK: 1.6, atmo: [0.20, 0.55, 1.0], aK: 1.2, spec: 0.6, rot: 0.011 },
};

export function makePlanetMaterial(name, center, radius) {
  const P = PLANETS[name.slice(0, 3)] || PLANETS.P11;
  const seed = Number(name.slice(1, 3)) * 1.37;
  return new THREE.ShaderMaterial({
    uniforms: {
      uCenter: { value: center }, uR: { value: radius }, uNoise3: LIGHT.uNoise3, uTime: LIGHT.uTime, uSunPos: LIGHT.uSunPos,
      uA: { value: new THREE.Vector3(...P.a) }, uB: { value: new THREE.Vector3(...P.b) }, uC: { value: new THREE.Vector3(...P.c) },
      uP: { value: new THREE.Vector4(P.bands, P.freq, P.mix, P.cAmt) },
      uE: { value: new THREE.Vector4(...(P.emis || [0, 0, 0]), P.eK || 0) },
      uAt: { value: new THREE.Vector4(...P.atmo, P.aK) },
      uQ: { value: new THREE.Vector4(P.spec, P.rot, seed, (P.crater ? 1 : 0) + (P.crack ? 2 : 0) + (P.gas ? 4 : 0) + (P.lava ? 8 : 0)) },
    },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      varying vec3 vW;
      uniform vec3 uCenter, uSunPos, uA, uB, uC; uniform float uR, uTime; uniform sampler3D uNoise3;
      uniform vec4 uP, uE, uAt, uQ;
      void main(){
        vec3 n = normalize(vW - uCenter), V = normalize(cameraPosition - vW), L = normalize(uSunPos - uCenter);
        int flags = int(uQ.w + 0.5);
        const vec3 AX = normalize(vec3(0.25, 1.0, 0.12));
        float ang = uTime * uQ.y + uQ.z;
        float cs = cos(ang), sn = sin(ang);
        vec3 q = n * cs + cross(AX, n) * sn + AX * dot(AX, n) * (1.0 - cs);
        float lat = dot(q, AX);
        vec3 s = q * uP.y + uQ.z;
        vec3 w = texture(uNoise3, s * 0.45).rgb - 0.5;
        float f1 = texture(uNoise3, s + w * 0.7).r;
        float f2 = texture(uNoise3, s * 3.3 + w).g;
        float f3 = texture(uNoise3, s * 9.5).b;
        float feat = f1 * 0.58 + f2 * 0.30 + f3 * 0.12;
        // 气态行星：纬向条带被湍流撕扯
        float turb = (flags / 4) % 2 == 1 ? 1.0 : 0.35;
        float bandv = sin(lat * uP.x + (f1 - 0.5) * 2.6 * turb + (f2 - 0.5) * 1.2 * turb) * 0.5 + 0.5;
        float m = mix(feat, bandv * 0.75 + feat * 0.25, uP.z);
        vec3 alb = mix(uA, uB, smoothstep(0.30, 0.70, m));
        alb = mix(alb, uC, smoothstep(0.58, 0.82, f2 * 0.55 + m * 0.45) * uP.w);
        float h = feat;
        if (flags % 2 == 1) {         // 陨坑：高频阈值出环形明暗
          float c1 = texture(uNoise3, s * 2.3 + 5.0).a, c2 = texture(uNoise3, s * 6.1 + 2.0).a;
          float pit = smoothstep(0.62, 0.72, c1) + smoothstep(0.66, 0.74, c2) * 0.6;
          float rimc = smoothstep(0.55, 0.62, c1) * (1.0 - smoothstep(0.62, 0.70, c1));
          alb *= 1.0 - 0.35 * pit; alb += 0.10 * rimc; h -= pit * 0.3;
        }
        if ((flags / 2) % 2 == 1) {   // 冰裂
          float cr = smoothstep(0.90, 0.98, 1.0 - abs(2.0 * f2 - 1.0));
          alb = mix(alb, uC, cr * 0.8);
        }
        float ndl = dot(n, L);
        float lit = smoothstep(-0.10, 0.20, ndl) * max(ndl * 0.9 + 0.1, 0.0);
        // 用高度的屏幕导数给光照加一点起伏
        lit *= 1.0 + clamp((dFdx(h) + dFdy(h)) * 14.0, -0.35, 0.35) * (1.0 - uP.z);
        vec3 col = alb * (vec3(1.0, 0.86, 0.70) * 1.7 * lit + vec3(0.010, 0.014, 0.024));
        vec3 H = normalize(L + V);
        col += vec3(1.0, 0.88, 0.72) * pow(max(dot(n, H), 0.0), 60.0) * uQ.x * step(0.0, ndl) * (1.0 - smoothstep(0.3, 0.7, m));
        // 熔岩 / 城市光：只在暗处显现
        if (uE.w > 0.0) {
          float lv = (flags / 8) % 2 == 1
            ? smoothstep(0.86, 0.97, 1.0 - abs(2.0 * f1 - 1.0)) + smoothstep(0.90, 0.98, 1.0 - abs(2.0 * f2 - 1.0)) * 0.7
            : smoothstep(0.70, 0.92, f2 * 0.6 + f3 * 0.4) * smoothstep(0.45, 0.6, f1);
          lv *= 0.7 + 0.3 * sin(uTime * 0.5 + f3 * 20.0);
          col += uE.rgb * lv * uE.w * (1.0 - 0.75 * lit);
        }
        float fr = pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 3.0);
        col += uAt.rgb * fr * uAt.w * (0.06 + 0.94 * smoothstep(-0.25, 0.35, ndl)) * 0.9;
        col *= 1.0 - 0.35 * fr * (1.0 - min(uAt.w, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

export function makeRingMaterial(center, planetR) {
  return new THREE.ShaderMaterial({
    uniforms: { uCenter: { value: center }, uR: { value: planetR }, uNoise3: LIGHT.uNoise3, uSunPos: LIGHT.uSunPos },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      varying vec3 vW; uniform vec3 uCenter, uSunPos; uniform float uR; uniform sampler3D uNoise3;
      void main(){
        vec3 d = vW - uCenter; float r = length(d) / uR;
        float b1 = texture(uNoise3, vec3(r * 1.7, 0.31, 0.57)).r, b2 = texture(uNoise3, vec3(r * 9.0, 0.11, 0.77)).g;
        float dens = smoothstep(0.25, 0.75, b1 * 0.6 + b2 * 0.4);
        dens *= smoothstep(1.15, 1.30, r) * (1.0 - smoothstep(2.05, 2.25, r));
        dens *= 1.0 - (1.0 - smoothstep(0.015, 0.05, abs(r - 1.70))) * 0.85;   // 卡西尼缝
        // 行星投在环上的影子
        vec3 L = normalize(uSunPos - uCenter);
        float bb = dot(d, L); float dd = length(d - L * bb);
        float sh = bb < 0.0 ? smoothstep(uR * 0.96, uR * 1.04, dd) : 1.0;
        vec3 col = mix(vec3(0.62, 0.56, 0.46), vec3(0.86, 0.88, 0.92), b2) * (0.10 + 1.5 * sh);
        gl_FragColor = vec4(col * dens, dens * 0.85);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true,
  });
}
