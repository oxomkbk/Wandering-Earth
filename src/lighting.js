/* 统一灯光系统：所有受光材质共用一组 uniform 与同一段 GLSL。
     主光    暖色太阳（真实方位）+ 解析的行星本影
     辅光    冷调银蓝 key（来自镜头侧），带一张静态阴影贴图
     反射光  地球冰面的漫反射回照（按高度与受光面衰减）
     引擎光  行星发动机 / 转向发动机喷口的蓝白点光阵列
     环境    天空盒 PMREM（见 space.js）
   场景里不放任何 THREE.Light，避免 three 为每盏灯展开一遍 BRDF。 */
import * as THREE from 'three';
import { HASH_GLSL } from './noise.js';

export const ENG_GRID = 64;         // 发动机光场体素分辨率
export const ENG_EXTENT = 48;       // 光场覆盖 ±48 BU
export const SHADOW_RES = 4096;
export const PLANET_R = 27.0;

export const LIGHT = {
  uTime: { value: 0 },
  uSunPos: { value: new THREE.Vector3(-54.8, -1.6, -234.3) },
  uSunDir: { value: new THREE.Vector3(-0.228, -0.007, -0.974).normalize() },
  uSunColor: { value: new THREE.Color(1.0, 0.80, 0.58).multiplyScalar(7.0) },
  uKeyDir: { value: new THREE.Vector3(0.61, 0.50, 0.61).normalize() },
  uKeyColor: { value: new THREE.Color(0.50, 0.66, 1.0).multiplyScalar(1.15) },
  uShineColor: { value: new THREE.Color(0.30, 0.52, 0.95).multiplyScalar(0.9) },
  uEngGrid: { value: null },
  uEngColor: { value: new THREE.Color(0.32, 0.62, 1.0).multiplyScalar(5.0) },
  uShadowMap: { value: null },
  uShadowMat: { value: new THREE.Matrix4() },
  uShadowOn: { value: 0 },
  uShadowMap2: { value: null },
  uShadowMat2: { value: new THREE.Matrix4() },
  uShadowOn2: { value: 0 },
  uNoise3: { value: null },
  uFleetDir: { value: new THREE.Vector3(0.7, 0.3, -0.6).normalize() },
  uPlanetR: { value: PLANET_R - 0.15 },
  uPlanetOn: { value: 1 },
};

export const LIGHT_PARS = /* glsl */`
precision highp sampler3D;
uniform float uTime;
uniform vec3 uSunPos, uSunDir, uSunColor, uKeyDir, uKeyColor, uShineColor, uEngColor;
uniform sampler3D uEngGrid;
uniform sampler2D uShadowMap, uShadowMap2;
uniform mat4 uShadowMat, uShadowMat2;
uniform float uShadowOn, uShadowOn2, uPlanetR, uPlanetOn;
uniform sampler3D uNoise3;
${HASH_GLSL}

// 行星本影：点 p 朝光源方向的射线是否被地球挡住（带半影）
float planetShadow(vec3 p, vec3 L){
  float b = dot(p, L);
  if (b > 0.0 || uPlanetOn < 0.5) return 1.0;
  float d = sqrt(max(dot(p, p) - b * b, 0.0));
  float pen = 0.22 - b * 0.015;
  return smoothstep(uPlanetR - pen, uPlanetR + pen, d);
}

// key 光阴影：静态深度图 + 逐像素旋转的 5 点采样
float shadowTap(sampler2D map, mat4 M, vec3 p, vec3 n){
  vec3 s = (M * vec4(p + n * 0.045, 1.0)).xyz;
  if (s.x < 0.003 || s.y < 0.003 || s.x > 0.997 || s.y > 0.997 || s.z > 1.0) return 1.0;
  float a = hash21(gl_FragCoord.xy) * 6.2831853;
  vec2 r = vec2(cos(a), sin(a)) * (1.6 / ${SHADOW_RES}.0);
  mat2 R = mat2(r.x, r.y, -r.y, r.x);
  float z = s.z - 0.0007, sum = 0.0;
  sum += step(z, texture2D(map, s.xy).r);
  sum += step(z, texture2D(map, s.xy + R * vec2( 1.0,  0.0)).r);
  sum += step(z, texture2D(map, s.xy + R * vec2(-1.0,  0.0)).r);
  sum += step(z, texture2D(map, s.xy + R * vec2( 0.0,  1.0)).r);
  sum += step(z, texture2D(map, s.xy + R * vec2( 0.0, -1.0)).r);
  return sum / 5.0;
}
float keyShadow(vec3 p, vec3 n){ return uShadowOn < 0.5 ? 1.0 : shadowTap(uShadowMap, uShadowMat, p, n); }
float sunShadow(vec3 p, vec3 n){ return uShadowOn2 < 0.5 ? 1.0 : shadowTap(uShadowMap2, uShadowMat2, p, n); }

// 发动机光场：42 盏喷口灯预先累加进一张 3D 纹理（xyz = 加权主方向，w = 总强度），
// 每个像素只需一次三线性采样，而不是逐灯循环
vec4 engineField(vec3 p){
  vec3 u = p / ${(2*48)}.0 + 0.5;
  if (u.x < 0.0 || u.y < 0.0 || u.z < 0.0 || u.x > 1.0 || u.y > 1.0 || u.z > 1.0) return vec4(0.0);
  return texture(uEngGrid, u);
}
void engineLight(vec3 p, vec3 n, out float diff, out vec3 Ldom){
  vec4 g = engineField(p);
  Ldom = g.xyz;
  diff = max(g.w * 0.2 + dot(n, g.xyz) * 0.8, 0.0);
}

// 冰面回照：越贴近地球、脚下越亮，回照越强
vec3 earthShine(vec3 p, vec3 n){
  float r = length(p);
  vec3 up = p / r;
  float solid = clamp(uPlanetR * uPlanetR / (r * r), 0.0, 1.0);
  float lit = clamp(dot(up, uSunDir) * 0.75 + 0.45, 0.07, 1.0) + 0.22 * clamp(dot(up, uKeyDir), 0.0, 1.0);
  return uShineColor * uPlanetOn * lit * solid * solid * max(dot(n, -up) * 0.65 + 0.35, 0.0);
}
`;

