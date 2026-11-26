/* 电影级后期管线（自包含，不依赖 EffectComposer）
     场景 → HDR 半浮点 + MSAA
     辉光  阈值预滤(Karis 抑制萤火虫) → 13-tap 逐级降采样 → 9-tap 帐篷升采样散射
     变形宽银幕拉丝（1/8 分辨率横向模糊，只吃最亮的高光）
     合成  色差 → 曝光 → ACES → 冷暖分离调色 → 暗角 → 胶片颗粒 → sRGB + 抖动
   场景渲染分辨率可独立于画布缩放（动态分辨率），辉光链随之缩放。 */
import * as THREE from 'three';

const VS = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/* 非有限值判定：直接看 IEEE754 指数位。isnan()/isinf() 可能被 Metal 的 fast-math 优化掉，位运算不会 */
const FINITE_GLSL = /* glsl */`
bool finite3(vec3 c){
  uvec3 b = floatBitsToUint(c) & 0x7f800000u;
  return all(notEqual(b, uvec3(0x7f800000u)));
}
vec3 sane(vec3 c){ return finite3(c) ? c : vec3(0.0); }
`;

const FS_PREFILTER = /* glsl */`
${FINITE_GLSL}
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
varying vec2 vUv;
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main(){
  vec3 a = min(sane(texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb), vec3(64.0));
  vec3 b = min(sane(texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb), vec3(64.0));
  vec3 c = min(sane(texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb), vec3(64.0));
  vec3 d = min(sane(texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb), vec3(64.0));
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  vec3 col = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  col = clamp(col, vec3(0.0), vec3(64.0));
  float l = luma(col);
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float k = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(col * k, min(l, 16.0));
}`;

const FS_DOWN = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-2.0,  2.0)).rgb;
  vec3 b = texture2D(tSrc, vUv + uTexel * vec2( 0.0,  2.0)).rgb;
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2( 2.0,  2.0)).rgb;
  vec3 d = texture2D(tSrc, vUv + uTexel * vec2(-2.0,  0.0)).rgb;
  vec4 e4 = texture2D(tSrc, vUv); vec3 e = e4.rgb;
  vec3 f = texture2D(tSrc, vUv + uTexel * vec2( 2.0,  0.0)).rgb;
  vec3 g = texture2D(tSrc, vUv + uTexel * vec2(-2.0, -2.0)).rgb;
  vec3 h = texture2D(tSrc, vUv + uTexel * vec2( 0.0, -2.0)).rgb;
  vec3 i = texture2D(tSrc, vUv + uTexel * vec2( 2.0, -2.0)).rgb;
  vec3 j = texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
  vec3 k = texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  vec3 l = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  vec3 m = texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  // alpha 通道一路带着「未过阈值的亮度」往下采，供自动曝光测光
  float la = (e4.a + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).a + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).a + texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).a + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).a) * 0.2;
  gl_FragColor = vec4(col, la);
}`;

const FS_UP = /* glsl */`
uniform sampler2D tSrc; uniform sampler2D tBase; uniform vec2 uTexel; uniform float uScatter; varying vec2 vUv;
void main(){
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + uTexel * vec2(-1.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 0.0)).rgb +
        texture2D(tSrc, vUv + uTexel * vec2(0.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb +
       texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  s *= 1.0 / 16.0;
  gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, s, uScatter), 1.0);
}`;

/* 自动曝光测光：中央加权的对数平均亮度，写入 1x1 目标并做时间平滑（眼睛适应） */
const FS_LUM = /* glsl */`
uniform sampler2D tSrc; uniform float uBlend; varying vec2 vUv;
void main(){
  float s = 0.0, ws = 0.0;
  for (int x = 0; x < 6; x++) for (int y = 0; y < 6; y++) {
    vec2 uv = (vec2(float(x), float(y)) + 0.5) / 6.0;
    float w = 1.0 - 0.75 * length(uv - 0.5) * 1.41;
    s += log(1e-3 + texture2D(tSrc, uv).a) * w; ws += w;
  }
  gl_FragColor = vec4(exp(s / ws), 0.0, 0.0, uBlend);
}`;

const FS_STREAK = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uDir; uniform float uCut; varying vec2 vUv;
void main(){
  vec3 s = vec3(0.0); float wsum = 0.0;
  for (int i = -7; i <= 7; i++) {
    float w = exp(-float(i * i) / 24.0);
    vec3 c = texture2D(tSrc, vUv + uDir * float(i)).rgb;
    c = max(c - uCut, 0.0);
    s += c * w; wsum += w;
  }
  gl_FragColor = vec4(s / wsum, 1.0);
}`;

