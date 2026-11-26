/* 运转中的工业：让巨构「在工作」的常驻活动层（全部 GPU 驱动或实例化，主循环里一个 update）
     维护无人机   绕发动机喷口、空间站、电梯顶端、月面、地下城入口、旗舰巡逻的小型工程艇
     焊接火花     取自真实船体表面（顶点 + 法线）的施工点，阵发式电弧闪光与飞溅的火星
     施工机械臂   方舟船坞（机位 16 视线上的真实船体表面）上两台三关节机械臂，臂端带焊接电弧
     赤道能量环   沿 12 台转向发动机所在的真实轨道平面流动的能量脉冲列
     无线输能     集热阵列向地表接收站发射的能量束，脉冲自上而下传送，落点有接收站辉光 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIGHT } from './lighting.js';
import { ENGINE } from './engines.js';
import { stdMat, tugGeometry, box, cyl, STEEL, TITAN, DARK, ORANGE, WHITE } from './world.js';

let _s = 7351;
const rnd = () => { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 4294967296; };
const V3 = () => new THREE.Vector3();

/* 从某图层的分块里采样真实表面点（世界坐标 + 法线） */
function sampleSurface(hull, layerName, n, filter) {
  const L = hull.layers.get(layerName);
  if (!L) return [];
  const out = [], p = V3(), nn = V3();
  let guard = 0;
  while (out.length < n && guard++ < n * 400) {
    const c = L.chunks[Math.floor(rnd() * L.chunks.length)];
    const g = c.geo[2] || c.geo[1] || c.geo[3] || c.geo[0];
    if (!g) continue;
    const pa = g.attributes.position, na = g.attributes.normal, i = Math.floor(rnd() * pa.count);
    const h = c.mesh.scale.x;
    p.set(pa.getX(i), pa.getY(i), pa.getZ(i)).multiplyScalar(h).add(c.mesh.position);
    nn.set(na.getX(i), na.getY(i), na.getZ(i));
    if (nn.lengthSq() < 0.25) continue;
    nn.normalize();
    if (filter && !filter(p, nn)) continue;
    out.push({ p: p.clone(), n: nn.clone() });
  }
  return out;
}