/* 注入到 MeshStandardMaterial：在 three 的灯光循环之后追加我们自己的灯 */
export const LIGHT_STD_INJECT = /* glsl */`
{
  vec3 nW = inverseTransformDirection(geometryNormal, viewMatrix);
  IncidentLight sl; sl.visible = true;
  sl.direction = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  sl.color = uSunColor * planetShadow(vWPos, uSunDir) * sunShadow(vWPos, nW);
  RE_Direct(sl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  sl.direction = normalize((viewMatrix * vec4(uKeyDir, 0.0)).xyz);
  sl.color = uKeyColor * keyShadow(vWPos, nW);
  RE_Direct(sl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float ed; vec3 el;
  engineLight(vWPos, nW, ed, el);
  float ew = length(el);
  if (ew > 1e-4) {
    sl.direction = normalize((viewMatrix * vec4(el, 0.0)).xyz);
    sl.color = uEngColor * ew * 0.7;
    RE_Direct(sl, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  }
  irradiance += uEngColor * ed * 1.1 + earthShine(vWPos, nW);
}
`;

/* 舰队编队漂移：极低频的位移场。波长远大于单艘船，所以每艘船近似刚体平移，
   而相距上百单位的船相位各不相同 —— 整支舰队像在编队里各自修正航向、缓慢起伏。 */
export const FLEET_GLSL = /* glsl */`
vec3 fleetSway(vec3 p, float t, vec3 dir){
  float a = dot(p, vec3(0.0021, 0.0013, -0.0017));
  vec3 side = normalize(cross(dir, vec3(0.0, 1.0, 0.0)));
  return dir * (sin(t * 0.090 + a * 6.0) * 2.4) + vec3(0.0, 1.0, 0.0) * (sin(t * 0.130 + a * 9.0 + 1.3) * 0.9)
       + side * (sin(t * 0.071 + a * 7.0 + 2.0) * 1.0);
}
`;

/** 给任意 MeshStandardMaterial 接入场景灯光（需自行保证有 vWPos varying） */
export function patchStandard(shader) {
  Object.assign(shader.uniforms, LIGHT);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wp4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4;
      #endif
      vWPos = (modelMatrix * wp4).xyz;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\n' + LIGHT_PARS)
    .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n' + LIGHT_STD_INJECT);
}

/** 把喷口灯列表烘成 3D 光场纹理（图层开关变化时重烘，约 20ms） */
export function setEngineLights(list) {
  const N = ENG_GRID, E = ENG_EXTENT;
  const f = new Float32Array(N * N * N * 4);
  const cell = 2 * E / N;
  for (const e of list) {
    const R = e.range, R2 = R * R;
    const lo = (v) => Math.max(1, Math.floor((v - R + E) / cell)), hi = (v) => Math.min(N - 2, Math.ceil((v + R + E) / cell));
    for (let z = lo(e.pos.z); z <= hi(e.pos.z); z++) for (let y = lo(e.pos.y); y <= hi(e.pos.y); y++) for (let x = lo(e.pos.x); x <= hi(e.pos.x); x++) {
      const dx = e.pos.x - ((x + 0.5) * cell - E), dy = e.pos.y - ((y + 0.5) * cell - E), dz = e.pos.z - ((z + 0.5) * cell - E);
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > R2) continue;
      let w = 1 - r2 / R2;
      w = w * w / (1 + r2 * 0.22);
      const il = w / Math.sqrt(r2 + 1e-3), i = ((z * N + y) * N + x) * 4;
      f[i] += dx * il; f[i + 1] += dy * il; f[i + 2] += dz * il; f[i + 3] += w;
    }
  }
  const h = new Uint16Array(f.length);
  for (let i = 0; i < f.length; i++) h[i] = THREE.DataUtils.toHalfFloat(f[i]);
  let tex = LIGHT.uEngGrid.value;
  if (!tex) {
    tex = new THREE.Data3DTexture(h, N, N, N);
    tex.format = THREE.RGBAFormat; tex.type = THREE.HalfFloatType;
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
    LIGHT.uEngGrid.value = tex;
  } else tex.image.data = h;
  tex.needsUpdate = true;
}
