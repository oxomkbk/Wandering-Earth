/* 世界扩建：原模型之外的程序化内容，统一沿用场景灯光（patchStandard）与工业配色。
     深空幕布     四片巨型体积星云，放在 1500–2600 BU 外，镜头移动时与近景产生真实视差
     小行星带     绕地球的倾斜碎石环 + 碎裂月球周围的密集碎块（实例化，整体缓慢公转）
     轨道设施     太阳能集热阵列 ×3、货运船坞环 ×1、通信中继 ×2（各自缓慢自转）
     太空交通     货运舰 / 工程艇沿贝塞尔航线往返于空间站、电梯、舰队与地表（实例化 + 尾灯）
     电梯轿厢     沿真实缆索上下行的轿厢与导引灯
   全部在主循环里由一个 update(time) 驱动，没有独立的动画循环。 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIGHT, patchStandard } from './lighting.js';
import { ENGINE } from './engines.js';
import { makeNebulaMaterial } from './space.js';

let _s = 20261;
const rnd = () => { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 4294967296; };
const rr = (a, b) => a + (b - a) * rnd();

export function stdMat(opt = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.42, envMapIntensity: 1.0, ...opt });
  m.onBeforeCompile = patchStandard;
  return m;
}
/** 给几何体整体上色（顶点色），便于多部件合并成一次绘制 */
export function tint(g, r, gg, b) {
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([r, gg, b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g.index ? g.toNonIndexed() : g;
}
export const box = (w, h, d, x, y, z, col) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), ...col);
export const cyl = (r0, r1, h, x, y, z, col, rot) => {
  const g = new THREE.CylinderGeometry(r0, r1, h, 14);
  if (rot === 'x') g.rotateZ(Math.PI / 2); else if (rot === 'z') g.rotateX(Math.PI / 2);
  return tint(g.translate(x, y, z), ...col);
};
export const STEEL = [0.22, 0.26, 0.30], TITAN = [0.46, 0.52, 0.56], DARK = [0.06, 0.07, 0.09], ORANGE = [0.62, 0.16, 0.04], PV = [0.02, 0.05, 0.16], WHITE = [0.6, 0.64, 0.66];

/* ---------------------------------------------------------------- 深空幕布 */
function backdrops(steps) {
  const defs = [
    { c: [1500, 500, 1300], r: [1100, 520, 640], ax: [0.6, 0.2, 0.77], look: { a: [0.07, 0.03, 0.22], b: [0.30, 0.06, 0.26], c: [0.95, 0.55, 0.85], gain: 0.75, cut: 0.30, freq: 1.5, absorb: 0.6 } },
    { c: [600, -1500, 1700], r: [1200, 480, 700], ax: [0.2, -0.5, 0.84], look: { a: [0.22, 0.10, 0.02], b: [0.50, 0.26, 0.07], c: [1.0, 0.80, 0.50], gain: 0.70, cut: 0.31, freq: 1.4, absorb: 0.8 } },
    { c: [-2200, 900, 700], r: [1000, 560, 600], ax: [-0.8, 0.3, 0.5], look: { a: [0.01, 0.10, 0.16], b: [0.04, 0.30, 0.38], c: [0.60, 0.95, 1.0], gain: 0.70, cut: 0.31, freq: 1.6, absorb: 0.6 } },
    { c: [-1000, -350, -2300], r: [1300, 520, 700], ax: [0.9, 0.1, -0.4], look: { a: [0.05, 0.04, 0.26], b: [0.22, 0.08, 0.36], c: [0.80, 0.60, 1.0], gain: 0.70, cut: 0.30, freq: 1.7, absorb: 0.6 } },
    { c: [-2300, -700, -700], r: [1100, 460, 640], ax: [-0.4, 0.2, 0.9], look: { a: [0.02, 0.10, 0.14], b: [0.06, 0.28, 0.30], c: [0.70, 1.0, 0.95], gain: 0.60, cut: 0.32, freq: 1.5, absorb: 0.6 } },
    { c: [1300, 300, -2000], r: [1000, 420, 560], ax: [0.5, 0.1, -0.86], look: { a: [0.20, 0.02, 0.03], b: [0.42, 0.08, 0.07], c: [1.0, 0.55, 0.40], gain: 0.65, cut: 0.32, freq: 1.5, absorb: 0.85 } },
  ];
  return defs.map((d, i) => {
    const a0 = new THREE.Vector3(...d.ax).normalize();
    const a1 = new THREE.Vector3(0, 1, 0).cross(a0).normalize(), a2 = a0.clone().cross(a1);
    const ell = { c: d.c, axes: [a0.toArray(), a1.toArray(), a2.toArray()], radii: d.r };
    const mat = makeNebulaMaterial('Backdrop_' + i, ell, steps, d.look);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat);
    const M = new THREE.Matrix4().makeBasis(a0.clone().multiplyScalar(d.r[0]), a1.clone().multiplyScalar(d.r[1]), a2.clone().multiplyScalar(d.r[2])).setPosition(...d.c);
    mesh.matrixAutoUpdate = false; mesh.matrix.copy(M); mesh.matrixWorld.copy(M);
    mesh.frustumCulled = false; mesh.renderOrder = -700; mesh.name = 'DeepSpace_Backdrop_' + i;
    return mesh;
  });
}