/* 屏幕空间环境光遮蔽：由深度重建视空间位置与法线，半分辨率 10 点螺旋采样 */
const FS_AO = /* glsl */`
uniform sampler2D tDepth; uniform vec4 uProj; uniform vec2 uTexel; uniform float uRadius;
varying vec2 vUv;
float viewZ(vec2 uv){
  float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
  return 2.0 * uProj.x * uProj.y / (uProj.y + uProj.x - z * (uProj.y - uProj.x));
}
vec3 viewPos(vec2 uv){ float z = viewZ(uv); vec2 n = uv * 2.0 - 1.0; return vec3(n.x * uProj.z * uProj.w * z, n.y * uProj.z * z, -z); }
void main(){
  if (texture2D(tDepth, vUv).r >= 0.999999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv);
  vec3 Pr = viewPos(vUv + vec2(uTexel.x, 0.0)), Pl = viewPos(vUv - vec2(uTexel.x, 0.0));
  vec3 Pu = viewPos(vUv + vec2(0.0, uTexel.y)), Pd = viewPos(vUv - vec2(0.0, uTexel.y));
  vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl;
  vec3 dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
  vec3 N = normalize(cross(dx, dy));
  float z = -P.z;
  float R = uRadius * (0.55 + 0.02 * z);
  float rpx = clamp(R / (z * uProj.z) * 0.5 / uTexel.y, 3.0, 56.0);
  // 4x4 交错相位：配合后面的 4x4 盒式模糊可以完全抹掉噪点
  vec2 f = mod(floor(gl_FragCoord.xy), 4.0);
  float ang = (f.x * 4.0 + f.y) * 0.3927 + f.x * 1.3;
  float occ = 0.0;
  for (int i = 0; i < 10; i++) {
    float t = (float(i) + 0.5) / 10.0;
    float a = ang + float(i) * 2.39996;
    vec3 S = viewPos(vUv + vec2(cos(a), sin(a)) * rpx * sqrt(t) * uTexel);
    vec3 v = S - P;
    float vv = dot(v, v);
    float vn = dot(v, N) * inversesqrt(vv + 1e-6);
    occ += max(vn - 0.12, 0.0) * (1.0 - smoothstep(R * R * 0.6, R * R * 2.2, vv));
  }
  float ao = clamp(1.0 - occ / 10.0 * 2.3, 0.0, 1.0);
  // 远处深度精度不足以重建法线，逐渐淡出
  ao = mix(ao, 1.0, smoothstep(90.0, 260.0, z));
  gl_FragColor = vec4(ao, z, 0.0, 1.0);
}`;

const FS_AOBLUR = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec2 c = texture2D(tSrc, vUv).rg;
  float sum = 0.0, wsum = 0.0;
  for (int x = -2; x <= 1; x++) for (int y = -2; y <= 1; y++) {
    vec2 s = texture2D(tSrc, vUv + (vec2(float(x), float(y)) + 0.5) * uTexel).rg;
    float w = 1.0 / (1.0 + abs(s.g - c.g) * 40.0 / max(c.g, 0.05));
    sum += s.r * w; wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, 0.0, 0.0, 1.0);
}`;


/* ------------------------------------------------------------ 体积光（god rays）
   1) 遮挡遮罩（1/4 分辨率）：只有「天空 / 恒星本体」这类亮且未被遮挡的像素才是光源，
      前景结构是暗的，自然把光切成一束束光柱；按到太阳屏幕位置的距离衰减。
   2) 两次径向模糊（第二次步长更短）：光柱从太阳向外拉开，穿过桁架、太阳能板的缝隙。 */
const FS_SHAFT_MASK = /* glsl */`
${FINITE_GLSL}
uniform sampler2D tSrc, tDepth; uniform vec2 uSun; uniform float uAspect, uVis;
varying vec2 vUv;
void main(){
  vec3 c = min(sane(texture2D(tSrc, vUv).rgb), vec3(12.0));
  float d = texture2D(tDepth, vUv).r;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // 只让真正耀眼的部分发光：恒星本体 / 日冕，以及紧贴恒星的高亮天空
  float src = d >= 0.99999 ? smoothstep(0.6, 3.0, l) : smoothstep(5.0, 14.0, l);
  vec2 q = (vUv - uSun) * vec2(uAspect, 1.0);
  float fall = exp(-dot(q, q) * 9.0);
  gl_FragColor = vec4(c * src * fall * uVis, 1.0);
}`;
const FS_SHAFT = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uSun; uniform float uDensity, uDecay;
varying vec2 vUv;
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  const int N = 40;
  vec2 stp = (vUv - uSun) * uDensity / float(N);
  vec2 p = vUv - stp * hash(gl_FragCoord.xy);
  vec3 acc = vec3(0.0); float w = 1.0, ws = 0.0;
  for (int i = 0; i < N; i++) { acc += texture2D(tSrc, p).rgb * w; ws += w; w *= uDecay; p -= stp; }
  gl_FragColor = vec4(acc / ws * 1.2, 1.0);
}`;

