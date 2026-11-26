/* 冰封地球：沿用原 Blender 的 6 个球壳网格（地壳 / 夜灯 / 两层云 / 两层大气），
   全部换成专用着色器。法线由位置解析求出（球体），细节来自体噪声。 */
import * as THREE from 'three';
import { LIGHT, LIGHT_PARS, PLANET_R } from './lighting.js';

const VS = /* glsl */`
varying vec3 vPos; varying vec2 vUv;
void main(){
  vPos = (modelMatrix * vec4(position, 1.0)).xyz; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const COMMON = /* glsl */`
varying vec3 vPos; varying vec2 vUv;
${LIGHT_PARS}
// 晨昏线附近阳光穿过更厚的大气 → 偏红
vec3 sunTint(float mu){ return mix(vec3(1.0, 0.50, 0.26), vec3(1.0), smoothstep(-0.05, 0.30, mu)); }
vec3 rotY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
// 云量：云层与地表云影共用同一个函数，影子和云严格对应
float cloudCover(vec3 N0, float scale, float speed, float cover, float seed){
  vec3 q = rotY(N0, uTime * speed + seed) * scale;
  vec3 w = texture(uNoise3, q * 0.45 + vec3(0.0, uTime * 0.0015, 0.0)).rgb - 0.5;
  float d = texture(uNoise3, q + w * 0.55).r * 0.58 + texture(uNoise3, q * 3.1 - w * 0.9).g * 0.30 + texture(uNoise3, q * 9.7 + w).b * 0.12;
  return smoothstep(cover, cover + 0.22, d + abs(N0.y) * 0.10);
}
`;

/* ------------------------------------------------------------------ 地壳 */
const FS_CRUST = /* glsl */`
uniform sampler2D tDay;
${COMMON}
void main(){
  vec3 N0 = normalize(vPos);
  vec3 V = normalize(cameraPosition - vPos);
  float camDist = length(cameraPosition - vPos);
  vec3 day = texture2D(tDay, vUv).rgb;
  float lum = dot(day, vec3(0.30, 0.59, 0.11));
  float ocean = smoothstep(0.01, 0.10, day.b - day.r * 1.05);

  vec3 p = N0 * ${PLANET_R.toFixed(1)};
  vec4 na = texture(uNoise3, p * 0.031);
  vec4 nb = texture(uNoise3, p * 0.17 + 0.13);
  vec4 nc = texture(uNoise3, p * 0.93 + 0.41);
  vec4 nd = texture(uNoise3, p * 5.1 + 0.77);
  float nearK = 1.0 - smoothstep(25.0, 110.0, camDist);

  // 冰裂网：只在「裂隙带」里出现的两级脊状噪声，其余是完整冰盖
  float r1 = 1.0 - abs(2.0 * nb.g - 1.0);
  float r2 = 1.0 - abs(2.0 * nc.r - 1.0);
  float zone = smoothstep(0.42, 0.70, na.a * 0.6 + nb.a * 0.4);
  float crack = (smoothstep(0.94, 0.992, r1) * 0.8 + smoothstep(0.955, 0.995, r2) * 0.45 * nearK) * zone;
  // 压力脊 / 风蚀雪垄高度
  float h = na.r * 0.9 + nb.r * 0.42 + nc.g * 0.085 * nearK + nd.b * 0.022 * nearK - crack * 0.12;
  // 发动机基座周围：冰雪被烤化又重新冻结成深色的玻璃质冰
  vec4 ef = engineField(vPos + N0 * 0.6);
  float melt = smoothstep(0.10, 0.55, ef.w);

  // 海冰：蓝灰冰盖 + 深蓝裂隙；陆地：压实雪原 + 裸露岩脊
  vec3 seaIce = mix(vec3(0.20, 0.33, 0.50), vec3(0.62, 0.75, 0.88), smoothstep(0.25, 0.8, na.g * 0.55 + nb.r * 0.45));
  seaIce = mix(seaIce, vec3(0.035, 0.11, 0.24), crack);
  float ridge = smoothstep(0.55, 0.85, nb.b * 0.5 + nc.b * 0.3 + (1.0 - lum) * 0.35);
  vec3 land = mix(vec3(0.82, 0.87, 0.93), vec3(0.30, 0.36, 0.45), ridge * 0.75);
  land = mix(land, land * vec3(0.72, 0.84, 1.0), smoothstep(0.4, 0.75, na.b));
  land = mix(land, vec3(0.10, 0.17, 0.28), crack * 0.5);
  vec3 alb = mix(land, seaIce, ocean);
  // 原贴图只取明度，作为大陆内部的层次（不带回它的暖色）
  alb *= mix(1.0, 0.62 + lum * 0.95, 0.42);
  // 向阳面也保持冰雪的冷白，不被暖色阳光染成沙色
  alb *= mix(vec3(1.0), vec3(0.84, 0.95, 1.10), smoothstep(-0.1, 0.4, dot(N0, uSunDir)));
  alb = mix(alb, vec3(0.07, 0.12, 0.20), melt * 0.72);
  float rough = mix(mix(0.84, 0.66, ridge), mix(0.36, 0.58, na.g), ocean);
  rough = mix(rough, 0.28, crack * 0.5);
  rough = mix(rough, 0.22, melt * 0.8);

  // 屏幕空间导数求凹凸法线
  vec3 sx = dFdx(vPos), sy = dFdy(vPos);
  float hx = dFdx(h), hy = dFdy(h);
  vec3 R1 = cross(sy, N0), R2 = cross(N0, sx);
  float det = dot(sx, R1);
  vec3 N = normalize(abs(det) * N0 - sign(det) * (hx * R1 + hy * R2) * mix(0.42, 0.18, ocean));

  float muS = dot(N0, uSunDir);
  float sunVis = smoothstep(-0.10, 0.12, muS);
  vec3 sunC = uSunColor * sunTint(muS) * sunVis * mix(1.0, sunShadow(vPos, N0), smoothstep(0.02, 0.10, muS));
  float keyVis = keyShadow(vPos, N0);
  vec3 keyC = uKeyColor * keyVis;
  float ed = max(ef.w * 0.2 + dot(N, ef.xyz) * 0.8, 0.0); vec3 el = ef.xyz;

  // 低云投在冰面上的影子（朝太阳 / key 光方向偏移取样）
  float cs = cloudCover(normalize(N0 + uSunDir * 0.010), 1.25, 0.0035, 0.50, 0.0);
  float ck = cloudCover(normalize(N0 + uKeyDir * 0.010), 1.25, 0.0035, 0.50, 0.0);
  sunC *= 1.0 - 0.62 * cs; keyC *= 1.0 - 0.45 * ck;
  vec3 diff = sunC * max(dot(N, uSunDir), 0.0) + keyC * 1.5 * max(dot(N, uKeyDir) * 0.85 + 0.15, 0.0);
  diff += uEngColor * ed * 2.2;
  diff += vec3(0.020, 0.032, 0.060);                       // 星光环境底
  vec3 col = alb * diff * 0.318;

  // 冰面高光（GGX 近似）
  float a = rough * rough, a2 = a * a;
  vec3 Hs = normalize(uSunDir + V), Hk = normalize(uKeyDir + V);
  float ds = max(dot(N, Hs), 0.0), dk = max(dot(N, Hk), 0.0);
  float Ds = min(a2 / (3.14159 * pow(ds * ds * (a2 - 1.0) + 1.0, 2.0)), 6.0);
  float Dk = min(a2 / (3.14159 * pow(dk * dk * (a2 - 1.0) + 1.0, 2.0)), 6.0);
  float F = 0.03 + 0.97 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  col += (sunC * Ds * max(dot(N, uSunDir), 0.0) + keyC * Dk * max(dot(N, uKeyDir), 0.0)) * F * 0.25;
  float elw = length(el);
  if (elw > 1e-4) {
    vec3 He = normalize(el / elw + V);
    float de = max(dot(N, He), 0.0);
    col += uEngColor * elw * pow(de, mix(60.0, 8.0, rough)) * 0.6 * (1.0 - rough * 0.7);
  }

  // 贴地空气透视：掠射角处被大气散射光淹没
  float fr = pow(1.0 - clamp(dot(N0, V), 0.0, 1.0), 3.2);
  vec3 haze = (vec3(0.26, 0.50, 1.0) * uSunColor * sunTint(muS) * sunVis * 0.055 + vec3(0.010, 0.020, 0.045)) ;
  col = mix(col, haze, fr * 0.75);
  gl_FragColor = vec4(col, 1.0);
}`;

/* ------------------------------------------------------- 夜面工业灯网 */
const FS_LIGHTS = /* glsl */`
uniform sampler2D tDay;
${COMMON}
void main(){
  vec3 N0 = normalize(vPos);
  vec3 day = texture2D(tDay, vUv).rgb;
  float land = 1.0 - smoothstep(0.01, 0.10, day.b - day.r * 1.05);
  vec3 p = N0 * ${PLANET_R.toFixed(1)};
  float region = smoothstep(0.60, 0.80, texture(uNoise3, p * 0.045 + 0.2).r);
  // 靠近发动机基座的地下城入口：以喷口为中心的聚落
  float near = smoothstep(0.02, 0.22, engineField(N0 * (uPlanetR + 1.5)).w);
  float mask = max(region * land, near * 0.9);
  vec4 n1 = texture(uNoise3, p * 0.9 + 0.5);
  vec4 n2 = texture(uNoise3, p * 4.3);
  vec4 n3 = texture(uNoise3, p * 13.0 + 0.3);
  // 运输干线（细脊线）+ 聚落灯点
  float camDist = length(cameraPosition - vPos);
  float farK = smoothstep(18.0, 70.0, camDist);
  float lines = (pow(1.0 - abs(2.0 * n1.g - 1.0), 70.0) + pow(1.0 - abs(2.0 * n2.r - 1.0), 90.0) * 0.5) * region * land * farK;
  float dots = smoothstep(0.86, 0.95, n3.a * 0.65 + n2.b * 0.35) * (0.6 + 0.4 * sin(uTime * (0.4 + n3.g * 1.5) + n3.r * 30.0));
  float I = dots * 1.6 * mask * (0.35 + 0.65 * farK) + lines * 0.5;
  float night = 1.0 - smoothstep(-0.12, 0.10, dot(N0, uSunDir));
  vec3 warm = mix(vec3(1.0, 0.50, 0.14), vec3(1.0, 0.82, 0.55), n2.a);
  vec3 cold = vec3(0.45, 0.80, 1.0);
  vec3 col = mix(warm, cold, step(0.93, n3.b) * 0.8) * I * night * 4.2;
  // 远处合并成柔和的城市辉光，近处才分出灯点
  col += warm * mask * night * 0.022 * n1.r * smoothstep(60.0, 200.0, camDist);
  gl_FragColor = vec4(col, 1.0);
}`;

/* ------------------------------------------------------------------ 云层 */
const FS_CLOUD = /* glsl */`
uniform float uScale, uSpeed, uCover, uOpacity, uSeed;
${COMMON}
void main(){
  vec3 N0 = normalize(vPos);
  vec3 V = normalize(cameraPosition - vPos);
  float cov = cloudCover(N0, uScale, uSpeed, uCover, uSeed);
  float alpha = cov * uOpacity;
  if (alpha < 0.004) discard;
  float muS = dot(N0, uSunDir);
  float sunVis = smoothstep(-0.14, 0.16, muS);
  vec3 light = uSunColor * sunTint(muS) * sunVis * (0.35 + 0.65 * max(muS, 0.0));
  light += uKeyColor * (0.30 + 0.70 * max(dot(N0, uKeyDir), 0.0)) * 1.5;
  light += vec3(0.022, 0.034, 0.060);
  float ed; vec3 el;
  engineLight(vPos, N0, ed, el);
  light += uEngColor * ed * 1.6;
  // 厚处更暗，边缘透光
  vec3 col = vec3(0.86, 0.90, 0.96) * light * 0.318 * mix(1.0, 0.62, smoothstep(0.3, 1.0, cov));
  // 夜面雷暴：厚云团里不定时闪亮，照亮周围一小片云顶
  {
    vec3 cq = rotY(N0, uTime * uSpeed + uSeed) * 14.0;
    vec3 cid = floor(cq);
    float hc = hash31(cid);
    float ph = fract(uTime * (0.07 + hc * 0.11) + hc * 9.0);
    float strike = step(0.80, hc) * (step(ph, 0.012) + step(abs(ph - 0.03), 0.006) * 0.7);
    float near = 1.0 - smoothstep(0.0, 0.75, length(fract(cq) - 0.5));
    float nightS = 1.0 - smoothstep(-0.15, 0.10, dot(N0, uSunDir));
    col += vec3(0.75, 0.82, 1.0) * strike * near * smoothstep(0.45, 0.9, cov) * nightS * 9.0;
  }
  // 掠射角变薄，避免在地平线处糊成一圈白边
  alpha *= 0.35 + 0.65 * smoothstep(0.0, 0.35, dot(N0, V));
  gl_FragColor = vec4(col, alpha);
}`;

/* -------------------------------------------------------------- 大气散射 */
const FS_ATMO = /* glsl */`
uniform float uRa, uRp, uH, uGain;
${COMMON}
vec2 sph(vec3 ro, vec3 rd, float r){
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h); return vec2(-b - h, -b + h);
}
void main(){
  vec3 ro = cameraPosition, rd = normalize(vPos - cameraPosition);
  vec2 ta = sph(ro, rd, uRa);
  if (ta.y < 0.0) discard;
  float t0 = max(ta.x, 0.0), t1 = ta.y;
  vec2 tp = sph(ro, rd, uRp);
  bool ground = tp.x > 0.0 && tp.x < 1e8;
  if (ground) t1 = min(t1, tp.x);
  const int STEPS = 8;
  float dt = (t1 - t0) / float(STEPS);
  float jit = hash21(gl_FragCoord.xy);
  vec3 betaR = vec3(0.16, 0.40, 1.0) * 2.1;
  float mu = dot(rd, uSunDir);
  float phR = 0.75 * (1.0 + mu * mu);
  float g = 0.76, phM = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.12;
  vec3 acc = vec3(0.0); float od = 0.0;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = ro + rd * (t0 + dt * (float(i) + jit));
    float r = length(p), h = max(r - uRp, 0.0);
    float dens = exp(-h / uH);
    od += dens * dt;
    float cs = dot(p / r, uSunDir);
    // 朝太阳方向的光学厚度近似：太阳越低，路径越长
    float odS = dens * uH * 6.0 / (max(cs, 0.0) + 0.16);
    float vis = planetShadow(p, uSunDir);
    vec3 T = exp(-betaR * (odS + od) * 0.55);
    acc += dens * dt * T * vis;
    // 夜面也留一圈极淡的冷光轮廓
    acc += dens * dt * uKeyColor * 0.05 * max(dot(p / r, uKeyDir) * 0.5 + 0.5, 0.0);
  }
  vec3 col = acc * uSunColor * (betaR * phR + vec3(0.9, 0.75, 0.6) * phM) * uGain;
  float a = 1.0 - exp(-od * 0.35);
  gl_FragColor = vec4(col, a * 0.35);
}`;

/* 内层：贴地冰雾 */
const FS_HAZE = /* glsl */`
${COMMON}
void main(){
  vec3 N0 = normalize(vPos);
  vec3 V = normalize(cameraPosition - vPos);
  float ndv = clamp(dot(N0, V), 0.0, 1.0);   // 归一化误差可能使点积略大于 1
  float rim = pow(1.0 - ndv, 2.6) * smoothstep(0.0, 0.12, ndv);
  float muS = dot(N0, uSunDir);
  vec3 light = uSunColor * sunTint(muS) * smoothstep(-0.16, 0.2, muS) * 0.055 + uKeyColor * 0.030 * max(dot(N0, uKeyDir) * 0.6 + 0.4, 0.0);
  float n = texture(uNoise3, N0 * 3.0 + vec3(uTime * 0.004, 0.0, 0.0)).r;
  gl_FragColor = vec4(vec3(0.62, 0.80, 1.0) * light * rim * (0.6 + 0.8 * n), 1.0);
}`;

/* ------------------------------------------------------------------ 极光
   两层薄壳（低层绿、高层洋红），极圈附近的光带被经度方向的高频噪声切成一条条帷幕，
   帷幕沿极圈缓慢流动、明暗起伏；夜面最亮，掠射角（地平线方向）时最浓 */
const FS_AURORA = /* glsl */`
uniform float uLayer;
${COMMON}
void main(){
  vec3 N0 = normalize(vPos);
  vec3 V = normalize(cameraPosition - vPos);
  const vec3 AX = normalize(vec3(0.08, 1.0, -0.12));
  float y = dot(N0, AX);
  float hemi = sign(y);
  float lat = abs(y);
  vec3 e1 = normalize(cross(AX, vec3(1.0, 0.0, 0.0))), e2 = cross(AX, e1);
  // 极点处 atan(0, 0) 未定义（会得到 NaN）：加一个极小偏移
  float lon = atan(dot(N0, e2), dot(N0, e1) + 1e-6);
  float t = uTime;
  // 极光椭圆环：中心纬度随经度起伏
  float c0 = 0.86 + 0.035 * sin(lon * 3.0 + t * 0.05 + hemi) + 0.02 * sin(lon * 7.0 - t * 0.08);
  float band = exp(-pow((lat - c0) / (0.034 + 0.014 * uLayer), 2.0));
  vec3 q = vec3(cos(lon), sin(lon), hemi) * 3.0;
  float curtain = texture(uNoise3, vec3(lon * 6.0 + t * 0.04, uLayer * 0.3, hemi)).r;
  float rays = pow(texture(uNoise3, vec3(lon * 38.0 - t * 0.12, lat * 1.2, hemi * 0.5 + uLayer)).g, 3.0);
  float pulse = 0.55 + 0.45 * sin(t * 0.35 + lon * 2.0 + hemi);
  float I = band * smoothstep(0.35, 0.75, curtain) * (0.35 + 1.6 * rays) * pulse;
  float night = 1.0 - 0.85 * smoothstep(-0.2, 0.3, dot(N0, uSunDir));
  // 正视时帷幕只是一层薄纱；到地平线方向光程变长，帷幕才真正亮起来
  float graze = 0.10 + 3.2 * pow(1.0 - clamp(abs(dot(N0, V)), 0.0, 1.0), 3.0);
  vec3 colA = mix(vec3(0.15, 1.0, 0.45), vec3(0.20, 0.85, 0.75), rays);
  vec3 colB = mix(vec3(0.85, 0.25, 0.75), vec3(0.55, 0.30, 1.0), curtain);
  vec3 col = mix(colA, colB, uLayer) * I * night * graze * mix(6.5, 3.6, uLayer);
  gl_FragColor = vec4(col, 1.0);
}`;

function mat(fs, uniforms, opt = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: fs,
    uniforms: { ...LIGHT, ...uniforms },
    ...opt,
  });
}

/** 返回 material.name → 材质 的映射，供 app 按网格名套用 */
export function makeEarthMaterials(dayTex) {
  const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  const pre = {
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, premultipliedAlpha: true,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  };
  return {
    Earth_Frozen_Crust: { material: mat(FS_CRUST, { tDay: { value: dayTex } }), order: 0, shadow: true },
    Earth_Night_Industrial_Lights: { material: mat(FS_LIGHTS, { tDay: { value: dayTex } }, add), order: 1 },
    Earth_Independent_Low_Clouds: {
      material: mat(FS_CLOUD, { uScale: { value: 1.25 }, uSpeed: { value: 0.0035 }, uCover: { value: 0.50 }, uOpacity: { value: 0.72 }, uSeed: { value: 0.0 } },
        { transparent: true, depthWrite: false }), order: 2,
    },
    Earth_High_Altitude_Thin_Clouds: {
      material: mat(FS_CLOUD, { uScale: { value: 0.75 }, uSpeed: { value: -0.0022 }, uCover: { value: 0.56 }, uOpacity: { value: 0.38 }, uSeed: { value: 2.4 } },
        { transparent: true, depthWrite: false }), order: 3,
    },
    Earth_BlueWhite_Limb_Atmosphere: { material: mat(FS_HAZE, {}, add), order: 4 },
    V9_Outer_Atmosphere_Scattering: {
      material: mat(FS_ATMO, { uRa: { value: 27.9 }, uRp: { value: PLANET_R - 0.02 }, uH: { value: 0.20 }, uGain: { value: 0.085 } },
        { ...pre, side: THREE.FrontSide }), order: 5,
    },
  };
}

/** 极光壳层（两层），加入 02_EARTH 图层 */
export function makeAurora() {
  const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide };
  return [[28.05, 0], [28.55, 1]].map(([r, layer]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 160, 80), mat(FS_AURORA, { uLayer: { value: layer } }, add));
    m.name = 'Aurora_' + layer; m.renderOrder = 6;
    return m;
  });
}