/* ---------------------------------------------------------------- 小行星 */
export function rockGeometry(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  const k = [rr(1.5, 2.6), rr(1.5, 2.6), rr(1.5, 2.6)], sq = [rr(0.6, 1), rr(0.6, 1), rr(0.6, 1)];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * k[0] + seed) * Math.cos(v.y * k[1] + seed * 1.7) + 0.5 * Math.sin(v.z * k[2] * 2.1 + seed * 0.3) + 0.35 * Math.sin((v.x + v.y) * 5.0 + seed);
    v.multiplyScalar(1 + 0.24 * n);
    p.setXYZ(i, v.x * sq[0], v.y * sq[1], v.z * sq[2]);
  }
  g.computeVertexNormals();
  return tint(g, 1, 1, 1);
}

function asteroids(count, lunar) {
  const group = new THREE.Group();
  group.name = 'AsteroidField';
  const mat = stdMat({ vertexColors: false, color: 0x4a4744, metalness: 0.05, roughness: 0.95, flatShading: true });
  const belt = new THREE.Group();
  // 倾斜的碎石环：半径 150–235，厚度随半径变化；整体绕环轴极慢公转
  belt.rotation.set(0.42, 0, -0.30);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let k = 0; k < 3; k++) {
    const n = Math.round(count / 3);
    const mesh = new THREE.InstancedMesh(rockGeometry(k * 3.7, k === 0 ? 2 : 1), mat, n);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, r = 150 + 85 * Math.pow(rnd(), 0.7);
      // 成团：角向上叠一个低频密度
      const clump = 0.5 + 0.5 * Math.sin(a * 5 + 1.3);
      if (rnd() > 0.35 + 0.65 * clump) { i--; continue; }
      p.set(Math.cos(a) * r, (rnd() - 0.5) * (6 + 0.06 * r) * (rnd() < 0.1 ? 3 : 1), Math.sin(a) * r);
      const sz = Math.pow(rnd(), 5) * 3.4 + 0.18;
      e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
      mesh.setMatrixAt(i, m.compose(p, q.setFromEuler(e), s.setScalar(sz)));
    }
    mesh.frustumCulled = false;
    belt.add(mesh);
  }
  group.add(belt);
  // 碎裂月球周围的碎块云
  if (lunar) {
    const n = Math.round(count * 0.35);
    const mesh = new THREE.InstancedMesh(rockGeometry(9.1, 1), mat, n);
    for (let i = 0; i < n; i++) {
      // 碎块云收拢在碎裂月面周围，不侵入电梯与空间站的空域
      const d = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize().multiplyScalar(13 + 20 * Math.pow(rnd(), 0.7));
      p.set(43, -30, -62).add(d);
      e.set(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28);
      mesh.setMatrixAt(i, m.compose(p, q.setFromEuler(e), s.setScalar(Math.pow(rnd(), 4) * 1.4 + 0.08)));
    }
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  group.userData.update = (t) => { belt.rotation.y = t * 0.0035; };
  return group;
}

