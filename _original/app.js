/* 《流浪地球》V10 宇宙场景 · Three.js 展示页
   GLB 由 _work/ultimate/export_v10_web.py 生成；材质补偿参数在 assets/meta.json。 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { PostFX } from './postfx.js';

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) ? Number(Q.get(k)) : d);
const flag = (k, d) => (Q.has(k) ? Q.get(k) !== '0' : d);

const CFG = {
  cam: num('cam', 0),
  bloom: flag('bloom', false),   // 默认忠实还原 V10 原片；辉光为可选增强
  dpr: num('dpr', Math.min(window.devicePixelRatio || 1, 1.5)),
  autorot: flag('autorot', false),
  letterbox: flag('letterbox', false),
  lightmul: num('lightmul', 1.0),
  fovscale: num('fovscale', 1.0),
  lite: flag('lite', false),
};

const CAM_CN = {
  'Camera_01_Cosmic_Epic': '宇宙史诗 · 主镜头',
  'Camera_02_Planetary_Engine_Closeup': '行星发动机 · 特写',
  'Camera_03_Universe_Panorama': '宇宙全景',
  'Camera_04_Orbital_Station_Detail': '轨道空间站',
  'Camera_05_Engine_Industrial_Macro': '发动机工业宏观',
  'Camera_06_Heavy_Transport_Detail': '重型运输舰',
  'Camera_07_Frozen_Earth_Detail': '冰封地球',
  'Camera_08_Solar_Photosphere': '太阳光球层',
  'Camera_09_Spiral_Galaxy_Detail': '螺旋星系',
  'Camera_10_Space_Elevator': '太空电梯',
  'Camera_11_Equatorial_Megaring': '赤道巨环',
  'Camera_12_Surface_Engine_Network': '地表发动机网络',
  'Camera_13_Migration_Flagship': '迁徙旗舰',
  'Camera_14_Engine_Atmospheric_Crown': '发动机大气冠',
  'Camera_15_Frozen_Underground_City': '冰封地下城',
  'Camera_16_ARK02_Construction': '方舟建造',
  'Camera_17_Lunar_Rescue': '月球救援',
};
const LAYER_CN = {
  '01_SPACE_ENVIRONMENT': '太空环境 · 恒星 / 星系 / 星云',
  '02_EARTH': '地球 · 冰封地表与城市',
  '03_PLANETARY_ENGINES': '行星发动机群',
  '04_EQUATORIAL_ENGINES': '赤道转向发动机环',
  '05_SPACE_ELEVATOR': '太空电梯',
  '06_SPACE_STATION': '空间站',
  '07_SPACESHIPS': '飞船编队',
  '08_SPACE_INFRASTRUCTURE': '轨道基础设施',
  '09_LIGHTING': '灯光辅助',
  '10_CAMERAS': '相机辅助',
  '11_FX': '特效 / 光柱 / 尾焰',
  '12_LUNAR_RESCUE': '月球救援',
  '12_RENDER_ELEMENTS': '渲染元素',
  'MISC': '其他 / 共享实例',
};

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const loading = $('loading');
const setLoad = (pct, sub, note) => {
  $('lfill').style.width = Math.max(0, Math.min(100, pct)) + '%';
  if (sub) $('lsub').textContent = sub;
  if (note) $('lnote').textContent = note;
};

const renderer = new THREE.WebGLRenderer({
  canvas, antialias: !CFG.lite, alpha: false,
  logarithmicDepthBuffer: true, powerPreference: 'high-performance',
});
renderer.setPixelRatio(CFG.dpr);
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
// 色调映射恒由渲染器负责；后处理只做柔光叠加与 sRGB 编码，避免双重/缺失 tone mapping
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.setClearColor(0x04060a, 1);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04060a);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 200000);
camera.position.set(120, 82, 195);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.9;
controls.panSpeed = 0.7;
controls.minDistance = 0.5;
controls.maxDistance = 12000;
controls.autoRotate = CFG.autorot;
controls.autoRotateSpeed = 0.28;

let post = null;
if (CFG.bloom) {
  post = new PostFX(renderer, scene, camera);
  post.setSize(innerWidth * CFG.dpr, innerHeight * CFG.dpr);
}

/* ------------------------------------------------------------ 程序化补偿 */
const NOISE_GLSL = `
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n31(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(h31(i+vec3(0,0,0)), h31(i+vec3(1,0,0)), f.x),
                mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), f.x), f.y);
  float b = mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), f.x),
                mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), f.x), f.y);
  return mix(a, b, f.z);
}
float fbm3(vec3 p){
  float s = 0.0, a = 0.5;
  for(int i = 0; i < 3; i++){ s += a * n31(p); p *= 2.03; a *= 0.5; }
  return clamp(s / 0.875, 0.0, 1.0);
}
`;