/* ---------------------------------------------------------------- 维护无人机 */
function drones(anchors) {
  const list = [];
  for (const a of anchors) for (let i = 0; i < a.n; i++) list.push({ ...a, ph: rnd() * Math.PI * 2, sp: a.speed * (0.7 + rnd() * 0.6) * (rnd() < 0.5 ? -1 : 1), rr: a.r * (0.8 + rnd() * 0.4), bob: rnd() * 6.28, tilt: (rnd() - 0.5) * 0.6 });
  const n = list.length;
  const mesh = new THREE.InstancedMesh(tugGeometry(), stdMat({ metalness: 0.55, roughness: 0.45 }), n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false;
  const pos = new Float32Array(n * 3), dat = new Float32Array(n * 2);
  list.forEach((d, i) => dat.set([d.scale, rnd()], i * 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const lights = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime },
    vertexShader: `attribute vec2 aDat; uniform float uPx, uTime; varying float vI; varying float vC;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float px = 2.2 * aDat.x * uPx / max(-mv.z, 0.05); gl_PointSize = clamp(px, 1.5, 30.0);
        float t = fract(uTime * 1.1 + aDat.y * 7.0);
        vI = (0.25 + 2.6 * step(t, 0.08)) * clamp(px / 1.5, 0.25, 1.0); vC = step(0.5, aDat.y); }`,
    fragmentShader: `varying float vI; varying float vC;
      void main(){ vec2 q = gl_PointCoord - 0.5; gl_FragColor = vec4(mix(vec3(1.0, 0.55, 0.15), vec3(0.45, 1.0, 0.6), vC) * exp(-dot(q, q) * 22.0) * vI * 2.4, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  lights.frustumCulled = false; lights.renderOrder = 15;
  const group = new THREE.Group(); group.name = 'MaintenanceDrones';
  group.add(mesh, lights);
  const m = new THREE.Matrix4(), p = V3(), p2 = V3(), q = new THREE.Quaternion(), s = V3(), look = new THREE.Matrix4(), u = V3(), w = V3();
  const at = (out, d, t) => {
    const ax = d.axis;
    u.set(1, 0, 0); if (Math.abs(ax.x) > 0.9) u.set(0, 1, 0);
    u.cross(ax).normalize(); w.copy(ax).cross(u);
    const a = d.ph + t * d.sp / d.rr;
    // 绕锚点的椭圆巡航 + 沿轴向缓慢上下（像在逐层检修）
    return out.copy(d.c).addScaledVector(u, Math.cos(a) * d.rr).addScaledVector(w, Math.sin(a) * d.rr * (1 + d.tilt))
      .addScaledVector(ax, Math.sin(t * 0.21 + d.bob) * d.r * 0.35 + d.lift);
  };
  group.userData.update = (t) => {
    for (let i = 0; i < n; i++) {
      const d = list[i];
      at(p, d, t); at(p2, d, t + 0.25);
      look.lookAt(p2, p, d.axis);
      q.setFromRotationMatrix(look);
      mesh.setMatrixAt(i, m.compose(p, q, s.setScalar(d.scale)));
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    }
    mesh.instanceMatrix.needsUpdate = true; g.attributes.position.needsUpdate = true;
  };
  return group;
}

/* ---------------------------------------------------------------- 焊接火花 */
const SPARKS_PER_SITE = 14;
function sparks(sites, dynamicSites = []) {
  const all = [...sites, ...dynamicSites];
  const n = all.length * SPARKS_PER_SITE;
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3), C = new Float32Array(n * 4);
  all.forEach((s, i) => {
    const per = 3 + rnd() * 7, ph = rnd(), duty = 0.25 + rnd() * 0.35;
    for (let k = 0; k < SPARKS_PER_SITE; k++) {
      const j = i * SPARKS_PER_SITE + k;
      A.set([s.p.x, s.p.y, s.p.z], j * 3); B.set([s.n.x, s.n.y, s.n.z], j * 3);
      C.set([per, ph, duty, k + (s.dyn !== undefined ? 100 + s.dyn * 16 : 0)], j * 4);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(A, 3));
  g.setAttribute('aN', new THREE.BufferAttribute(B, 3));
  g.setAttribute('aC', new THREE.BufferAttribute(C, 4));
  const tips = [V3(), V3()];
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime, uTip: { value: tips }, uTipN: { value: [V3().set(0, 1, 0), V3().set(0, 1, 0)] }, uTipOn: { value: [1, 1] } },
    vertexShader: /* glsl */`
      attribute vec3 aN; attribute vec4 aC; uniform float uPx, uTime; uniform vec3 uTip[2]; uniform vec3 uTipN[2]; uniform float uTipOn[2];
      varying float vI; varying float vHot;
      float h1(float x){ return fract(sin(x * 91.17) * 43758.5453); }
      void main(){
        vec3 site = position, nrm = aN; float k = aC.w, on = 1.0;
        if (k >= 100.0) { int di = int((k - 100.0) / 16.0); k = mod(k - 100.0, 16.0); site = uTip[di]; nrm = uTipN[di]; on = uTipOn[di]; }
        float cyc = fract(uTime / aC.x + aC.y);
        float arc = step(cyc, aC.z) * on;
        // 电弧本身也有亚秒级的断续
        arc *= step(0.25, fract(sin(floor(uTime * 9.0 + aC.y * 50.0) * 12.9898) * 43758.5453));
        float life = fract(uTime * (1.6 + h1(k + aC.y) * 0.8) + h1(k * 3.1 + aC.y));
        vec3 r = normalize(vec3(h1(k + floor(uTime * 1.7)) - 0.5, h1(k * 1.7 + 3.0 + floor(uTime * 1.7)) - 0.5, h1(k * 2.3 + 7.0 + floor(uTime * 1.7)) - 0.5) + vec3(1e-3));
        vec3 dir = normalize(nrm * 0.9 + r);
        float core = k < 0.5 ? 1.0 : 0.0;
        vec3 p = site + nrm * 0.35 + (1.0 - core) * dir * life * 1.8;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = (core > 0.5 ? 0.9 : 0.10) * uPx / max(-mv.z, 0.05);
        gl_PointSize = clamp(px, 1.2, core > 0.5 ? 34.0 : 5.0);
        vI = arc * clamp(px / 1.2, 0.15, 1.0) * (core > 0.5 ? 3.5 * (0.6 + 0.4 * h1(floor(uTime * 30.0) + aC.y)) : 1.6 * (1.0 - life));
        vHot = core;
      }`,
    fragmentShader: `varying float vI; varying float vHot;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        vec3 c = mix(vec3(1.0, 0.62, 0.22), vec3(0.62, 0.84, 1.0), vHot);
        // 电弧：极小的白核 + 冷蓝光晕；火星：暖橙小点
        float I = vHot > 0.5 ? exp(-r2 * 40.0) * 3.0 + exp(-r2 * 6.0) * 0.35 : exp(-r2 * 7.0);
        gl_FragColor = vec4(mix(c, vec3(1.0), vHot * exp(-r2 * 60.0)) * I * vI, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false; pts.renderOrder = 16; pts.name = 'WeldingSparks';
  pts.userData.tips = tips; pts.userData.uniforms = mat.uniforms;
  return pts;
}

/* ---------------------------------------------------------------- 施工机械臂 */
function arm(site) {
  const root = new THREE.Group();
  const mat = stdMat({ metalness: 0.6, roughness: 0.4 });
  const base = new THREE.Mesh(mergeGeometries([cyl(0.9, 1.1, 0.6, 0, 0.3, 0, DARK), cyl(0.55, 0.55, 0.9, 0, 0.9, 0, STEEL)]), mat);
  const yaw = new THREE.Group(); yaw.position.y = 1.2;
  const seg1 = new THREE.Group();
  seg1.add(new THREE.Mesh(mergeGeometries([cyl(0.45, 0.45, 0.9, 0, 0, 0, TITAN, 'x'), box(0.5, 4.2, 0.5, 0, 2.1, 0, ORANGE), box(0.56, 0.5, 0.56, 0, 1.0, 0, DARK)]), mat));
  const seg2 = new THREE.Group(); seg2.position.y = 4.2;
  seg2.add(new THREE.Mesh(mergeGeometries([cyl(0.36, 0.36, 0.8, 0, 0, 0, TITAN, 'x'), box(0.36, 3.4, 0.36, 0, 1.7, 0, WHITE), box(0.42, 0.4, 0.42, 0, 2.6, 0, ORANGE)]), mat));
  const head = new THREE.Group(); head.position.y = 3.4;
  head.add(new THREE.Mesh(mergeGeometries([cyl(0.3, 0.3, 0.5, 0, 0, 0, DARK, 'x'), box(0.5, 0.8, 0.5, 0, 0.5, 0, STEEL), cyl(0.06, 0.16, 0.5, 0, 1.1, 0, DARK)]), mat));
  const tip = new THREE.Object3D(); tip.position.y = 1.4; head.add(tip);
  seg2.add(head); seg1.add(seg2); yaw.add(seg1); root.add(base, yaw);
  root.position.copy(site.p);
  root.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), site.n);
  root.scale.setScalar(0.85);
  const ph = rnd() * 10;
  const tw = V3(), tn = V3();
  root.userData.update = (t) => {
    // 慢速的作业循环：转向 → 俯身 → 焊接 → 抬起
    const c = t * 0.16 + ph;
    yaw.rotation.y = Math.sin(c * 0.6) * 1.3;
    seg1.rotation.z = 0.55 + Math.sin(c) * 0.32;
    seg2.rotation.z = 1.25 + Math.sin(c * 1.3 + 1.0) * 0.35;
    head.rotation.z = 0.6 + Math.sin(c * 2.1) * 0.25;
    root.updateMatrixWorld(true);
    tip.getWorldPosition(tw);
    tn.set(0, 1, 0).applyQuaternion(head.getWorldQuaternion(new THREE.Quaternion()));
    return { tip: tw, n: tn, weld: Math.sin(c) > -0.2 };
  };
  return root;
}

/* ---------------------------------------------------------------- 赤道能量环 */
function ringPulses(eq) {
  if (eq.length < 3) return null;
  const c = V3(); eq.forEach((e) => c.add(e.base)); c.divideScalar(eq.length);
  // 平面法线：取相邻喷口位置的叉积平均
  const nrm = V3();
  for (let i = 0; i < eq.length; i++) {
    const a = eq[i].base.clone().sub(c), b = eq[(i + 1) % eq.length].base.clone().sub(c);
    const x = a.cross(b); if (x.dot(nrm) < 0) x.negate(); nrm.add(x);
  }
  nrm.normalize();
  const R = eq.reduce((s, e) => s + e.base.distanceTo(c), 0) / eq.length + 0.6;
  const u = eq[0].base.clone().sub(c).projectOnPlane(nrm).normalize(), w = nrm.clone().cross(u);
  const TRAINS = 7, PER = 26, n = TRAINS * PER;
  const pos = new Float32Array(n * 3), dat = new Float32Array(n * 2);
  for (let i = 0; i < TRAINS; i++) for (let k = 0; k < PER; k++) dat.set([i / TRAINS + rnd() * 0.02, k / PER], (i * PER + k) * 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime, uC: { value: c }, uU: { value: u }, uW: { value: w }, uR: { value: R } },
    vertexShader: `attribute vec2 aDat; uniform float uPx, uTime, uR; uniform vec3 uC, uU, uW; varying float vI;
      void main(){
        float a = (aDat.x + uTime * 0.035) * 6.2831853 - aDat.y * 0.42;
        vec3 p = uC + (uU * cos(a) + uW * sin(a)) * uR;
        vec4 mv = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
        float px = 0.55 * uPx / max(-mv.z, 0.1); gl_PointSize = clamp(px, 1.5, 26.0);
        vI = pow(1.0 - aDat.y, 2.2) * clamp(px / 1.5, 0.3, 1.0) * 1.6;
      }`,
    fragmentShader: `varying float vI; void main(){ vec2 q = gl_PointCoord - 0.5; gl_FragColor = vec4(vec3(0.35, 0.85, 1.0) * exp(-dot(q, q) * 14.0) * vI, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pts.frustumCulled = false; pts.renderOrder = 14; pts.name = 'EquatorialEnergyRing';
  return pts;
}

/* ---------------------------------------------------------------- 无线输能 */
function powerBeams(collectors, planetR) {
  const n = collectors.length;
  if (!n) return null;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const a = new Float32Array(n * 3), b = new Float32Array(n * 4);
  collectors.forEach((m, i) => {
    const src = m.position.clone(), dst = src.clone().setLength(planetR + 0.3);
    a.set([src.x, src.y, src.z], i * 3); b.set([dst.x, dst.y, dst.z, rnd()], i * 4);
  });
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 3));
  g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
  g.instanceCount = n;
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uBoost: { value: 0 } },
    vertexShader: `attribute vec3 iA; attribute vec4 iB; varying vec2 vQ; varying float vSeed;
      void main(){
        vec3 P = mix(iA, iB.xyz, position.y), d = normalize(iB.xyz - iA);
        vec3 side = normalize(cross(d, P - cameraPosition));
        vec3 w = P + side * position.x * (0.35 + 0.25 * position.y);
        vQ = position.xy; vSeed = iB.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: `varying vec2 vQ; varying float vSeed; uniform float uTime, uBoost;
      void main(){
        vec2 Q = clamp(vQ, vec2(-1.0, 0.0), vec2(1.0));
        float prof = exp(-Q.x * Q.x * 5.0), core = exp(-Q.x * Q.x * 50.0);
        float pulse = pow(0.5 + 0.5 * sin(Q.y * 40.0 - uTime * 6.0 + vSeed * 20.0), 10.0);
        float ends = smoothstep(0.0, 0.04, Q.y) * smoothstep(1.0, 0.96, Q.y);
        float I = ends * (prof * 0.10 + core * (0.25 + 1.6 * pulse)) * (1.0 + 2.5 * uBoost);
        gl_FragColor = vec4(mix(vec3(1.0, 0.70, 0.35), vec3(1.0, 0.92, 0.75), core) * I, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false; mesh.renderOrder = 11; mesh.name = 'PowerBeams';
  return mesh;
}

/** 组装常驻活动层 */
export function buildActivity({ targets: T, engines: E, hull, world, quality = 1, cam16, cityPoint }) {
  const L = { '01_SPACE_ENVIRONMENT': [], '02_EARTH': [], '03_PLANETARY_ENGINES': [], '04_EQUATORIAL_ENGINES': [], '06_SPACE_STATION': [], '08_SPACE_INFRASTRUCTURE': [], '12_LUNAR_RESCUE': [] };
  const updaters = [];
  const k = Math.max(0.5, quality);

  /* 无人机锚点：全部基于真实结构的位置 */
  const anchors = [];
  const pickEng = E.main.filter((_, i) => i % 4 === 1);
  for (const e of pickEng) anchors.push({ c: e.base.clone().addScaledVector(e.dir, -0.4), r: e.radius * 3.4 + 1.4, axis: e.dir.clone(), speed: 0.9, n: 2, scale: 0.16, lift: 0.6, layer: '03_PLANETARY_ENGINES' });
  if (T.station) anchors.push({ c: T.station.c.clone(), r: 24, axis: new THREE.Vector3(0.2, 1, 0.1).normalize(), speed: 2.2, n: Math.round(7 * k), scale: 0.35, lift: 0, layer: '06_SPACE_STATION' });
  if (T.elevator) anchors.push({ c: T.elevator.top.clone(), r: 11, axis: T.elevator.top.clone().sub(T.elevator.base).normalize(), speed: 1.6, n: 3, scale: 0.3, lift: 0, layer: '08_SPACE_INFRASTRUCTURE' });
  anchors.push({ c: new THREE.Vector3(43, -30, -62), r: 22, axis: new THREE.Vector3(0.3, 1, -0.2).normalize(), speed: 1.8, n: Math.round(5 * k), scale: 0.35, lift: 0, layer: '12_LUNAR_RESCUE' });
  if (cityPoint) anchors.push({ c: cityPoint.clone().setLength(cityPoint.length() + 1.4), r: 3.2, axis: cityPoint.clone().normalize(), speed: 0.7, n: 5, scale: 0.09, lift: 0.4, layer: '02_EARTH' });
  for (const s of E.ships.filter((_, i) => i % 9 === 0).slice(0, 3)) anchors.push({ c: s.base.clone().addScaledVector(s.dir, -10), r: 12, axis: s.dir.clone(), speed: 1.5, n: 2, scale: 0.3, lift: 0, layer: '08_SPACE_INFRASTRUCTURE' });
  const byLayer = {};
  anchors.forEach((a) => (byLayer[a.layer] = byLayer[a.layer] || []).push(a));
  for (const [layer, list] of Object.entries(byLayer)) { const d = drones(list); L[layer].push(d); updaters.push(d.userData.update); }

  /* 施工点：空间站（偏向机位 16 的视线）/ 月面 / 发动机基座 / 电梯 */
  const sites = [
    ...sampleSurface(hull, '06_SPACE_STATION', Math.round(22 * k)),
    ...sampleSurface(hull, '12_LUNAR_RESCUE', 8),
    ...sampleSurface(hull, '03_PLANETARY_ENGINES', 12, (p, n) => p.length() < 31 && n.dot(p.clone().normalize()) > 0.3),
    ...sampleSurface(hull, '05_SPACE_ELEVATOR', 6),
  ];
  /* 机械臂：在机位 16 视线附近、朝向镜头的空间站表面上 */
  const arms = [];
  if (cam16 && T.station) {
    const cand = sampleSurface(hull, '06_SPACE_STATION', 600, (p, n) => {
      const toCam = cam16.pos.clone().sub(p), d = toCam.length();
      if (n.dot(toCam.normalize()) < 0.45 || d < 25 || d > 70) return false;
      const along = p.clone().sub(cam16.pos).dot(cam16.fwd);
      const perp = p.clone().sub(cam16.pos).addScaledVector(cam16.fwd, -along).length();
      return along > 0 && perp < along * 0.32;
    });
    cand.sort((a, b) => a.p.distanceTo(cam16.pos) - b.p.distanceTo(cam16.pos));
    for (const c of cand) {
      if (arms.length >= 2) break;
      if (arms.some((a) => a.position.distanceTo(c.p) < 7)) continue;
      const a = arm(c); arms.push(a); L['06_SPACE_STATION'].push(a);
    }
  }
  const spark = sparks(sites, arms.map((_, i) => ({ p: V3(), n: V3().set(0, 1, 0), dyn: i })));
  L['06_SPACE_STATION'].push(spark);
  updaters.push((t) => {
    arms.forEach((a, i) => {
      const r = a.userData.update(t);
      spark.userData.uniforms.uTip.value[i].copy(r.tip);
      spark.userData.uniforms.uTipN.value[i].copy(r.n);
      spark.userData.uniforms.uTipOn.value[i] = r.weld ? 1 : 0;
    });
  });

  const ring = ringPulses(E.eq);
  if (ring) L['04_EQUATORIAL_ENGINES'].push(ring);
  const beams = powerBeams(world.collectors || [], 27.0);
  if (beams) L['08_SPACE_INFRASTRUCTURE'].push(beams);

  return {
    layers: L, arms,
    boostPower: (v) => { if (beams) beams.material.uniforms.uBoost.value = v; },
    update(t, dt) { for (const u of updaters) u(t, dt); },
  };
}