/* ---------------------------------------------------------------- 轨道设施 */
function collectorGeometry() {
  const parts = [cyl(0.5, 0.5, 9, 0, 0, 0, TITAN, 'x'), cyl(0.9, 0.9, 1.6, 0, 0, 0, STEEL), box(1.4, 1.0, 1.4, 0, 1.2, 0, WHITE)];
  // 两翼各四块光伏板 + 桁架
  for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
    const x = sx * (2.2 + i * 1.75);
    parts.push(box(1.5, 0.06, 6.4, x, 0, 0, PV), box(0.08, 0.14, 6.6, x, 0.08, 0, STEEL));
  }
  // 聚能镜面
  parts.push(tint(new THREE.CylinderGeometry(2.6, 0.3, 1.1, 20, 1, true).translate(0, 2.4, 0), ...TITAN), box(0.2, 2.2, 0.2, 0, 3.4, 0, ORANGE));
  return mergeGeometries(parts);
}
function dockGeometry() {
  const parts = [tint(new THREE.TorusGeometry(5, 0.45, 8, 40).rotateX(Math.PI / 2), ...STEEL), cyl(1.1, 1.1, 3.2, 0, 0, 0, TITAN), cyl(0.5, 0.5, 6, 0, 3, 0, WHITE)];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2, g = new THREE.BoxGeometry(5, 0.22, 0.22).translate(2.5, 0, 0).rotateY(a);
    parts.push(tint(g, ...TITAN));
    // 环外侧的集装箱堆栈
    for (let k = 0; k < 3; k++) {
      const cg = new THREE.BoxGeometry(1.5, 0.7, 0.7).translate(6.1, (k - 1) * 0.8, 0).rotateY(a + 0.26);
      parts.push(tint(cg, ...(k === 1 ? ORANGE : (i % 2 ? WHITE : DARK))));
    }
  }
  return mergeGeometries(parts);
}
function relayGeometry() {
  const parts = [cyl(0.35, 0.35, 5, 0, 0, 0, STEEL), box(1.2, 1.2, 1.2, 0, 0, 0, WHITE)];
  parts.push(tint(new THREE.SphereGeometry(2.2, 20, 10, 0, Math.PI * 2, 0, 0.9).rotateX(Math.PI).translate(0, 4.6, 0), ...TITAN));
  parts.push(box(4.4, 0.05, 1.6, 3.2, -1.4, 0, PV), box(4.4, 0.05, 1.6, -3.2, -1.4, 0, PV), cyl(0.06, 0.06, 4, 0, -4.2, 0, ORANGE));
  return mergeGeometries(parts);
}