/* ---------------------------------------------------------------------------
   V10 材质重建：导出器把所有「体积/透明」材质压成中灰加色，会在网页里变成
   灰色硬边椭圆、地球白球和白色实心尖刺。这里按材质原本的用途分组，用
   onBeforeCompile 注入 UV 径向渐隐 / Fresnel / 轴向渐隐 / 程序化云纹，
   把 Blender 里的软体积效果在 WebGL 里重建。
   --------------------------------------------------------------------------- */
const FX_CODE = {
  // 星云软云：中心亮、边缘 alpha→0，叠 fbm 噪声避免均匀色块
  disk: `
    float r = length(vPUv - vec2(0.5)) * 2.0;
    float n1 = fbm3(vec3(vPUv * uNScale, 0.37));
    float n2 = fbm3(vec3(vPUv * uNScale * 2.7, 1.13));
    float rr = r + (n1 - 0.5) * 1.05;
    float edge = pow(clamp(1.0 - smoothstep(uInner, 1.25, rr), 0.0, 1.0), uPow);
    float cloud = smoothstep(0.20, 0.72, n1 * 0.62 + n2 * 0.38);
    float a = edge * (0.06 + 0.94 * cloud);
    diffuseColor.a *= a * uOpacity;
    diffuseColor.rgb *= (0.55 + 0.90 * n1);
  `,
  // 星系贴图盘：贴图 alpha 保留，额外做径向羽化消矩形边
  galaxy: `
    float r = length(vPUv - vec2(0.5)) * 2.0;
    float a = pow(clamp(1.0 - smoothstep(uInner, 1.0, r), 0.0, 1.0), uPow);
    diffuseColor.a *= a * uOpacity;
  `,
  // 大气 / 日冕：只亮边缘，中心透明（等效 Blender 的 Fresnel 壳）
  fresnel: `
    vec3 V = normalize(-vPView);
    vec3 N = normalize(vPNormal);
    float f = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), uPow);
    f = smoothstep(uInner, 1.0, f);
    diffuseColor.a *= f * uOpacity;
    diffuseColor.rgb *= (0.72 + 0.60 * f);
  `,
  // 离子尾焰：两端渐隐 + 横向羽化，细核心，不做实心白锥
  plume: `
    float v = clamp(vPUv.y, 0.0, 1.0);
    float u = clamp(vPUv.x, 0.0, 1.0);
    float axial = pow(max(0.0, sin(3.14159265 * v)), uPow);
    float radial = pow(clamp(1.0 - abs(u - 0.5) * 2.0, 0.0, 1.0), 2.0);
    float n = fbm3(vec3(vPUv * uNScale, 0.71));
    diffuseColor.a *= axial * radial * mix(0.18, 1.0, n) * uOpacity;
    diffuseColor.rgb *= (0.60 + 0.70 * n);
  `,
  // 云层：世界坐标噪声生成不均匀薄雾，低 alpha
  cloud: `
    float n = fbm3(vPWPos * uNScale);
    float a = smoothstep(0.32, 0.80, n);
    diffuseColor.a *= a * uOpacity;
    diffuseColor.rgb *= (0.72 + 0.45 * n);
  `,
  // 金属 / 地表：程序化明暗，恢复工业细节层次
  ramp: `
    float n = fbm3(vPWPos * uNScale);
    diffuseColor.rgb *= mix(uLo, uHi, n);
  `,
  crust: `
    float n = fbm3(vPWPos * uNScale);
    // 原材质把 daymap 与冰封色调做过混合，导出简化时丢了，这里补回来
    float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    vec3 icy = mix(vec3(0.10, 0.22, 0.38), vec3(0.72, 0.84, 0.95),
                   smoothstep(0.06, 0.62, lum));
    diffuseColor.rgb = mix(diffuseColor.rgb, icy, 0.40);
    diffuseColor.rgb *= mix(0.84, 1.12, n);
  `,
  ring: `
    float n = fbm3(vPWPos * uNScale);
    diffuseColor.rgb *= mix(0.70, 1.30, n);
    diffuseColor.a *= uOpacity;
  `,
};