/* ------------------------------------------------------------ 景深（半分辨率聚集）
   电影镜头式景深：对焦距离前后各留一段「全清晰区」，主体整段保持锐利；
   近景（掠过镜头的结构）才明显虚化，远景只做极轻的柔化，星空与远处天体始终清晰。
   CoC 在合成时按全分辨率深度重算，避免半分辨率 CoC 产生的块状边缘。 */
const COC_GLSL = /* glsl */`
uniform vec4 uProj; uniform float uFocus, uAperture;
float viewZ(vec2 uv){ float z = texture2D(tDepth, uv).r * 2.0 - 1.0; return 2.0 * uProj.x * uProj.y / (uProj.y + uProj.x - z * (uProj.y - uProj.x)); }
float cocZ(float z){
  float r = uFocus / max(z, 1e-3);
  float nearC = uAperture * clamp((r - 1.45) * 0.55, 0.0, 1.0);            // 比焦点近 30% 以上才开始虚化
  float farC = uAperture * 0.22 * clamp((1.0 - r - 0.45) * 1.4, 0.0, 1.0)  // 远景：焦点 1.8 倍之外轻柔化
             * (1.0 - smoothstep(uFocus * 30.0, uFocus * 90.0, z));       // 极远处（星空、天体）回到清晰
  return max(nearC, farC);
}
float coc(vec2 uv){ return cocZ(viewZ(uv)); }
`;
const FS_DOF = /* glsl */`
${FINITE_GLSL}
uniform sampler2D tSrc, tDepth; uniform vec2 uTexel; uniform float uMaxPx;
${COC_GLSL}
varying vec2 vUv;
void main(){
  float c0 = coc(vUv);
  vec3 acc = min(sane(texture2D(tSrc, vUv).rgb), vec3(40.0)); float ws = 1.0;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0), a = float(i) * 2.39996;
    vec2 o = vec2(cos(a), sin(a)) * r * uMaxPx * uTexel;
    float ci = coc(vUv + o);
    // 样本只有在自身足够模糊（近景溢出）或中心足够模糊时才参与，清晰主体不被背景吃掉
    float w = smoothstep(r - 0.15, r + 0.05, max(ci, c0));
    acc += min(sane(texture2D(tSrc, vUv + o).rgb), vec3(40.0)) * w; ws += w;
  }
  gl_FragColor = vec4(acc / ws, c0);
}`;