function platforms(T) {
  const group = new THREE.Group();
  group.name = 'OrbitalPlatforms';
  const mat = stdMat();
  const items = [];
  const collectors = [], docks = [];
  const add = (geo, pos, scale, spin, tilt) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(pos); m.scale.setScalar(scale);
    m.lookAt(0, 0, 0); m.rotateX(tilt);
    group.add(m);
    const it = { m, spin, r: scale * 7, q0: m.quaternion.clone() };
    items.push(it);
    return it;
  };
  const cg = collectorGeometry(), dg = dockGeometry(), rg = relayGeometry();
  // 集热阵列：布在向阳一侧的高轨，镜面朝向太阳
  const sun = LIGHT.uSunDir.value;
  for (const [ax, ang, r] of [[new THREE.Vector3(0, 1, 0), 0.75, 74], [new THREE.Vector3(0.3, 1, 0), -0.9, 82], [new THREE.Vector3(1, 0.2, 0), 0.8, 70]]) {
    collectors.push(add(cg, sun.clone().applyAxisAngle(ax.normalize(), ang).multiplyScalar(r), 1.5, 0.0, Math.PI / 2));
  }
  // 货运船坞：紧邻电梯顶端平台（真实坐标），是电梯货物的转运点
  if (T.elevator) {
    const top = T.elevator.top, out = top.clone().normalize();
    docks.push(add(dg, top.clone().addScaledVector(out, 44).add(new THREE.Vector3(14, -18, 30)), 0.9, 0.05, 0.5));
  }
  if (T.station) docks.push(add(dg, T.station.c.clone().add(new THREE.Vector3(26, 22, -22)), 0.9, -0.04, 0.9));
  add(rg, new THREE.Vector3(-30, 62, 58), 1.3, 0.02, Math.PI / 2);
  add(rg, new THREE.Vector3(58, -52, 50), 1.3, -0.02, Math.PI / 2);
  // 信标灯
  const n = items.length, pos = new Float32Array(n * 6), ph = new Float32Array(n * 2);
  items.forEach((it, i) => {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(it.m.quaternion);
    for (let k = 0; k < 2; k++) { const p = it.m.position.clone().addScaledVector(up, (k ? -1 : 1) * it.r * 0.55); pos.set([p.x, p.y, p.z], (i * 2 + k) * 3); ph[i * 2 + k] = rnd(); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const beacons = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx },
    vertexShader: `attribute float aPh; uniform float uTime, uPx; varying float vI; varying float vC;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float px = 0.5 * uPx / max(-mv.z, 0.2); gl_PointSize = clamp(px, 2.0, 22.0);
        float t = fract(uTime * 0.7 + aPh); vI = (0.15 + 2.2 * smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.08, 0.2, t))) * clamp(px / 2.0, 0.3, 1.0); vC = step(0.5, aPh); }`,
    fragmentShader: `varying float vI; varying float vC;
      void main(){ vec2 q = gl_PointCoord - 0.5; gl_FragColor = vec4(mix(vec3(1.0, 0.25, 0.08), vec3(0.4, 0.8, 1.0), vC) * exp(-dot(q, q) * 18.0) * vI * 4.0, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  beacons.frustumCulled = false; beacons.renderOrder = 15;
  group.add(beacons);
  // 集热阵列跟踪恒星：缓慢的摆动 + 「重新对准」事件时的大幅转动
  let realignT = -1e9;
  const _q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
  group.userData.realign = (t) => { realignT = t; };
  group.userData.update = (t, dt) => {
    for (const it of items) if (it.spin) it.m.rotateY(it.spin * dt);
    const k = THREE.MathUtils.clamp((t - realignT) / 22, 0, 1), e = k * k * (3 - 2 * k);
    collectors.forEach((it, i) => {
      const a = 0.32 * Math.sin(t * 0.045 + i * 2.1) + Math.sin(e * Math.PI) * 1.1;
      it.m.quaternion.copy(it.q0).multiply(_q.setFromAxisAngle(Y, a));
    });
  };
  group.userData.collectors = collectors.map((it) => it.m);
  group.userData.docks = docks.map((it) => it.m);
  group.userData.obstacles = items.map((it) => ({ c: it.m.position.clone(), r: it.r * 1.2, name: 'platform' }));
  return group;
}

/* ---------------------------------------------------------------- 太空交通 */
export function freighterGeometry() {
  const parts = [box(0.5, 0.42, 2.6, 0, 0, 0, TITAN), box(0.7, 0.5, 0.7, 0, 0.05, 1.2, WHITE), box(0.34, 0.2, 0.5, 0, 0.3, 1.25, DARK)];
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) parts.push(box(0.36, 0.36, 0.5, sx * 0.44, 0, -0.9 + i * 0.56, (i + (sx > 0 ? 1 : 0)) % 3 === 0 ? ORANGE : (i % 2 ? STEEL : DARK)));
  parts.push(cyl(0.2, 0.26, 0.5, 0.2, 0, -1.5, DARK, 'z'), cyl(0.2, 0.26, 0.5, -0.2, 0, -1.5, DARK, 'z'));
  return mergeGeometries(parts);
}
export function tugGeometry() {
  return mergeGeometries([box(0.5, 0.4, 0.9, 0, 0, 0, ORANGE), box(0.3, 0.22, 0.34, 0, 0.26, 0.2, DARK), box(1.5, 0.04, 0.5, 0, 0.1, -0.2, PV),
    cyl(0.14, 0.2, 0.36, 0, 0, -0.6, DARK, 'z'), box(0.06, 0.06, 0.9, 0.3, -0.2, 0.4, STEEL), box(0.06, 0.06, 0.9, -0.3, -0.2, 0.4, STEEL)]);
}

function traffic(hubs, count) {
  const group = new THREE.Group();
  group.name = 'SpaceTraffic';
  const mat = stdMat({ metalness: 0.6, roughness: 0.45 });
  const nF = Math.round(count * 0.4), nT = count - nF;
  const fr = new THREE.InstancedMesh(freighterGeometry(), mat, nF), tg = new THREE.InstancedMesh(tugGeometry(), mat, nT);
  fr.frustumCulled = tg.frustumCulled = false;
  fr.instanceMatrix.setUsage(THREE.DynamicDrawUsage); tg.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(fr, tg);
  const ships = [];
  const jit = (v, k) => v.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(k));
  for (let i = 0; i < count; i++) {
    const big = i < nF;
    const ia = Math.floor(rnd() * hubs.length);
    let ib = Math.floor(rnd() * hubs.length);
    if (ib === ia) ib = (ia + 1) % hubs.length;
    const a = jit(hubs[ia].p, hubs[ia].r), b = jit(hubs[ib].p, hubs[ib].r);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const rad = Math.max(a.length(), b.length(), 46) * (1.05 + rnd() * 0.3);
    const c = (mid.lengthSq() < 1 ? new THREE.Vector3(0, 1, 0) : mid.clone().normalize()).multiplyScalar(rad * 1.25);
    const dist = a.distanceTo(b);
    ships.push({ a, b, c, big, slot: big ? i : i - nF, phase: rnd(), speed: (big ? 0.45 : 1.0) * (0.7 + rnd() * 0.6) / Math.max(40, dist), scale: big ? rr(0.45, 1.0) : rr(0.22, 0.45), roll: rnd() * 6.28 });
  }
  // 尾灯 + 航行灯
  const pos = new Float32Array(count * 3), dat = new Float32Array(count * 2);
  ships.forEach((s, i) => dat.set([s.scale, s.big ? 1 : 0], i * 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const glow = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime },
    vertexShader: `attribute vec2 aDat; uniform float uPx, uTime; varying float vI; varying float vBig;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float px = 0.9 * aDat.x * uPx / max(-mv.z, 0.2); gl_PointSize = clamp(px, 1.6, 60.0);
        vI = clamp(px / 1.6, 0.25, 1.0) * (0.85 + 0.15 * sin(uTime * 9.0 + aDat.x * 40.0)); vBig = aDat.y; }`,
    fragmentShader: `varying float vI; varying float vBig;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        gl_FragColor = vec4(mix(vec3(1.0, 0.62, 0.28), vec3(0.45, 0.78, 1.0), vBig) * (exp(-r2 * 20.0) * 3.0 + exp(-r2 * 4.0) * 0.3) * vI, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  glow.frustumCulled = false; glow.renderOrder = 15;
  group.add(glow);

  const m = new THREE.Matrix4(), p = new THREE.Vector3(), p2 = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), look = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);
  const bez = (out, s, f) => { const k = 1 - f; return out.set(0, 0, 0).addScaledVector(s.a, k * k).addScaledVector(s.c, 2 * k * f).addScaledVector(s.b, f * f); };
  group.userData.update = (t) => {
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      // 往返航线，两端平滑减速进港
      let f = (s.phase + t * s.speed) % 2; const back = f > 1; if (back) f = 2 - f;
      f = f * f * (3 - 2 * f);
      bez(p, s, f); bez(p2, s, Math.min(1, Math.max(0, f + (back ? -0.004 : 0.004))));
      if (p2.distanceToSquared(p) < 1e-10) p2.copy(p).addScaledVector(s.b.clone().sub(s.a).normalize(), back ? -1 : 1);
      look.lookAt(p2, p, up);                    // 船头（+Z）朝向前进方向
      q.setFromRotationMatrix(look);
      m.compose(p, q, sc.setScalar(s.scale));
      (s.big ? fr : tg).setMatrixAt(s.slot, m);
      // 尾灯在船尾
      p2.sub(p).normalize();
      pos[i * 3] = p.x - p2.x * 1.5 * s.scale; pos[i * 3 + 1] = p.y - p2.y * 1.5 * s.scale; pos[i * 3 + 2] = p.z - p2.z * 1.5 * s.scale;
    }
    fr.instanceMatrix.needsUpdate = tg.instanceMatrix.needsUpdate = true;
    g.attributes.position.needsUpdate = true;
  };
  return group;
}