const NEB_COLORS = {
  NEB01: [0.10, 0.34, 1.00], NEB02: [0.62, 0.14, 1.00],
  NEB03: [1.00, 0.16, 0.18], NEB04: [1.00, 0.62, 0.16],
  NEB05: [0.12, 0.14, 0.26], NEB06: [0.14, 0.44, 1.00],
  NEB07: [1.00, 0.72, 0.26],
  V7_Blue_Galactic_Rift: [0.14, 0.38, 1.00],
  V7_Violet_Far_Rift: [0.58, 0.20, 0.95],
};

function specFor(name, rec) {
  const n = name || '';
  const rgb = (a, mul = 1, add = 0) => a.map((x) => Math.min(1, x * mul + add));
  const base = rgb(rec.base || [0.4, 0.4, 0.4]);

  // 1) 引擎/飞船的实体工业材质（导出器误判为 volume，必须恢复不透明）
  //    发光件（指示灯 / 离子灯 / 窗灯）不进这里，留给第 10 组
  if ((/^M\d\d_/.test(n) || /^V5_/.test(n) ||
       /^V10_(Underground|Habitation|Lunar_Fracture|Rescue)/.test(n)) &&
      rec.kind !== 'glass' && rec.kind !== 'emissive' &&
      (rec.emission_strength || 0) < 0.8) {
    return {
      mode: 'ramp', solid: true, color: rgb(rec.base || [0.15, 0.18, 0.22], 2.6, 0.035),
      // 网页无环境贴图，metallic 高会把机械压成纯黑，这里压低并靠补光出层次
      metal: Math.min(0.16, rec.metallic ?? 0.12), rough: rec.roughness ?? 0.62,
      em: [0, 0, 0], emi: 0, nscale: 0.055, lo: 0.85, hi: 1.85,
    };
  }
  // 2) 冰封地表
  if (/^Earth_Frozen_Crust/.test(n)) {
    return { mode: 'crust', solid: true, color: [0.80, 0.89, 1.0],
      metal: 0.02, rough: 0.88, em: [0, 0, 0], emi: 0, nscale: 0.045 };
  }
  // 3) 云层
  if (/^Earth_(High_Altitude|Independent)/.test(n)) {
    return { mode: 'cloud', transparent: true, additive: false, color: [0.60, 0.76, 0.96],
      em: [0.10, 0.17, 0.30], emi: 0.22, opacity: 0.20, nscale: 0.075 };
  }
  // 4) 地球 / 行星大气壳（Fresnel）
  if (/^Earth_BlueWhite_Limb_Atmosphere|^V9_Outer_Atmosphere/.test(n)) {
    return { mode: 'fresnel', transparent: true, additive: true, color: [0.10, 0.34, 0.95],
      em: [0.10, 0.34, 0.95], emi: 0.90, opacity: 0.58, pow: 2.6, inner: 0.015 };
  }
  if (/^P10_Thick_Atmosphere/.test(n)) {
    return { mode: 'fresnel', transparent: true, additive: true, color: [0.72, 0.48, 0.18],
      em: [0.72, 0.48, 0.18], emi: 0.75, opacity: 0.50, pow: 2.1, inner: 0.02 };
  }
  if (/^Sol_(Corona|Faint)/.test(n)) {
    const faint = /Faint/.test(n);
    return { mode: 'fresnel', transparent: true, additive: true, color: [1.0, 0.44, 0.12],
      em: [1.0, 0.44, 0.12], emi: faint ? 0.45 : 0.85,
      opacity: faint ? 0.26 : 0.55, pow: 2.4, inner: 0.02 };
  }
  // 5) 离子尾焰 / 喷流
  if (/^Ion_Plume|^V7_Equatorial_Ion_Plume|^V8_Cluster/.test(n)) {
    const core = /Core/.test(n);
    return { mode: 'plume', transparent: true, additive: true,
      color: core ? [0.35, 0.72, 1.0] : [0.10, 0.42, 1.0],
      em: core ? [0.35, 0.72, 1.0] : [0.10, 0.42, 1.0],
      emi: core ? 3.0 : 2.6, opacity: core ? 0.85 : 0.72,
      pow: 1.5, inner: 0.1, nscale: 6.0 };
  }
  // 6) 星云体积盘
  if (/^NEB\d+|^V7_.*Rift_Volume/.test(n)) {
    const key = /^NEB/.test(n) ? n.slice(0, 5) :
      (/Blue/.test(n) ? 'V7_Blue_Galactic_Rift' : 'V7_Violet_Far_Rift');
    const c = NEB_COLORS[key] || [0.35, 0.45, 0.8];
    return { mode: 'disk', transparent: true, additive: /NEB05/.test(n) ? false : true,
      color: c, em: c, emi: 1.55, opacity: 0.50,
      pow: 2.2, inner: 0.03, nscale: 8.0 };
  }
  // 7) 星系贴图盘
  if (/^GAL\d+/.test(n)) {
    return { mode: 'galaxy', transparent: true, additive: true, keepMap: true,
      color: [0.035, 0.035, 0.035], em: [1, 1, 1], emi: 1.25,
      opacity: 0.95, pow: 1.6, inner: 0.12, nscale: 3.0 };
  }
  // 8) 行星环带（UV 恒为常数，不能用径向渐隐）
  if (/^Ringed_Planet/.test(n)) {
    return { mode: 'ring', transparent: true, additive: false, color: [0.70, 0.67, 0.57],
      em: [0.05, 0.05, 0.05], emi: 0.1, opacity: 0.42, nscale: 0.30 };
  }
  // 9) 驾驶舱玻璃
  if (rec.kind === 'glass') {
    return { mode: null, transparent: true, additive: false, color: rgb(rec.base, 1.2),
      em: [0, 0, 0], emi: 0, opacity: 0.34, rough: 0.12, metal: 0.18 };
  }
  // 10) 自发光：恒星、指示灯、熔岩、太阳、夜面灯阵
  const em = rec.emission?.some((x) => x > 0.02) ? rec.emission : (rec.base || [1, 1, 1]);
  if (rec.kind === 'emissive' || rec.kind === 'textured_planet' || rec.kind === 'additive_disk' ||
      (rec.emission_strength || 0) > 0.25) {
    return { mode: null, solid: true, keepMap: !!rec.image,
      color: rec.kind === 'textured_planet' ? [1, 1, 1] : rgb(rec.base, 0.55),
      em, emi: Math.max(0.45, Math.min(2.4, rec.emission_strength || 1.1)),
      metal: 0.05, rough: 0.72 };
  }
  // 11) 其余 PBR
  return { mode: 'ramp', solid: true, color: base, metal: rec.metallic ?? 0.22,
    rough: rec.roughness ?? 0.65, em: [0, 0, 0], emi: 0,
    nscale: 0.055, lo: 0.82, hi: 1.55 };
}

