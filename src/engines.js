/* 行星发动机 / 转向发动机 / 飞船推进器
   每台发动机有独立的运行状态（节流 / 焰长 / 湍流 / 预热），写进一张 64×1 的状态纹理，
   尾焰网格、喷口辉光、远场光柱、等离子粒子、热扰动全部按发动机编号去查这张纹理，
   所以「点火序列」是真正逐台发生的：
     预热（核心发亮）→ 喷口转白 → 等离子断续喷吐 → 爆燃过冲 → 湍流收敛 → 稳定推进
   稳定运行时每台也各有相位的推力起伏、马赫环外推与焰体摆动，没有任何一帧是静止的。 */
import * as THREE from 'three';
import { LIGHT, setEngineLights, FLEET_GLSL } from './lighting.js';

export const ENGINE = {
  uPulse: { value: 1 }, uPx: { value: 1000 },
  uShipDir: { value: new THREE.Vector3(-0.7, -0.3, 0.6).normalize() },
  uState: { value: null },
};
const N_STATE = 64, SHIP_SLOT = 63;
const STATE = new Float32Array(N_STATE * 4);
{
  for (let i = 0; i < N_STATE; i++) STATE.set([1, 1, 0.2, 1], i * 4);
  const t = new THREE.DataTexture(STATE, N_STATE, 1, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  ENGINE.uState.value = t;
}
const STATE_GLSL = /* glsl */`
uniform sampler2D uState;
// x 节流  y 焰长  z 湍流  w 预热
vec4 engState(float idx){ return texelFetch(uState, ivec2(int(idx + 0.5), 0), 0); }
`;

const PLUME_LOOK = {
  Ion_Plume_Outer_Volume:        { o: [0.04, 0.20, 1.0], c: [0.32, 0.66, 1.0], gain: 0.75, edge: 1.5, fall: 1.5, freq: 0.55, speed: 5.0, dia: 0.0, hot: 0.6, wob: 1.0 },
  V8_Cluster_Outer_Ion_Surface:  { o: [0.07, 0.34, 1.0], c: [0.55, 0.85, 1.0], gain: 1.5, edge: 2.0, fall: 1.8, freq: 0.9, speed: 9.0, dia: 0.6, hot: 0.9, wob: 0.7 },
  V8_Cluster_Core_Ion_Surface:   { o: [0.36, 0.72, 1.0], c: [1.0, 1.0, 1.0], gain: 3.8, edge: 0.9, fall: 1.1, freq: 1.6, speed: 16.0, dia: 1.0, hot: 1.6, wob: 0.35 },
  V7_Equatorial_Ion_Plume_Volume:{ o: [0.10, 0.40, 1.0], c: [0.70, 0.90, 1.0], gain: 5.0, edge: 1.3, fall: 1.6, freq: 1.4, speed: 7.0, dia: 0.5, hot: 1.0, wob: 0.6 },
};

export function makePlumeMaterial(name, layer, len = 8) {
  const ship = layer === '07_SPACESHIPS';
  const L = ship
    ? { o: [0.10, 0.42, 1.0], c: [0.85, 0.95, 1.0], gain: 3.0, edge: 1.4, fall: 1.4, freq: 0.9, speed: 6.0, dia: 0.7, hot: 1.0, wob: 0.3 }
    : (PLUME_LOOK[name] || PLUME_LOOK.Ion_Plume_Outer_Volume);
  return new THREE.ShaderMaterial({
    uniforms: {
      uNoise3: LIGHT.uNoise3, uTime: LIGHT.uTime, uPulse: ENGINE.uPulse, uShipDir: ENGINE.uShipDir, uState: ENGINE.uState, uFleetDir: LIGHT.uFleetDir,
      uO: { value: new THREE.Vector3(...L.o) }, uC: { value: new THREE.Vector3(...L.c) },
      uA: { value: new THREE.Vector4(L.gain, L.edge, L.fall, L.freq) },
      uB: { value: new THREE.Vector4(L.speed, L.dia, L.hot, ship ? 0 : 1) },
      uD: { value: new THREE.Vector2(len, L.wob) },
    },
    vertexShader: /* glsl */`
      attribute vec4 aFx;
      uniform float uTime; uniform vec3 uShipDir, uFleetDir; uniform vec4 uB; uniform vec2 uD;
      varying vec3 vW, vN; varying vec4 vFx; varying vec4 vS;
      ${STATE_GLSL}
      ${FLEET_GLSL}
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        float t = aFx.x, seed = aFx.z;
        vec4 s = engState(aFx.w * 255.0);
        vec3 dir = uB.w > 0.5 ? normalize(w.xyz) : uShipDir;
        // 焰长：点火时从喷口往外“长”出来
        w.xyz -= dir * t * uD.x * (1.0 - s.y);
        // 焰体摆动：两组不同频率的横向波沿喷流向外传播，越远摆幅越大
        vec3 u = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), v = cross(dir, u);
        float ph = seed * 40.0, amp = uD.y * t * t * (0.10 + 0.55 * s.z) * uD.x * 0.06;
        w.xyz += (u * (sin(t * 15.0 - uTime * 8.0 + ph) + 0.6 * sin(t * 37.0 - uTime * 21.0 + ph * 1.7))
                + v * (cos(t * 12.0 - uTime * 6.7 + ph * 0.6) + 0.6 * sin(t * 31.0 - uTime * 17.0 + ph))) * amp;
        if (uB.w < 0.5) w.xyz += fleetSway(w.xyz, uTime, uFleetDir);
        vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vFx = aFx; vS = s;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      varying vec3 vW, vN; varying vec4 vFx; varying vec4 vS;
      uniform sampler3D uNoise3; uniform float uTime, uPulse;
      uniform vec3 uO, uC, uShipDir; uniform vec4 uA, uB;
      void main(){
        float t = vFx.x, seed = vFx.z;
        if (vS.x < 0.003) discard;
        vec3 V = normalize(cameraPosition - vW);
        float ndv = abs(dot(normalize(vN), V));
        float thick = pow(ndv, uA.y);
        vec3 dir = uB.w > 0.5 ? normalize(vW) : uShipDir;
        // 三层流动噪声：细碎湍流（快）+ 大团翻涌（慢）+ 沿轴拉丝
        vec3 q = vW * uA.w - dir * (uTime * uB.x * uA.w) + seed * 7.0;
        float n = texture(uNoise3, q).r * 0.6 + texture(uNoise3, q * 2.7 + 0.5).g * 0.4;
        float billow = texture(uNoise3, vW * uA.w * 0.33 - dir * (uTime * uB.x * uA.w * 0.22) + seed * 3.0).r;
        float streaks = texture(uNoise3, q * 0.35 + dir * 3.0).b;
        // 马赫环：整体随喷流向外推进，离喷口越远越淡
        float mach = 0.5 + 0.5 * sin(t * 44.0 - uTime * 7.0 + seed * 20.0);
        float dia = mix(1.0, 0.40 + 1.35 * mach * mach, exp(-t * 4.5) * uB.y);
        float axial = smoothstep(0.0, 0.035, t) * pow(max(1.0 - t, 0.0), uA.z);
        // 推力脉动（各机错相）+ 高频燃烧抖动；湍流大时出现断续喷吐
        float flick = 0.86 + 0.14 * sin(uTime * 1.3 + seed * 40.0) + 0.07 * sin(uTime * 23.0 + seed * 90.0) + 0.05 * sin(uTime * 61.0 + seed * 31.0);
        float sput = texture(uNoise3, vec3(uTime * 0.9 + seed * 5.0, t * 1.5 - uTime * 2.0, seed)).g;
        float gate = mix(1.0, smoothstep(0.38, 0.62, sput) * 1.6, clamp(vS.z * 1.15 - 0.2, 0.0, 1.0));
        // 次级能量波：一圈圈亮带沿喷流向外推进（各机错相）
        float wv = fract(uTime * 0.42 + seed * 0.37);
        float wave = exp(-pow((t - wv) * 11.0, 2.0)) * (1.0 - wv);
        float I = (1.0 + 1.6 * wave) * axial * thick * (0.10 + 1.55 * n * n) * (0.45 + 1.1 * billow) * (0.55 + 0.9 * streaks) * dia * flick * gate * uPulse * vS.x;
        vec3 col = mix(uO, uC, clamp(I * uB.z, 0.0, 1.0)) * I * uA.x;
        // 爆燃过冲时整体偏白
        col = mix(col, vec3(dot(col, vec3(0.4))) * vec3(0.9, 0.97, 1.0) * 1.3, clamp(vS.x - 1.05, 0.0, 0.6));
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

/* 归并出「发动机」列表：同一喷口的多层尾焰只算一台；编号即状态纹理的列号 */
export function collectEngines(manifest) {
  const pick = (mat, layer) => manifest.plumes.filter((p) => p.material === mat && p.layer === layer);
  const V = (a) => new THREE.Vector3(...a);
  const mk = (p, idx) => ({ base: V(p.base), dir: V(p.dir), len: p.len, radius: p.radius, seed: p.seed / 255, layer: p.layer, idx });
  const main = pick('V8_Cluster_Outer_Ion_Surface', '03_PLANETARY_ENGINES').map((p, i) => mk(p, i));
  const eq = pick('V7_Equatorial_Ion_Plume_Volume', '04_EQUATORIAL_ENGINES').map((p, i) => mk(p, main.length + i));
  const ships = pick('Ion_Plume_Outer_Volume', '07_SPACESHIPS').map((p) => mk(p, SHIP_SLOT));
  return { main, eq, ships };
}

/** 给尾焰网格的每个顶点写入所属发动机的编号（aFx.w），加载时一次完成 */
export function tagPlumeGeometry(geometry, rec, E) {
  const fx = geometry.attributes.aFx, pos = geometry.attributes.position;
  if (!fx) return;
  const list = rec.layer === '03_PLANETARY_ENGINES' ? E.main : rec.layer === '04_EQUATORIAL_ENGINES' ? E.eq : null;
  const a = fx.array, p = pos.array, n = pos.count;
  const d = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    let best = SHIP_SLOT;
    if (list) {
      let bd = 1e9;
      for (const e of list) {
        // 到喷流轴线的距离
        d.set(p[i * 3] - e.base.x, p[i * 3 + 1] - e.base.y, p[i * 3 + 2] - e.base.z);
        const t = d.dot(e.dir);
        const r2 = d.lengthSq() - t * t + (t < -1 ? 100 : 0);
        if (r2 < bd) { bd = r2; best = e.idx; }
      }
    }
    a[i * 4 + 3] = best;
  }
  fx.needsUpdate = true;
}

function glowPoints(list, sizeK, gain, color, sway = false) {
  const n = list.length;
  const pos = new Float32Array(n * 3), dat = new Float32Array(n * 4);
  list.forEach((e, i) => {
    const p = e.base.clone().addScaledVector(e.dir, e.radius * 0.6);
    pos.set([p.x, p.y, p.z], i * 3);
    dat.set([e.radius * sizeK, gain, e.seed, e.idx], i * 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 4));
  const m = new THREE.ShaderMaterial({
    defines: sway ? { SWAY: 1 } : {},
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx, uPulse: ENGINE.uPulse, uState: ENGINE.uState, uFleetDir: LIGHT.uFleetDir, uCol: { value: new THREE.Vector3(...color) } },
    vertexShader: /* glsl */`
      attribute vec4 aDat; uniform float uPx, uTime, uPulse; uniform vec3 uFleetDir; varying float vI; varying float vHeat;
      ${STATE_GLSL}
      ${FLEET_GLSL}
      void main(){
        vec4 s = engState(aDat.w);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        #ifdef SWAY
        wp.xyz += fleetSway(wp.xyz, uTime, uFleetDir);
        #endif
        vec4 mv = viewMatrix * wp;
        gl_Position = projectionMatrix * mv;
        // 预热阶段只有一个小而暖的炽热核心，点火后才膨胀成蓝白辉光
        float burn = clamp(s.x, 0.0, 1.8);
        float px = aDat.x * uPx / max(-mv.z, 0.1) * (0.35 + 0.65 * min(burn, 1.0) + 0.5 * max(burn - 1.0, 0.0));
        gl_PointSize = clamp(px, 2.0, 420.0);
        float fl = 0.85 + 0.15 * sin(uTime * 1.3 + aDat.z * 40.0) + 0.08 * sin(uTime * 27.0 + aDat.z * 70.0);
        vI = aDat.y * (burn * uPulse * fl + s.w * 0.35 * (1.0 - min(burn, 1.0))) * clamp(px / 3.0, 0.3, 1.0);
        vHeat = s.w * (1.0 - min(burn, 1.0));
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uCol; varying float vI; varying float vHeat;
      void main(){
        vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        float I = (exp(-r2 * 22.0) * 2.2 + exp(-r2 * 5.0) * 0.35) * smoothstep(1.0, 0.6, r2);
        vec3 c = mix(uCol, vec3(1.0), exp(-r2 * 40.0));
        c = mix(c, vec3(1.0, 0.62, 0.30), vHeat);
        gl_FragColor = vec4(c * I * vI, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.renderOrder = 12;
  return pts;
}

/* 远场光柱：沿推力轴拉伸、绕轴朝向相机的条带；内部有向外奔流的团块与节点 */
function beams(list, lenK, widthK, gain, sway = false) {
  const n = list.length;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const a = new Float32Array(n * 4), b = new Float32Array(n * 4), c = new Float32Array(n * 2);
  list.forEach((e, i) => {
    const s = e.base.clone().addScaledVector(e.dir, e.len * 0.25);
    a.set([s.x, s.y, s.z, e.len * lenK], i * 4);
    b.set([e.dir.x, e.dir.y, e.dir.z, e.radius * widthK], i * 4);
    c.set([e.seed, e.idx], i * 2);
  });
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
  g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
  g.setAttribute('iC', new THREE.InstancedBufferAttribute(c, 2));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    defines: sway ? { SWAY: 1 } : {},
    uniforms: { uNoise3: LIGHT.uNoise3, uTime: LIGHT.uTime, uPulse: ENGINE.uPulse, uState: ENGINE.uState, uFleetDir: LIGHT.uFleetDir, uGain: { value: gain } },
    vertexShader: /* glsl */`
      attribute vec4 iA, iB; attribute vec2 iC; uniform float uTime; uniform vec3 uFleetDir; varying vec2 vQ; varying float vSeed, vK;
      ${STATE_GLSL}
      ${FLEET_GLSL}
      void main(){
        vec4 s = engState(iC.y);
        float len = iA.w * s.y;
        vec3 P = iA.xyz + iB.xyz * len * position.y;
        vec3 side = normalize(cross(iB.xyz, P - cameraPosition));
        float wdt = iB.w * (0.55 + 2.4 * position.y);
        vec3 w = P + side * position.x * wdt;
        #ifdef SWAY
        w += fleetSway(w, uTime, uFleetDir);
        #endif
        vQ = position.xy; vSeed = iC.x; vK = s.x * s.x;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      varying vec2 vQ; varying float vSeed, vK;
      uniform sampler3D uNoise3; uniform float uTime, uPulse, uGain;
      void main(){
        if (vK < 0.002) discard;
        float prof = exp(-vQ.x * vQ.x * 4.5);
        float core = exp(-vQ.x * vQ.x * 60.0);

        // MSAA 会在三角形边缘外插 varying（vQ.y 可能略大于 1）：底数必须夹住，否则 pow 返回 NaN → 黑块
        vec2 Q = clamp(vQ, vec2(-1.0, 0.0), vec2(1.0, 1.0));
        float along = smoothstep(0.0, 0.03, Q.y) * pow(1.0 - Q.y, 1.7);
        vec3 q = vec3(vQ.x * 0.6, vQ.y * 5.0 - uTime * 1.6, vSeed * 13.0);
        float n = texture(uNoise3, q).r * 0.6 + texture(uNoise3, q * 3.0).g * 0.4;
        // 向外奔流的能量团
        float knots = pow(0.5 + 0.5 * sin(vQ.y * 26.0 - uTime * 5.0 + vSeed * 30.0), 6.0);
        float I = along * (prof * (0.30 + 1.0 * n) + core * (0.6 + 1.2 * knots) * (1.0 - Q.y)) * uPulse * vK;
        gl_FragColor = vec4(mix(vec3(0.05, 0.22, 1.0), vec3(0.50, 0.78, 1.0), core) * I * uGain, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = 10;
  return mesh;
}

/* 沿喷流飞行并向外扩散的等离子粒子：位置全部在顶点着色器里由时间解析求出 */
function particles(list, perEngine, lenK, speed) {
  const n = list.length * perEngine;
  const a = new Float32Array(n * 4), b = new Float32Array(n * 4), c = new Float32Array(n * 4), d = new Float32Array(n);
  let s = 12345;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  let k = 0;
  for (const e of list) for (let i = 0; i < perEngine; i++, k++) {
    a.set([e.base.x, e.base.y, e.base.z, e.len * lenK * (0.5 + rnd())], k * 4);
    b.set([e.dir.x, e.dir.y, e.dir.z, e.radius * (0.15 + 0.9 * rnd())], k * 4);
    c.set([rnd(), speed * (0.5 + rnd()), rnd() * 6.283, 0.6 + rnd() * 1.6], k * 4);
    d[k] = e.idx;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('iA', new THREE.BufferAttribute(a, 4));
  g.setAttribute('iB', new THREE.BufferAttribute(b, 4));
  g.setAttribute('iC', new THREE.BufferAttribute(c, 4));
  g.setAttribute('iD', new THREE.BufferAttribute(d, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx, uPulse: ENGINE.uPulse, uState: ENGINE.uState },
    vertexShader: /* glsl */`
      attribute vec4 iA, iB, iC; attribute float iD; uniform float uTime, uPx, uPulse; varying float vI;
      ${STATE_GLSL}
      void main(){
        vec4 s = engState(iD);
        float f = fract(iC.x + uTime * iC.y);
        vec3 d = iB.xyz;
        vec3 u = normalize(cross(d, abs(d.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0))), v = cross(d, u);
        float sw = iC.z + f * 2.0 + sin(uTime * 3.0 + iC.z * 5.0) * 0.4 * f;
        vec3 p = iA.xyz + d * iA.w * f * s.y + (u * cos(sw) + v * sin(sw)) * iB.w * (0.35 + 2.2 * f * f + 1.5 * s.z * f);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = 0.05 * iC.w * uPx / max(-mv.z, 0.1);
        gl_PointSize = clamp(px, 1.0, 14.0);
        vI = smoothstep(0.0, 0.05, f) * pow(1.0 - f, 1.5) * uPulse * clamp(px, 0.25, 1.0) * iC.w * s.x;
      }`,
    fragmentShader: /* glsl */`
      varying float vI;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0; gl_FragColor = vec4(vec3(0.45, 0.75, 1.0) * exp(-r2 * 4.0) * vI * 2.2, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.renderOrder = 13;
  return pts;
}

/* 喷口热扰动：渲染到后期的折射缓冲（见 post.js），不进主场景 */
function heatPoints(list) {
  const n = list.length;
  const pos = new Float32Array(n * 3), dat = new Float32Array(n * 3);
  list.forEach((e, i) => {
    const p = e.base.clone().addScaledVector(e.dir, e.len * 0.16);
    pos.set([p.x, p.y, p.z], i * 3);
    dat.set([e.radius * 6.5, e.seed, e.idx], i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx, uState: ENGINE.uState, uNoise3: LIGHT.uNoise3, tDepth: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uScale: { value: 0.25 } },
    vertexShader: /* glsl */`
      attribute vec3 aDat; uniform float uPx, uScale; varying float vK, vSeed;
      ${STATE_GLSL}
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = aDat.x * uPx / max(-mv.z, 0.1);
        gl_PointSize = clamp(px * uScale, 1.0, 256.0);
        vK = min(engState(aDat.z).x, 1.4) * smoothstep(6.0, 40.0, px); vSeed = aDat.y;
      }`,
    fragmentShader: /* glsl */`
      precision highp sampler3D;
      uniform sampler3D uNoise3; uniform sampler2D tDepth; uniform vec2 uRes; uniform float uTime;
      varying float vK, vSeed;
      void main(){
        // 被前景结构挡住的热浪不参与折射
        if (texture2D(tDepth, gl_FragCoord.xy / uRes).r < gl_FragCoord.z - 1e-5) discard;
        vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        vec3 nq = vec3(gl_PointCoord * 2.2 + vSeed * 9.0, uTime * 1.3 + vSeed);
        vec2 off = texture(uNoise3, nq).rg + texture(uNoise3, nq * 2.6 + 0.4).gb * 0.5 - 0.75;
        gl_FragColor = vec4(off * exp(-r2 * 3.0) * vK, 0.0, 1.0);
      }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

/* ------------------------------------------------------------ 运行状态机 */
class EngineSystem {
  constructor(E) {
    this.E = E;
    this.units = [...E.main, ...E.eq].map((e) => ({ e, mode: 'run', t: 0, delay: 0, thr: 1, len: 1, turb: 0.2, heat: 1, ph: e.seed * 40 }));
    // 以推力轴为中心的波次顺序：点火从阵列中心向外扩散
    const axis = E.main.reduce((s, e) => s.add(e.dir), new THREE.Vector3()).normalize();
    this.units.forEach((u) => { u.rank = 1 - u.e.dir.dot(axis); });
    const r = this.units.map((u) => u.rank), lo = Math.min(...r), hi = Math.max(...r);
    this.units.forEach((u) => { u.rank = (u.rank - lo) / Math.max(1e-6, hi - lo); });
    this.mean = 1; this.sequence = 0;
  }
  get count() { return this.units.length; }
  get burning() { return this.units.filter((u) => u.thr > 0.5).length; }
  get busy() { return this.units.some((u) => u.mode !== 'run'); }

  shutdown(fade = 1.2) { for (const u of this.units) { u.mode = 'off'; u.t = 0; u.fade = fade; u.from = u.thr; } }
  /** 全阵列点火：spread 为波次从中心扩散到边缘的总时长 */
  ignite(spread = 5, hold = 0.6) {
    this.sequence++;
    for (const u of this.units) { u.mode = 'ignite'; u.t = 0; u.delay = hold + u.rank * spread + (u.e.seed * 0.9); u.from = u.thr; }
  }
  /** 增压波：一道推力脉冲从阵列中心向外扫过（每台依次过冲再回落） */
  surge(spread = 6) { this.surgeT = 0; this.surgeSpread = spread; }
  /** 熄火 → 短暂黑场 → 重新点火（给巡游和「点火序列」按钮用） */
  restart(spread = 5) { this.shutdown(0.9); this.pending = { at: 1.6, spread }; }

  update(time, dt) {
    if (this.surgeT !== undefined && (this.surgeT += dt) > this.surgeSpread + 4) this.surgeT = undefined;
    if (this.pending && (this.pending.at -= dt) <= 0) { this.ignite(this.pending.spread, 0.3); this.pending = null; }
    const surge = Math.max(0, Math.sin(time * 0.11) * Math.sin(time * 0.037 + 1.0)) ** 3;
    const global = 0.94 + 0.06 * Math.sin(time * 0.6) + 0.30 * surge;
    let sum = 0;
    for (const u of this.units) {
      u.t += dt;
      if (u.mode === 'off') {
        const k = Math.min(1, u.t / u.fade);
        u.thr = u.from * (1 - k) * (1 - k); u.len = 0.25 + 0.75 * (1 - k); u.turb = 0.2 + 0.8 * k; u.heat = 1 - 0.85 * k;
      } else if (u.mode === 'ignite') {
        const t = u.t - u.delay;
        if (t < 0) { u.thr = Math.max(0, u.thr - dt * 2); u.heat = Math.max(u.heat, 0.15); }
        else if (t < 1.3) {                       // 预热：核心与喷口先亮起来
          u.heat = 0.15 + 0.85 * (t / 1.3); u.thr = 0; u.len = 0.2; u.turb = 1;
        } else if (t < 2.6) {                     // 断续喷吐：短而乱的等离子
          const k = (t - 1.3) / 1.3;
          u.heat = 1; u.thr = 0.10 + 0.35 * k; u.len = 0.18 + 0.30 * k; u.turb = 1;
        } else if (t < 3.05) {                    // 爆燃：瞬间冲到 1.7 倍，焰体一口气伸满
          const k = (t - 2.6) / 0.45, e = 1 - (1 - k) ** 3;
          u.thr = 0.45 + 1.25 * e; u.len = 0.48 + 0.52 * e; u.turb = 1;
        } else if (t < 7.0) {                     // 收敛：过冲回落，湍流平息
          const k = (t - 3.05) / 3.95, e = k * k * (3 - 2 * k);
          u.thr = 1.7 - 0.7 * e; u.len = 1; u.turb = 1 - 0.8 * e;
        } else { u.mode = 'run'; }
      }
      if (u.mode === 'run') {
        // 稳定推进：每台各自的慢起伏 + 偶发的小幅喘振
        const own = 1 + 0.07 * Math.sin(time * 0.9 + u.ph) + 0.05 * Math.sin(time * 2.3 + u.ph * 1.7);
        const hic = Math.max(0, Math.sin(time * 0.31 + u.ph * 3.1)) ** 24;
        let wave = 0;
        if (this.surgeT !== undefined) { const d = this.surgeT - u.rank * this.surgeSpread; wave = Math.exp(-d * d * 1.4); }
        u.thr = global * own * (1 - 0.35 * hic) * (1 + 0.75 * wave); u.len = 1 + 0.25 * wave; u.turb = 0.2 + 0.5 * hic + 0.25 * surge + 0.6 * wave; u.heat = 1;
      }
      STATE.set([u.thr, u.len, u.turb, u.heat], u.e.idx * 4);
      sum += u.thr;
    }
    STATE.set([global, 1, 0.2, 1], SHIP_SLOT * 4);
    ENGINE.uState.value.needsUpdate = true;
    this.mean = sum / this.units.length;
    // 喷口光场整体随平均推力涨落（照亮冰面 / 云层 / 周围机械）
    LIGHT.uEngColor.value.setRGB(0.32, 0.62, 1.0).multiplyScalar(5.0 * Math.min(this.mean, 1.5));
  }
}

/** 生成全部附加特效；返回按图层归组的对象，便于跟随图层开关 */
export function buildEngineFX(manifest, quality = 1) {
  const E = collectEngines(manifest);
  const out = { '03_PLANETARY_ENGINES': [], '04_EQUATORIAL_ENGINES': [], '07_SPACESHIPS': [] };
  const heat = [];
  if (E.main.length) {
    out['03_PLANETARY_ENGINES'].push(
      beams(E.main, 6.5, 1.9, 0.12),
      glowPoints(E.main, 4.6, 1.5, [0.30, 0.62, 1.0]),
      particles(E.main, Math.round(320 * quality), 2.4, 0.20));
    heat.push(heatPoints(E.main));
  }
  if (E.eq.length) {
    out['04_EQUATORIAL_ENGINES'].push(
      beams(E.eq, 4.0, 1.6, 0.09),
      glowPoints(E.eq, 5.0, 1.3, [0.30, 0.62, 1.0]),
      particles(E.eq, Math.round(80 * quality), 2.0, 0.26));
  }
  if (E.ships.length) {
    out['07_SPACESHIPS'].push(
      glowPoints(E.ships, 3.2, 1.1, [0.35, 0.68, 1.0], true),
      beams(E.ships, 3.0, 1.0, 0.06, true));
  }
  const lights = [
    ...E.main.map((e) => ({ pos: e.base.clone().addScaledVector(e.dir, 1.6), range: 12, layer: e.layer })),
    ...E.eq.map((e) => ({ pos: e.base.clone().addScaledVector(e.dir, 0.8), range: 6, layer: e.layer })),
  ];
  const system = new EngineSystem(E);
  return { groups: out, lights, engines: E, system, heat, applyLights: (on) => setEngineLights(lights.filter((l) => on(l.layer))) };
}