/* ---------------------------------------------------------------- 电梯轿厢 */
function elevatorTraffic(el) {
  const group = new THREE.Group();
  group.name = 'ElevatorClimbers';
  const base = el.base.clone(), top = el.top.clone();
  const axis = top.clone().sub(base), len = axis.length();
  axis.normalize();
  const side = axis.clone().cross(new THREE.Vector3(0, 1, 0)).normalize(), side2 = axis.clone().cross(side);
  const geo = mergeGeometries([box(0.5, 1.1, 0.5, 0, 0, 0, WHITE), box(0.56, 0.16, 0.56, 0, 0.3, 0, ORANGE), box(0.6, 0.08, 0.6, 0, -0.5, 0, DARK), box(0.2, 0.5, 0.62, 0, 0, 0, DARK)]);
  const N = 10;
  const cars = new THREE.InstancedMesh(geo, stdMat({ metalness: 0.5, roughness: 0.4 }), N);
  cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage); cars.frustumCulled = false;
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  const lane = Array.from({ length: N }, (_, i) => ({ ph: i / N + rnd() * 0.04, dir: i % 2 ? 1 : -1, off: side.clone().multiplyScalar((i % 2 ? 1 : -1) * 1.1).addScaledVector(side2, (i % 4 < 2 ? 1 : -1) * 0.9) }));
  // 轿厢灯 + 沿缆索的跑马导引灯
  const NL = 120, pos = new Float32Array((N + NL) * 3), dat = new Float32Array((N + NL) * 2);
  for (let i = 0; i < NL; i++) {
    const k = i / (NL - 1), p = base.clone().addScaledVector(axis, len * k).addScaledVector(i % 2 ? side : side2, (i % 4 < 2 ? 1 : -1) * 1.5);
    pos.set([p.x, p.y, p.z], (N + i) * 3); dat.set([k, 0], (N + i) * 2);
  }
  for (let i = 0; i < N; i++) dat.set([0, 1], i * 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const lights = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime },
    vertexShader: `attribute vec2 aDat; uniform float uPx, uTime; varying float vI; varying float vCar;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float px = (aDat.y > 0.5 ? 0.9 : 0.35) * uPx / max(-mv.z, 0.2); gl_PointSize = clamp(px, 1.5, 40.0);
        // 导引灯：一串向上奔跑的光脉冲
        float run = pow(0.5 + 0.5 * sin(aDat.x * 60.0 - uTime * 3.5), 8.0);
        vI = clamp(px / 1.5, 0.2, 1.0) * (aDat.y > 0.5 ? 2.2 : 0.25 + 1.6 * run); vCar = aDat.y; }`,
    fragmentShader: `varying float vI; varying float vCar;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        gl_FragColor = vec4(mix(vec3(0.35, 0.80, 1.0), vec3(1.0, 0.72, 0.36), vCar) * exp(-r2 * 9.0) * vI * 1.6, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  lights.frustumCulled = false; lights.renderOrder = 15;
  group.add(cars, lights);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
  group.userData.update = (t) => {
    for (let i = 0; i < N; i++) {
      const L = lane[i];
      let f = (L.ph + t * 0.012 * L.dir) % 1; if (f < 0) f += 1;
      // 两端停靠减速
      const e = f * f * (3 - 2 * f);
      p.copy(base).addScaledVector(axis, len * (0.04 + 0.92 * e)).add(L.off);
      cars.setMatrixAt(i, m.compose(p, q, s));
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
    }
    cars.instanceMatrix.needsUpdate = true; g.attributes.position.needsUpdate = true;
  };
  return group;
}

/** 组装全部扩建内容。返回 { layers: {图层名: [对象]}, update(time, dt), obstacles } */
export function buildWorld({ targets, hubs, quality = 1, nebulaSteps = 10 }) {
  const L = { '01_SPACE_ENVIRONMENT': [], '05_SPACE_ELEVATOR': [], '08_SPACE_INFRASTRUCTURE': [] };
  const updaters = [];
  const reg = (layer, o) => { L[layer].push(o); if (o.userData.update) updaters.push(o.userData.update); return o; };
  const nebs = backdrops(Math.max(6, Math.round(nebulaSteps * 0.5)));
  nebs.forEach((n) => reg('01_SPACE_ENVIRONMENT', n));
  reg('01_SPACE_ENVIRONMENT', asteroids(Math.round(1500 * quality), targets.lunar));
  const plat = reg('08_SPACE_INFRASTRUCTURE', platforms(targets));
  reg('08_SPACE_INFRASTRUCTURE', traffic(hubs, Math.round(150 * Math.max(0.5, quality))));
  if (targets.elevator) reg('05_SPACE_ELEVATOR', elevatorTraffic(targets.elevator));
  return {
    layers: L, nebulae: nebs.map((n) => n.material), obstacles: plat.userData.obstacles,
    collectors: plat.userData.collectors, docks: plat.userData.docks, realign: plat.userData.realign,
    update(t, dt) { for (const u of updaters) u(t, dt); },
  };
}