const gl = (v) => Number(v || 0).toFixed(4);

function injectFX(mat, s) {
  if (mat.userData.__fx || !s.mode) return;
  mat.userData.__fx = true;
  // 加色发光体：Principled 的白色镜面高光会把蓝色尾焰洗成灰白，
  // 这里直接输出纯色，绕开光照/镜面，只保留 shader 算出的 alpha 羽化。
  const useTint = !!s.additive && s.mode !== 'galaxy';
  const tint = useTint ? (s.em || s.color || [1, 1, 1]) : null;
  const glow = Math.max(0.2, (s.emi || 1) * 0.62);
  const consts = `
const float uOpacity = ${gl(s.opacity ?? 1)};
const float uPow     = ${gl(s.pow ?? 2)};
const float uInner   = ${gl(s.inner ?? 0.1)};
const float uNScale  = ${gl(s.nscale ?? 0.05)};
const float uLo      = ${gl(s.lo ?? 0.8)};
const float uHi      = ${gl(s.hi ?? 1.4)};
${useTint ? `const vec3 uTint = vec3(${tint.map(gl).join(', ')});
const float uGlow = ${gl(glow)};` : ''}
`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>',
        '#include <common>\nvarying vec2 vPUv;\nvarying vec3 vPView;\nvarying vec3 vPNormal;\nvarying vec3 vPWPos;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPUv = uv;
        vPView = (modelViewMatrix * vec4(transformed, 1.0)).xyz;
        vPNormal = normalize(normalMatrix * normal);
        vPWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vPUv;
        varying vec3 vPView;
        varying vec3 vPNormal;
        varying vec3 vPWPos;
        ${consts}
        ${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${FX_CODE[s.mode] || ''}`);
    if (useTint) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        'gl_FragColor = vec4( uTint * uGlow, diffuseColor.a );');
    }
  };
  mat.customProgramCacheKey = () =>
    'v10fx_' + s.mode + '_' +
    [s.opacity, s.pow, s.inner, s.nscale, s.lo, s.hi].map((x) => gl(x)).join('_') +
    (useTint ? '_t' + tint.map(gl).join('') + gl(glow) : '');
}

function fixMaterials(root, meta) {
  const byName = new Map(meta.materials.map((m) => [m.name, m]));
  const seen = new Set();
  let fixed = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const arr = Array.isArray(o.material) ? o.material : [o.material];
    for (const mat of arr) {
      if (seen.has(mat.uuid)) continue;
      seen.add(mat.uuid);
      const rec = byName.get(mat.name) ||
        byName.get(mat.name.replace(/_1$|_2$|\.\d{3}$/, '')) ||
        meta.materials.find((m) => mat.name.startsWith(m.name));
      if (!rec) continue;
      fixed++;
      const s = specFor(mat.name, rec);

      mat.transparent = !!s.transparent;
      mat.opacity = s.opacity && s.mode === null ? s.opacity : 1.0;
      mat.depthWrite = !s.transparent;
      mat.blending = s.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
      mat.side = THREE.DoubleSide;
      // 加色发光体跳过 tone mapping，避免高亮蓝被 AgX 压成灰白
      if (s.additive) mat.toneMapped = false;
      if (mat.alphaHash !== undefined) mat.alphaHash = false;   // 防雪花噪点
      const col = s.color || [0.5, 0.5, 0.5];
      // 加色材质只让 emissive 决定颜色，压掉漫反射里的暖光，避免白色灰锥
      mat.color.setRGB(...(s.additive ? col.map((x) => x * 0.32) : col));
      mat.emissive.setRGB(...(s.em || [0, 0, 0]));
      mat.emissiveIntensity = s.emi || 0;
      mat.metalness = s.metal ?? 0.05;
      mat.roughness = s.rough ?? 0.75;
      mat.vertexColors = false;
      if (!s.keepMap && mat.map && rec.kind !== 'textured_planet') mat.map = null;
      if (s.keepMap && mat.map) {
        mat.map.colorSpace = THREE.SRGBColorSpace;
        if (s.additive) mat.emissiveMap = mat.map;
      }
      if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      injectFX(mat, s);
      mat.needsUpdate = true;
    }
  });
  return fixed;
}
function max3(c) { return Math.max(c.r || 0, c.g || 0, c.b || 0); }

/* ---------------------------------------------------------------- 灯光 */
function buildLights(meta) {
  const lights = meta.lights || [];
  // V10 原布光：暖色太阳只做轮廓，近侧靠一组冷蓝 AREA 灯补光。
  // 网页里若按物理衰减的点光复原，在几十 BU 的场景里几乎为零，
  // 会只剩暖太阳 → 地球发黄、海洋发黑、机械成黑洞。
  scene.add(new THREE.AmbientLight(0x35507a, 0.40));
  scene.add(new THREE.HemisphereLight(0x5f86c4, 0x0b1120, 0.36));

  const sun = lights.find((l) => l.type === 'SUN');
  if (sun) {
    const d = new THREE.Vector3(...(sun.dir || [0, 0, -1])).normalize();
    const dl = new THREE.DirectionalLight(
      new THREE.Color(...(sun.color || [1, 1, 1])), 1.0 * CFG.lightmul);
    dl.position.copy(d.clone().multiplyScalar(-1200));
    dl.target.position.set(0, 0, 0);
    scene.add(dl, dl.target);
  }

  // 关键补光：按原始方向用平行光复现，避免距离衰减失效
  const fills = lights.filter((l) => l.type === 'AREA' &&
    /Fill|Reflection|Softbox|Key/i.test(l.name || '')).slice(0, 4);
  for (const f of fills) {
    const d = new THREE.Vector3(...(f.dir || [0, 0, -1])).normalize();
    const fl = new THREE.DirectionalLight(
      new THREE.Color(...(f.color || [0.4, 0.6, 1.0])), 0.30 * CFG.lightmul);
    fl.position.copy(d.clone().multiplyScalar(-900));
    fl.target.position.set(0, 0, 0);
    scene.add(fl, fl.target);
  }

  // 局部氛围灯：常量小强度，不再用物理衰减
  const areas = lights.filter((l) => l.type === 'AREA' || l.type === 'POINT')
    .sort((a, b) => b.energy - a.energy).slice(0, 8);
  for (const a of areas) {
    const pl = new THREE.PointLight(
      new THREE.Color(...(a.color || [1, 1, 1])), 0.22 * CFG.lightmul, 0, 0);
    pl.position.set(...(a.pos || [0, 0, 0]));
    scene.add(pl);
  }
  return { sun: !!sun, locals: fills.length + areas.length };
}

/* ---------------------------------------------------------------- 机位 */
let CAM_ACTIVE = 0;
let camAnim = null;
let META = null;

function fovFor(c) {
  const f = THREE.MathUtils.degToRad(c.fov_deg) * CFG.fovscale;
  // sensor_fit=VERTICAL 时 camera.angle 已是垂直 FOV；AUTO/HORIZONTAL 时是水平 FOV，
  // 按当前网页宽高比换算成垂直 FOV，保持横向构图与 21:9 源画面一致。
  if (c.sensor_fit === 'VERTICAL') return THREE.MathUtils.radToDeg(f);
  const asp = innerWidth / innerHeight;
  const v = 2 * Math.atan(Math.tan(f / 2) / asp);
  return THREE.MathUtils.radToDeg(v);
}

function setCamera(i, immediate = false) {
  if (!META || !META.cameras.length) return;
  i = Math.max(0, Math.min(META.cameras.length - 1, i));
  const c = META.cameras[i];
  const p = new THREE.Vector3(...c.pos);
  const f = new THREE.Vector3(...c.target).sub(p).normalize();
  const dist = Math.min(90, Math.max(12, p.length() * 0.35));
  const t = p.clone().add(f.multiplyScalar(dist));
  camera.fov = fovFor(c);
  camera.near = Math.max(0.05, c.clip_near || 0.1);
  camera.far = Math.max(20000, (c.clip_far || 10000) * 4);
  camera.updateProjectionMatrix();
  controls.minDistance = Math.max(0.3, p.length() * 0.015);
  controls.maxDistance = Math.max(8000, p.length() * 12);
  CAM_ACTIVE = i;
  if (immediate || CFG.lite) {
    camera.position.copy(p);
    controls.target.copy(t);
    camera.up.set(...(c.up || [0, 1, 0]));
    controls.update();
    camAnim = null;
  } else {
    camAnim = {
      p0: camera.position.clone(), p1: p,
      t0: controls.target.clone(), t1: t,
      u0: camera.up.clone(), u1: new THREE.Vector3(...(c.up || [0, 1, 0])),
      start: performance.now(), dur: 850,
    };
  }
  document.querySelectorAll('.cam').forEach((b, k) =>
    b.classList.toggle('on', k === i));
  $('hint').textContent = (CAM_CN[c.name] || c.name) +
    ' · 拖拽环绕 / 滚轮缩放 / 数字键切机位 / R 复位';
}

/* ------------------------------------------------------------ 图层分组 */
const LAYERS = new Map();
function buildLayerIndex(root, meta) {
  const names = new Set(meta.layers || []);
  root.traverse((o) => {
    if (!o.isMesh) return;
    let layer = o.userData?.web_layer;
    if (!layer && o.name.startsWith('WEB__')) layer = o.name.split('__')[1];
    if (!layer) layer = 'MISC';
    names.add(layer);
    if (!LAYERS.has(layer)) LAYERS.set(layer, []);
    LAYERS.get(layer).push(o);
  });
  return [...names].sort();
}

/* ------------------------------------------------------------------ UI */
function buildUI(meta) {
  const camBox = $('cams');
  meta.cameras.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'cam' + (i === CAM_ACTIVE ? ' on' : '');
    b.innerHTML = `<i>${String(i + 1).padStart(2, '0')}</i><em>${CAM_CN[c.name] || c.name.replace(/^Camera_\d+_/, '')}</em>`;
    b.onclick = () => setCamera(i);
    camBox.appendChild(b);
  });

  const layBox = $('layers');
  const layerNames = buildLayerIndex(ROOT, meta);
  for (const name of layerNames) {
    const n = (LAYERS.get(name) || []).length;
    const lab = document.createElement('label');
    lab.className = 'layer';
    lab.innerHTML = `<input type="checkbox" checked><span title="${name}">${LAYER_CN[name] || name}</span><b>${n}</b>`;
    lab.querySelector('input').onchange = (e) =>
      (LAYERS.get(name) || []).forEach((o) => { o.visible = e.target.checked; });
    layBox.appendChild(lab);
  }
  document.querySelectorAll('[data-layer-all]').forEach((b) => {
    b.onclick = () => {
      const on = b.dataset.layerAll === '1';
      layBox.querySelectorAll('input').forEach((i) => {
        i.checked = on;
        i.dispatchEvent(new Event('change'));
      });
    };
  });

  const togBox = $('toggles');
  if (post) post.strength = Number($('bloomStrength').value);
  const toggles = [
    ['辉光 / Bloom', CFG.bloom, (v) => {
      if (v && !post) {
        post = new PostFX(renderer, scene, camera);
        post.setSize(innerWidth * CFG.dpr, innerHeight * CFG.dpr);
        post.strength = Number($('bloomStrength').value);
      }
      renderer.toneMapping = THREE.AgXToneMapping;
    }],
    ['21:9 遮幅', CFG.letterbox, (v) => {
      $('letterbox').classList.toggle('off', !v);
      updateLetterbox();
    }],
    ['自动环绕', CFG.autorot, (v) => { controls.autoRotate = v; }],
    ['图层面板', true, (v) => { $('panel').classList.toggle('folded', !v); }],
  ];
  for (const [label, init, fn] of toggles) {
    const row = document.createElement('div');
    row.className = 'tog' + (init ? ' on' : '');
    row.innerHTML = `<span>${label}</span><i class="sw"></i>`;
    row.onclick = () => {
      const on = !row.classList.contains('on');
      row.classList.toggle('on', on);
      fn(on);
    };
    togBox.appendChild(row);
    fn(init);
  }
  $('exposure').oninput = (e) => {
    const v = Number(e.target.value);
    $('expVal').textContent = v.toFixed(2);
    if (post) post.exposure = v; else renderer.toneMappingExposure = Math.pow(2, v);
  };
  $('bloomStrength').oninput = (e) => {
    const v = Number(e.target.value);
    $('bloomVal').textContent = v.toFixed(2);
    if (post) post.strength = v;
  };
  $('collapse').onclick = () => $('panel').classList.toggle('folded');
  updateLetterbox();
}

function updateLetterbox() {
  const h = innerHeight, w = innerWidth;
  const lb = Math.max(0, (h - w / 2.37037) / 2);
  document.documentElement.style.setProperty('--lb', lb + 'px');
}

/* --------------------------------------------------------------- 主流程 */
let ROOT = null;
let STATS = { verts: 0, meshes: 0, layers: 0, fixed: 0, lights: 0 };
let frames = 0, fps = 0, lastFps = performance.now();

function onResize() {
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  if (post) post.setSize(w * CFG.dpr, h * CFG.dpr);
  updateLetterbox();
}
addEventListener('resize', onResize);

addEventListener('keydown', (e) => {
  if (e.key >= '1' && e.key <= '9') setCamera(Number(e.key) - 1);
  else if (e.key === 'r' || e.key === 'R') setCamera(CAM_ACTIVE, true);
  else if (e.key === 'f' || e.key === 'F') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  }
});

function loop() {
  requestAnimationFrame(loop);
  if (camAnim) {
    const k = Math.min(1, (performance.now() - camAnim.start) / camAnim.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
    controls.target.lerpVectors(camAnim.t0, camAnim.t1, e);
    camera.up.lerpVectors(camAnim.u0, camAnim.u1, e).normalize();
    if (k >= 1) camAnim = null;
  }
  controls.update();
  if (CFG.bloom && post) post.render();
  else renderer.render(scene, camera);

  frames++;
  const now = performance.now();
  if (now - lastFps > 900) {
    fps = Math.round(frames * 1000 / (now - lastFps));
    frames = 0; lastFps = now;
    $('perf').textContent =
      `${STATS.meshes} 批 · ${(STATS.verts / 1e6).toFixed(2)}M 顶点 · ` +
      `${renderer.info.render.calls} calls · ${fps} fps`;
  }
}

/* CDP / 自动化接口 */
window.__APP__ = {
  get ready() { return !!ROOT; },
  stats: () => ({
    ready: !!ROOT, camera: CAM_ACTIVE,
    cameraName: META?.cameras[CAM_ACTIVE]?.name,
    ...STATS, fps, calls: renderer.info.render.calls,
    bloom: CFG.bloom, dpr: CFG.dpr,
  }),
  setCamera: (i) => setCamera(i, true),
  setLayer: (name, on) => (LAYERS.get(name) || []).forEach((o) => { o.visible = !!on; }),
  layerNames: () => [...LAYERS.keys()],
  setBloom: (on) => {
    CFG.bloom = !!on;
    renderer.toneMapping = THREE.AgXToneMapping;
    if (on && !post) {
      post = new PostFX(renderer, scene, camera);
      post.setSize(innerWidth * CFG.dpr, innerHeight * CFG.dpr);
    }
  },
  setExposure: (v) => { if (post) post.exposure = v; else renderer.toneMappingExposure = Math.pow(2, v); },
  setAutoRotate: (v) => { controls.autoRotate = !!v; },
  renderOnce: () => { controls.update(); if (CFG.bloom && post) post.render(); else renderer.render(scene, camera); },
  cameraInfo: () => ({
    pos: camera.position.toArray(), target: controls.target.toArray(),
    fov: camera.fov, near: camera.near, far: camera.far,
  }),
  meta: () => META,
  /* 诊断用：把场景对象与几何 UV 范围暴露给 CDP，方便定位材质问题 */
  scene: () => scene,
  probe: () => {
    const out = [];
    if (!ROOT) return out;
    ROOT.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry, uv = g.attributes.uv;
      let umin = [9, 9], umax = [-9, -9];
      if (uv) {
        const a = uv.array, step = uv.itemSize;
        for (let i = 0; i < a.length; i += step * Math.max(1, Math.floor(a.length / step / 400))) {
          umin[0] = Math.min(umin[0], a[i]); umin[1] = Math.min(umin[1], a[i + 1]);
          umax[0] = Math.max(umax[0], a[i]); umax[1] = Math.max(umax[1], a[i + 1]);
        }
      }
      g.computeBoundingBox();
      const b = g.boundingBox, s = new THREE.Vector3();
      b.getSize(s);
      out.push({
        name: o.name, layer: o.userData?.web_layer,
        mat: Array.isArray(o.material) ? o.material.map((m) => m.name) : o.material.name,
        verts: g.attributes.position?.count || 0,
        uv: uv ? [umin.map((x) => +x.toFixed(2)), umax.map((x) => +x.toFixed(2))] : null,
        size: [s.x, s.y, s.z].map((x) => +x.toFixed(1)),
      });
    });
    return out;
  },
};

async function main() {
  try {
    setLoad(4, '读取场景元数据…');
    const metaRes = await fetch('./assets/meta.json' + '?cb=' + Date.now());
    if (!metaRes.ok) throw new Error('meta.json HTTP ' + metaRes.status);
    META = await metaRes.json();
    setLoad(10, `源工程 ${META.source} · ${META.geometry.source_mesh_instances} 个网格实例`,
      `合并后 ${META.geometry.merged_meshes} 个网格 / ${(META.geometry.merged_vertices / 1e6).toFixed(2)}M 顶点`);

    const draco = new DRACOLoader();
    // 不强制 js：wasm 解码器对 500 万+ 顶点快一个数量级
    draco.setDecoderPath('./vendor/draco/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);

    setLoad(16, '解压几何（Draco）…');
    const gltf = await new Promise((res, rej) => loader.load(
      './assets/model.glb?cb=' + Date.now(), res,
      (ev) => {
        if (ev.total) setLoad(16 + 74 * ev.loaded / ev.total,
          `载入模型 ${(ev.loaded / 1048576).toFixed(1)} / ${(ev.total / 1048576).toFixed(1)} MB`);
        else setLoad(30, `载入模型 ${(ev.loaded / 1048576).toFixed(1)} MB`);
      }, rej));

    ROOT = gltf.scene;
    scene.add(ROOT);
    setLoad(92, '重建材质与灯光…');
    await new Promise((r) => setTimeout(r, 30));

    let verts = 0, meshes = 0;
    ROOT.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      verts += o.geometry.attributes.position?.count || 0;
      o.frustumCulled = true;
      o.castShadow = false;
      o.receiveShadow = false;
    });
    STATS.verts = verts;
    STATS.meshes = meshes;
    STATS.fixed = fixMaterials(ROOT, META);
    const li = buildLights(META);
    STATS.lights = li.locals + (li.sun ? 1 : 0);

    buildUI(META);
    STATS.layers = LAYERS.size;
    setCamera(Math.max(0, Math.min(META.cameras.length - 1, CFG.cam)), true);

    $('status').textContent =
      `${META.source} · ${(verts / 1e6).toFixed(2)}M 顶点 · ${meshes} 网格 · ${META.cameras.length} 机位`;
    setLoad(100, '就绪');
    setTimeout(() => loading.classList.add('done'), 260);
    loop();
    console.log('APP_READY', JSON.stringify(STATS));
  } catch (err) {
    console.error('APP_FAIL', err);
    loading.classList.add('fail');
    $('lsub').textContent = String(err && err.message || err);
    $('lnote').textContent = '请确认通过本地 HTTP 服务打开（不要直接双击 html），且 assets/model.glb 与 meta.json 存在。';
    $('status').textContent = '载入失败';
    $('status').classList.add('err');
    window.__APP__.error = String(err && err.stack || err);
  }
}
main();