const FS_COMP = /* glsl */`
${FINITE_GLSL}
uniform sampler2D tScene, tBloom, tStreak, tAO, tLum, tHeat, tShaft, tDof, tDepth, tFlare;
uniform float uAO, uAuto, uHeat, uShaft, uDof, uMb, uFlare, uSharp, uMaxPx;
${COC_GLSL}
uniform vec3 uShaftCol;
uniform mat4 uInvVP, uPrevVP;
uniform float uBloom, uStreak, uExposure, uVignette, uGrain, uCA, uTime, uFade, uFxaa;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 c){
  const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  return clamp(OUT * RRTAndODTFit(IN * c), 0.0, 1.0);
}
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float lumaT(vec3 c){ c = c / (1.0 + c); return dot(c, vec3(0.299, 0.587, 0.114)); }
// 精简 FXAA：给关闭 / 降低 MSAA 的档位兜底
vec3 fxaa(vec2 uv){
  vec3 cM = texture2D(tScene, uv).rgb;
  float lM = lumaT(cM);
  float lNW = lumaT(texture2D(tScene, uv + vec2(-1.0, -1.0) * uTexel).rgb), lNE = lumaT(texture2D(tScene, uv + vec2(1.0, -1.0) * uTexel).rgb);
  float lSW = lumaT(texture2D(tScene, uv + vec2(-1.0, 1.0) * uTexel).rgb), lSE = lumaT(texture2D(tScene, uv + vec2(1.0, 1.0) * uTexel).rgb);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.025, lMax * 0.11)) return cM;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), -8.0, 8.0) * uTexel;
  vec3 a = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
  float lB = lumaT(b);
  return (lB < lMin || lB > lMax) ? a : b;
}
void main(){
  vec2 q = vUv - 0.5;
  float r2 = dot(q, q);
  // 喷口热扰动：按折射缓冲偏移取样位置
  vec2 suv = vUv + texture2D(tHeat, vUv).rg * uHeat;
  vec3 c = uFxaa > 0.5 ? fxaa(suv) : texture2D(tScene, suv).rgb;
  // 镜头色差：只在画面四角出现，中心绝对干净
  vec2 ca = q * r2 * r2 * uCA;
  float cak = smoothstep(0.4, 1.2, length(ca) / max(uTexel.x, 1e-6));
  if (cak > 0.0) {
    c.r = mix(c.r, texture2D(tScene, suv + ca).r, cak);
    c.b = mix(c.b, texture2D(tScene, suv - ca).b, cak);
  }
  c = sane(c);
  // 重建锐化（动态分辨率放大到屏幕时补回细节）：十字邻域反锐化，结果钳在邻域最值内，不产生白边
  if (uSharp > 0.0) {
    vec3 n0 = sane(texture2D(tScene, suv + vec2(uTexel.x, 0.0)).rgb), n1 = sane(texture2D(tScene, suv - vec2(uTexel.x, 0.0)).rgb);
    vec3 n2 = sane(texture2D(tScene, suv + vec2(0.0, uTexel.y)).rgb), n3 = sane(texture2D(tScene, suv - vec2(0.0, uTexel.y)).rgb);
    vec3 mn = min(min(n0, n1), min(n2, n3)), mx = max(max(n0, n1), max(n2, n3));
    vec3 cs = c + (c - (n0 + n1 + n2 + n3) * 0.25) * uSharp;
    c = clamp(cs, min(mn, c), max(mx, c));
  }
  // 景深：CoC 以全分辨率深度重算，混合阈值以像素计（不足约 1.5 像素的模糊直接保持清晰）
  if (uDof > 0.0) {
    float cpx = coc(vUv) * uMaxPx;
    float k = smoothstep(1.5, 4.0, cpx) * uDof;
    if (k > 0.0) c = mix(c, sane(texture2D(tDof, vUv).rgb), k);
  }
  // 相机运动模糊：由深度重建世界坐标，投到上一帧求屏幕速度，沿速度方向 8 点采样
  if (uMb > 0.0) {
    float d = texture2D(tDepth, vUv).r;
    vec4 w = uInvVP * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    w /= w.w;
    vec4 pc = uPrevVP * w;
    vec2 vel = (vUv - (pc.xy / pc.w * 0.5 + 0.5)) * uMb;
    float vl = length(vel / uTexel);
    if (pc.w > 0.0 && vl > 1.0) {
      vel *= min(1.0, 18.0 / vl);                 // 最长 18 像素
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 8; i++) acc += min(sane(texture2D(tScene, vUv - vel * (float(i) / 7.0 - 0.5)).rgb), vec3(40.0));
      c = mix(c, acc / 8.0, smoothstep(2.0, 6.0, vl));
    }
  }
  // 环境光遮蔽只压暗受光表面，自发光与高光不受影响
  float aoL = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(1.0, texture2D(tAO, vUv).r, uAO * (1.0 - smoothstep(0.9, 2.6, aoL)));
  vec3 bloom = texture2D(tBloom, vUv).rgb;
  vec3 streak = texture2D(tStreak, vUv).rgb;
  c += bloom * uBloom;
  c += streak * vec3(0.45, 0.68, 1.0) * uStreak;
  // 体积光
  c += texture2D(tShaft, vUv).rgb * uShaftCol * uShaft;
  // 镜头鬼影 + 光晕环：只取最亮的光源（太阳、点火瞬间的喷口），沿画面中心镜像
  if (uFlare > 0.0) {
    vec2 g = (vec2(0.5) - vUv);
    vec3 fl = vec3(0.0);
    for (int i = 1; i <= 4; i++) {
      vec2 o = vUv + g * (0.55 * float(i) * 0.62);
      float wt = pow(1.0 - min(length(vec2(0.5) - o) / 0.75, 1.0), 6.0);
      vec3 s = vec3(texture2D(tFlare, o + g * 0.012).r, texture2D(tFlare, o).g, texture2D(tFlare, o - g * 0.012).b);
      fl += max(s - 1.2, 0.0) * wt * (i == 2 ? vec3(0.5, 0.8, 1.0) : (i == 3 ? vec3(1.0, 0.75, 0.5) : vec3(0.8, 0.9, 1.0)));
    }
    vec2 hv = normalize(g + 1e-5) * 0.40;
    float hw = pow(1.0 - min(length(vec2(0.5) - (vUv + hv)) / 0.70, 1.0), 4.0);
    fl += max(texture2D(tFlare, vUv + hv).rgb - 1.2, 0.0) * hw * vec3(0.6, 0.8, 1.0) * 0.6;
    c += fl * uFlare;
  }
  // 自动曝光：只在画面整体过亮时收光（贴近太阳），并允许极暗画面轻微提亮
  float avgL = texture2D(tLum, vec2(0.5)).r;
  c *= exp2(uExposure) * mix(1.0, clamp(0.085 / max(avgL, 1e-4), 0.035, 1.25), uAuto);
  c = aces(c * 1.35);
  // 调色：暗部偏冷青、亮部偏暖，轻微 S 曲线
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.06);
  c *= mix(vec3(0.93, 0.985, 1.07), vec3(1.035, 1.0, 0.955), smoothstep(0.0, 0.75, l));
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
  c += vec3(0.004, 0.006, 0.011) * (1.0 - l);
  // 暗角
  float v = smoothstep(0.82, 0.18, sqrt(r2) * 1.15);
  c *= mix(1.0 - uVignette, 1.0, v);
  // 胶片颗粒（亮部更弱）+ 量化抖动
  float g = hash(gl_FragCoord.xy + fract(uTime) * 311.7) - 0.5;
  c += g * uGrain * (1.0 - 0.6 * l);
  c = toSRGB(clamp(c, 0.0, 1.0)) * uFade;
  c += (hash(gl_FragCoord.xy * 1.7 + 19.0) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

const mk = (fs, uniforms) => new THREE.ShaderMaterial({
  vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
});

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.params = { bloom: 0.55, streak: 0.35, exposure: 0, vignette: 0.42, grain: 0.014, ca: 0.028, fxaa: 0,
      threshold: 1.0, knee: 0.6, scatter: 0.68, fade: 1, ao: 0.85, aoRadius: 0.7, auto: 1, heat: 0.016,
      shafts: 0.45, flare: 0.10, dof: 0, aperture: 1.0, focus: 60, mblur: 0.32, sunWorld: null };
    this.prevVP = new THREE.Matrix4(); this.vpInit = false; this.prevCam = new THREE.Vector3();
    this.heatScene = new THREE.Scene();
    this.aoOn = true;
    this.enabled = true;
    this.samples = 4;
    this.levels = 6;
    this.w = this.h = 2;
    this.time = 0;

    this.rtScene = null;
    this.down = []; this.up = []; this.streak = [];
    this.mPre = mk(FS_PREFILTER, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 }, uKnee: { value: 0.5 } });
    this.mDown = mk(FS_DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mUp = mk(FS_UP, { tSrc: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uScatter: { value: 0.65 } });
    this.mStreak = mk(FS_STREAK, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uCut: { value: 0 } });
    this.mLum = mk(FS_LUM, { tSrc: { value: null }, uBlend: { value: 1 } });
    this.mLum.transparent = true; this.mLum.blending = THREE.NormalBlending;
    this.rtLum = this._rt(1, 1);
    this.lumInit = false;
    this.mAO = mk(FS_AO, { tDepth: { value: null }, uProj: { value: new THREE.Vector4() }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.7 } });
    this.mAOBlur = mk(FS_AOBLUR, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.mShaftMask = mk(FS_SHAFT_MASK, { tSrc: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 }, uVis: { value: 0 } });
    this.mShaft = mk(FS_SHAFT, { tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uDensity: { value: 0.9 }, uDecay: { value: 0.96 } });
    this.mDof = mk(FS_DOF, { tSrc: { value: null }, tDepth: { value: null }, uProj: { value: new THREE.Vector4() }, uTexel: { value: new THREE.Vector2() }, uFocus: { value: 60 }, uAperture: { value: 0.9 }, uMaxPx: { value: 9 } });
    this.sharpen = 0;   // 由外部按「屏幕像素 / 渲染像素」设置
    this.mComp = mk(FS_COMP, {
      tShaft: { value: null }, tDof: { value: null }, tDepth: { value: null }, tFlare: { value: null },
      uShaft: { value: 0 }, uDof: { value: 0 }, uMb: { value: 0 }, uSharp: { value: 0 }, uMaxPx: { value: 9 }, uProj: { value: new THREE.Vector4() }, uFocus: { value: 60 }, uAperture: { value: 0.9 }, uFlare: { value: 0 }, uShaftCol: { value: new THREE.Color(1.0, 0.80, 0.58) },
      uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() },
      tAO: { value: null }, uAO: { value: 0 }, tLum: { value: null }, uAuto: { value: 1 }, tHeat: { value: null }, uHeat: { value: 0 },
      tScene: { value: null }, tBloom: { value: null }, tStreak: { value: null },
      uBloom: { value: 0 }, uStreak: { value: 0 }, uExposure: { value: 0 }, uVignette: { value: 0 },
      uGrain: { value: 0 }, uCA: { value: 0 }, uTime: { value: 0 }, uFade: { value: 1 }, uFxaa: { value: 0 }, uTexel: { value: new THREE.Vector2() },
    });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this.quad = new THREE.Mesh(tri, this.mComp);
    this.quad.frustumCulled = false;
    this.qScene = new THREE.Scene();
    this.qScene.add(this.quad);
    this.qCam = new THREE.Camera();
  }

  _rt(w, h, opt = {}) {
    return new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), {
      type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, ...opt,
    });
  }

  /** w,h 为场景渲染分辨率（已含动态缩放） */
  setSize(w, h, samples = this.samples, levels = this.levels) {
    w = Math.max(2, Math.floor(w)); h = Math.max(2, Math.floor(h));
    if (w === this.w && h === this.h && samples === this.samples && levels === this.levels && this.rtScene) return;
    this.dispose(true);
    this.w = w; this.h = h; this.samples = samples; this.levels = levels;
    this.rtScene = this._rt(w, h, { depthBuffer: true, samples });
    this.rtScene.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rtScene.depthTexture.minFilter = this.rtScene.depthTexture.magFilter = THREE.NearestFilter;
    const ao = { type: THREE.HalfFloatType, format: THREE.RGBAFormat };
    this.ao = [this._rt(w >> 1, h >> 1, ao), this._rt(w >> 1, h >> 1, ao)];
    this.rtHeat = this._rt(w >> 2, h >> 2);
    this.shaft = [this._rt(w >> 2, h >> 2), this._rt(w >> 2, h >> 2)];
    this.rtDof = this._rt(w >> 1, h >> 1);
    let bw = w >> 1, bh = h >> 1;
    for (let i = 0; i < levels && bw >= 4 && bh >= 4; i++) {
      this.down.push(this._rt(bw, bh));
      if (i < levels - 1) this.up.push(this._rt(bw, bh));
      bw >>= 1; bh >>= 1;
    }
    const s = this.down[Math.min(2, this.down.length - 1)];
    this.streak = [this._rt(s.width, s.height), this._rt(s.width, s.height)];
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  render(scene, camera, dt = 0.016) {
    const r = this.renderer, P = this.params;
    this.time += dt;
    r.setRenderTarget(this.rtScene);
    r.render(scene, camera);

    // 热扰动缓冲（1/4 分辨率）：只画喷口附近的折射偏移
    if (this.heatScene.children.length) {
      for (const o of this.heatScene.children) {
        const u = o.material.uniforms;
        u.tDepth.value = this.rtScene.depthTexture;
        u.uRes.value.set(this.rtHeat.width, this.rtHeat.height);
        u.uScale.value = this.rtHeat.height / this.h;
      }
      r.setRenderTarget(this.rtHeat);
      r.render(this.heatScene, camera);
    }
    if (this.aoOn && P.ao > 0) {
      const u = this.mAO.uniforms;
      u.tDepth.value = this.rtScene.depthTexture;
      u.uProj.value.set(camera.near, camera.far, Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), camera.aspect);
      u.uTexel.value.set(1 / this.w, 1 / this.h);
      u.uRadius.value = P.aoRadius;
      this._pass(this.mAO, this.ao[0]);
      this.mAOBlur.uniforms.tSrc.value = this.ao[0].texture;
      this.mAOBlur.uniforms.uTexel.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
      this._pass(this.mAOBlur, this.ao[1]);
    }
    // 辉光降采样链
    const D = this.down, U = this.up, n = D.length;
    this.mPre.uniforms.tSrc.value = this.rtScene.texture;
    this.mPre.uniforms.uTexel.value.set(1 / this.w, 1 / this.h);
    this.mPre.uniforms.uThreshold.value = P.threshold;
    this.mPre.uniforms.uKnee.value = P.knee;
    this._pass(this.mPre, D[0]);
    for (let i = 1; i < n; i++) {
      this.mDown.uniforms.tSrc.value = D[i - 1].texture;
      this.mDown.uniforms.uTexel.value.set(1 / D[i - 1].width, 1 / D[i - 1].height);
      this._pass(this.mDown, D[i]);
    }
    // 测光
    this.mLum.uniforms.tSrc.value = D[n - 1].texture;
    this.mLum.uniforms.uBlend.value = this.lumInit ? Math.min(1, dt * 1.6) : 1;
    this.lumInit = true;
    const ac = r.autoClear; r.autoClear = false;
    this._pass(this.mLum, this.rtLum);
    r.autoClear = ac;
    // 升采样散射
    let src = D[n - 1];
    this.mUp.uniforms.uScatter.value = P.scatter;
    for (let i = n - 2; i >= 0; i--) {
      this.mUp.uniforms.tSrc.value = src.texture;
      this.mUp.uniforms.tBase.value = D[i].texture;
      this.mUp.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this._pass(this.mUp, U[i]);
      src = U[i];
    }
    // 体积光：太阳在屏幕内或刚出画时才计算
    const sv = this._sun(camera);
    if (this.enabled && P.shafts > 0 && sv.vis > 0.001) {
      const [ma, mb] = this.shaft;
      const mu = this.mShaftMask.uniforms;
      mu.tSrc.value = this.rtScene.texture; mu.tDepth.value = this.rtScene.depthTexture;
      mu.uSun.value.copy(sv.uv); mu.uAspect.value = camera.aspect; mu.uVis.value = sv.vis;
      this._pass(this.mShaftMask, ma);
      const su = this.mShaft.uniforms;
      su.uSun.value.copy(sv.uv);
      su.tSrc.value = ma.texture; su.uDensity.value = 0.95; su.uDecay.value = 0.965;
      this._pass(this.mShaft, mb);
      su.tSrc.value = mb.texture; su.uDensity.value = 0.35; su.uDecay.value = 0.985;
      this._pass(this.mShaft, ma);
    }
    this._shaftOn = this.enabled && P.shafts > 0 && sv.vis > 0.001;
    // 景深
    if (this.enabled && P.dof > 0.001) {
      const du = this.mDof.uniforms;
      du.tSrc.value = this.rtScene.texture; du.tDepth.value = this.rtScene.depthTexture;
      du.uProj.value.set(camera.near, camera.far, 0, 0);
      du.uTexel.value.set(1 / this.w, 1 / this.h);
      du.uFocus.value = P.focus; du.uAperture.value = P.aperture;
      du.uMaxPx.value = 12 * this.h / 1080;
      this._pass(this.mDof, this.rtDof);
    }
    // 宽银幕拉丝
    const sIn = D[Math.min(2, n - 1)], [sa, sb] = this.streak;
    this.mStreak.uniforms.tSrc.value = sIn.texture;
    this.mStreak.uniforms.uDir.value.set(1.6 / sIn.width, 0);
    this.mStreak.uniforms.uCut.value = 0.8;
    this._pass(this.mStreak, sa);
    this.mStreak.uniforms.tSrc.value = sa.texture;
    this.mStreak.uniforms.uDir.value.set(6.0 / sIn.width, 0);
    this.mStreak.uniforms.uCut.value = 0.0;
    this._pass(this.mStreak, sb);

    const u = this.mComp.uniforms;
    u.tScene.value = this.rtScene.texture;
    u.tBloom.value = src.texture;
    u.tStreak.value = sb.texture;
    u.tAO.value = this.ao[1].texture;
    u.tLum.value = this.rtLum.texture;
    u.tHeat.value = this.rtHeat.texture;
    u.uHeat.value = this.enabled ? P.heat : 0;
    u.uAuto.value = P.auto;
    u.uAO.value = this.aoOn ? P.ao : 0;
    u.uBloom.value = this.enabled ? P.bloom : 0;
    u.uStreak.value = this.enabled ? P.streak : 0;
    u.uExposure.value = P.exposure;
    u.uVignette.value = P.vignette;
    u.uGrain.value = P.grain;
    u.uCA.value = P.ca;
    u.uTime.value = this.time;
    u.uFade.value = P.fade;
    u.uFxaa.value = P.fxaa;
    u.uTexel.value.set(1 / this.w, 1 / this.h);
    u.tShaft.value = this.shaft[0].texture; u.uShaft.value = this._shaftOn ? P.shafts : 0;
    u.uSharp.value = this.enabled ? this.sharpen : 0;
    u.uProj.value.set(camera.near, camera.far, 0, 0); u.uFocus.value = P.focus; u.uAperture.value = P.aperture; u.uMaxPx.value = 12 * this.h / 1080;
    u.tDof.value = this.rtDof.texture; u.uDof.value = this.enabled && P.dof > 0.001 ? Math.min(1, P.dof) : 0;
    u.tDepth.value = this.rtScene.depthTexture;
    u.tFlare.value = D[Math.min(2, n - 1)].texture; u.uFlare.value = this.enabled ? P.flare : 0;
    // 运动模糊：用上一帧的 viewProj；相机瞬移（切机位 / 跳转进度）时本帧不模糊
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const jump = !this.vpInit || camera.position.distanceTo(this.prevCam) > 25 || dt > 0.2 || dt <= 0;
    u.uInvVP.value.copy(vp).invert();
    u.uPrevVP.value.copy(jump ? vp : this.prevVP);
    u.uMb.value = this.enabled && !jump ? P.mblur : 0;
    this.prevVP.copy(vp); this.prevCam.copy(camera.position); this.vpInit = true;
    this._pass(this.mComp, null);
  }

  /** 太阳的屏幕坐标与可见度（背向 / 远离画面时淡出） */
  _sun(camera) {
    const out = this._sv || (this._sv = { uv: new THREE.Vector2(), vis: 0, v: new THREE.Vector4() });
    const s = this.params.sunWorld;
    if (!s) { out.vis = 0; return out; }
    const v = out.v.set(s.x, s.y, s.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    if (v.w <= 0) { out.vis = 0; return out; }
    const x = v.x / v.w, y = v.y / v.w;
    out.uv.set(x * 0.5 + 0.5, y * 0.5 + 0.5);
    out.vis = THREE.MathUtils.smoothstep(1.9 - Math.max(Math.abs(x), Math.abs(y)), 0, 0.8);
    return out;
  }

  dispose(keepMaterials = false) {
    this.rtScene?.depthTexture?.dispose();
    this.rtScene?.dispose();
    [...this.down, ...this.up, ...this.streak, ...(this.ao || []), ...(this.rtHeat ? [this.rtHeat] : []), ...(this.shaft || []), ...(this.rtDof ? [this.rtDof] : [])].forEach((t) => t.dispose());
    this.shaft = []; this.rtDof = null;
    this.down = []; this.up = []; this.streak = []; this.rtScene = null;
    if (!keepMaterials) [this.mPre, this.mDown, this.mUp, this.mStreak, this.mComp, this.mAO, this.mAOBlur, this.mShaftMask, this.mShaft, this.mDof].forEach((m) => m.dispose());
  }
}
