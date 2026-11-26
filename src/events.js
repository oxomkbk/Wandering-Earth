/* 环境事件导演：让宇宙「偶尔发生点什么」。
   每类事件有自己的冷却时间与权重；导演在 22–48 秒的不规则间隔里挑一个当前可发生、
   且与上一个不同的事件。巡游时随机事件让位给分镜里的定点事件（cue），避免抢镜。
     convoy   远处一支 9 艘重型运输舰的 V 字编队横穿星空
     flyby    一艘货运舰贴着镜头掠过（先检查航线不穿过任何结构）
     debris   一团碎石从镜头前缓缓漂过
     comet    彗星拖着背向太阳的长尾划过远处的星云
     flare    太阳耀斑：光球层爆亮、日冕增强、日冕物质抛射的激波环向外扩张，全场主光随之升高
     dock     重型货船驶向空间站船坞：减速 → 反推 → 停靠闪灯 → 解锁离港
     surge    推力增压波从阵列中心扫向边缘
     ignite   全阵列熄火后重新逐台点火
     realign  集热阵列整体转向重新对准恒星，输能束同步增强 */
import * as THREE from 'three';
import { LIGHT } from './lighting.js';
import { ENGINE } from './engines.js';
import { SUN } from './space.js';
import { stdMat, freighterGeometry, rockGeometry } from './world.js';

let _s = 99173;
const rnd = () => { _s = (_s * 1664525 + 1013904223) >>> 0; return _s / 4294967296; };
const smooth = (k) => k * k * (3 - 2 * k);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

/* 通用：一组带尾灯的运输舰实例 */
function shipGroup(n, scale, glowCol = [0.45, 0.78, 1.0]) {
  const mesh = new THREE.InstancedMesh(freighterGeometry(), stdMat({ metalness: 0.6, roughness: 0.42 }), n);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false;
  const pos = new Float32Array(n * 2 * 3), dat = new Float32Array(n * 2 * 2);
  for (let i = 0; i < n; i++) { dat.set([scale, 0], i * 4); dat.set([scale * 0.5, 1], i * 4 + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPx: ENGINE.uPx, uTime: LIGHT.uTime, uCol: { value: new THREE.Vector3(...glowCol) }, uThrust: { value: 1 }, uRetro: { value: 0 } },
    vertexShader: `attribute vec2 aDat; uniform float uPx, uTime, uThrust, uRetro; varying float vI; varying float vK;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
        float s = aDat.y > 0.5 ? uRetro : uThrust;
        float px = 1.6 * aDat.x * uPx / max(-mv.z, 0.05) * (0.4 + 0.6 * s); gl_PointSize = clamp(px, 1.5, 160.0);
        vI = s * clamp(px / 1.5, 0.25, 1.0) * (0.85 + 0.15 * sin(uTime * 23.0 + aDat.x * 50.0)); vK = aDat.y; }`,
    fragmentShader: `uniform vec3 uCol; varying float vI; varying float vK;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0;
        vec3 c = mix(uCol, vec3(1.0, 0.75, 0.45), vK);
        gl_FragColor = vec4(mix(c, vec3(1.0), exp(-r2 * 30.0)) * (exp(-r2 * 14.0) * 2.6 + exp(-r2 * 3.0) * 0.3) * vI, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Points(g, mat);
  glow.frustumCulled = false; glow.renderOrder = 15;
  const group = new THREE.Group();
  group.add(mesh, glow);
  group.visible = false;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), L = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), f = new THREE.Vector3();
  /** 放置第 i 艘：位置 p，朝向 fwd（船头） */
  group.userData.place = (i, p, fwd, sc = scale) => {
    L.lookAt(f.copy(p).add(fwd), p, Math.abs(fwd.y) > 0.95 ? f.set(1, 0, 0) : up);
    q.setFromRotationMatrix(L);
    mesh.setMatrixAt(i, m.compose(p, q, s.setScalar(sc)));
    pos[i * 6] = p.x - fwd.x * 1.6 * sc; pos[i * 6 + 1] = p.y - fwd.y * 1.6 * sc; pos[i * 6 + 2] = p.z - fwd.z * 1.6 * sc;
    pos[i * 6 + 3] = p.x + fwd.x * 1.5 * sc; pos[i * 6 + 4] = p.y + fwd.y * 1.5 * sc; pos[i * 6 + 5] = p.z + fwd.z * 1.5 * sc;
  };
  group.userData.commit = () => { mesh.instanceMatrix.needsUpdate = true; g.attributes.position.needsUpdate = true; };
  group.userData.glow = mat.uniforms;
  return group;
}

export class EventDirector {
  constructor({ scene, camera, engines, world, activity, collision, sunCenter, onEvent }) {
    this.scene = scene; this.camera = camera; this.engines = engines; this.world = world; this.activity = activity;
    this.collision = collision; this.sunC = sunCenter; this.onEvent = onEvent;
    this.active = [];
    this.random = true;
    this.next = 14;
    this.last = null;
    this.cool = {};
    this.sunBase = LIGHT.uSunColor.value.clone();
    this.defs = {
      convoy:  { cn: '重型运输舰队通过', en: 'HEAVY CONVOY TRANSIT', cool: 95, w: 1.2 },
      flyby:   { cn: '货运舰近距掠过', en: 'CLOSE FLYBY', cool: 50, w: 1.4, local: true },
      debris:  { cn: '碎石带漂过', en: 'DEBRIS DRIFT', cool: 70, w: 0.9, local: true },
      comet:   { cn: '彗星掠过星云', en: 'COMET CROSSING', cool: 160, w: 0.8 },
      flare:   { cn: '太阳耀斑爆发', en: 'SOLAR FLARE', cool: 140, w: 0.8 },
      dock:    { cn: '货船停靠空间站', en: 'DOCKING SEQUENCE', cool: 110, w: 1.0 },
      surge:   { cn: '推力增压波', en: 'THRUST SURGE WAVE', cool: 60, w: 1.2 },
      ignite:  { cn: '全阵列重新点火', en: 'FULL ARRAY RE-IGNITION', cool: 260, w: 0.6 },
      realign: { cn: '集热阵列重新对准', en: 'COLLECTOR REALIGNMENT', cool: 120, w: 0.8 },
    };
    this.build();
  }

  build() {
    this.convoy = shipGroup(9, 3.2); this.scene.add(this.convoy);
    this.fly = shipGroup(1, 1.6, [0.55, 0.85, 1.0]); this.scene.add(this.fly);
    this.dockShip = shipGroup(1, 1.5); this.scene.add(this.dockShip);
    // 碎石团
    const n = 260;
    const rocks = new THREE.InstancedMesh(rockGeometry(4.2, 1), stdMat({ vertexColors: false, color: 0x55514c, metalness: 0.05, roughness: 0.95, flatShading: true }), n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.set((rnd() - 0.5) * 34, (rnd() - 0.5) * 9, (rnd() - 0.5) * 16);
      e.set(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3);
      rocks.setMatrixAt(i, m.compose(p, q.setFromEuler(e), s.setScalar(Math.pow(rnd(), 4) * 0.9 + 0.04)));
    }
    rocks.frustumCulled = false;
    this.debris = new THREE.Group(); this.debris.add(rocks); this.debris.visible = false; this.scene.add(this.debris);
    // 彗星：彗核 + 背向太阳的离子尾 / 尘埃尾
    const tg = new THREE.InstancedBufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    tg.setIndex([0, 1, 2, 2, 1, 3]);
    tg.setAttribute('iK', new THREE.InstancedBufferAttribute(new Float32Array([0, 1]), 1));
    tg.instanceCount = 2;
    this.cometU = { uHead: { value: new THREE.Vector3() }, uTail: { value: new THREE.Vector3(1, 0, 0) }, uVel: { value: new THREE.Vector3(1, 0, 0) }, uLen: { value: 160 }, uA: { value: 0 }, uTime: LIGHT.uTime, uNoise3: LIGHT.uNoise3 };
    const comet = new THREE.Mesh(tg, new THREE.ShaderMaterial({
      uniforms: this.cometU,
      vertexShader: `attribute float iK; uniform vec3 uHead, uTail, uVel; uniform float uLen; varying vec2 vQ; varying float vK;
        void main(){
          // 离子尾笔直背向太阳；尘埃尾向轨道后方弯曲、更宽更暖
          vec3 d = normalize(mix(uTail, -uVel, iK * 0.45));
          float L = uLen * (1.0 - 0.35 * iK);
          vec3 P = uHead + d * L * position.y + (-uVel) * iK * L * 0.25 * position.y * position.y;
          vec3 side = normalize(cross(d, P - cameraPosition));
          float wdt = (2.5 + L * 0.13 * position.y * (1.0 + iK * 1.5));
          vQ = position.xy; vK = iK;
          gl_Position = projectionMatrix * viewMatrix * vec4(P + side * position.x * wdt, 1.0);
        }`,
      fragmentShader: `precision highp sampler3D; uniform float uA, uTime; uniform sampler3D uNoise3; varying vec2 vQ; varying float vK;
        void main(){
          vec2 Q = clamp(vQ, vec2(-1.0, 0.0), vec2(1.0));
          float prof = exp(-Q.x * Q.x * mix(9.0, 4.0, vK)), along = pow(1.0 - Q.y, mix(1.6, 2.4, vK)) * smoothstep(0.0, 0.02, Q.y);
          float n = texture(uNoise3, vec3(Q.x * 0.5, Q.y * 4.0 - uTime * 0.15, vK * 3.0)).r;
          vec3 c = mix(vec3(0.45, 0.75, 1.0), vec3(1.0, 0.82, 0.55), vK);
          gl_FragColor = vec4(c * prof * along * (0.4 + 0.9 * n) * uA * 2.8, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    comet.frustumCulled = false; comet.renderOrder = -300;
    const headG = new THREE.BufferGeometry(); headG.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const head = new THREE.Points(headG, new THREE.ShaderMaterial({
      uniforms: { uA: this.cometU.uA },
      vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = 30.0; }',
      fragmentShader: 'uniform float uA; void main(){ vec2 q = gl_PointCoord - 0.5; float r2 = dot(q, q) * 4.0; gl_FragColor = vec4(vec3(0.85, 0.95, 1.0) * (exp(-r2 * 30.0) * 4.0 + exp(-r2 * 5.0) * 0.4) * uA, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    head.frustumCulled = false; head.renderOrder = -299;
    this.comet = new THREE.Group(); this.comet.add(comet, head); this.comet.visible = false; this.scene.add(this.comet);
    this.cometHead = head;
    // 日冕物质抛射激波环
    this.cmeU = { uR: { value: 0 }, uA: { value: 0 }, uTime: LIGHT.uTime, uNoise3: LIGHT.uNoise3 };
    const cme = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.cmeU,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `precision highp sampler3D; varying vec2 vUv; uniform float uA, uTime; uniform sampler3D uNoise3;
        void main(){ float r = length(vUv); float a = atan(vUv.y, vUv.x + 1e-6);
          float n = texture(uNoise3, vec3(cos(a) * 0.8, sin(a) * 0.8, uTime * 0.05)).r;
          float shell = exp(-pow((r - 0.82 - (n - 0.5) * 0.12) * 18.0, 2.0)) * (0.5 + n);
          float body = smoothstep(0.85, 0.3, r) * 0.12 * n;
          gl_FragColor = vec4(vec3(1.0, 0.62, 0.30) * (shell + body) * uA * 5.0, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    cme.frustumCulled = false; cme.renderOrder = 19; cme.visible = false;
    cme.material.depthTest = false;   // 激波环在日面前后都可见（它本身就是围绕恒星的发光壳层）
    cme.position.copy(this.sunC);
    cme.onBeforeRender = (r, s, cam) => { cme.quaternion.copy(cam.quaternion); cme.scale.setScalar(this.cmeU.uR.value); cme.updateMatrixWorld(); };
    this.cme = cme; this.scene.add(cme);
  }

  /** 统一入口：tour cue 或随机调度都走这里。返回是否真的触发了 */
  trigger(name, t) {
    const fn = this['start_' + name];
    if (!fn) return false;
    if (this.active.some((a) => a.name === name)) return false;
    const ev = fn.call(this, t);
    if (!ev) return false;
    ev.name = name; ev.t0 = t;
    this.active.push(ev);
    this.cool[name] = t + this.defs[name].cool;
    this.last = name;
    const d = this.defs[name];
    this.onEvent?.(name, d.cn, d.en);
    return true;
  }

  update(t, dt, { touring }) {
    // 随机调度
    if (this.random && !touring && t > this.next) {
      const cands = Object.entries(this.defs).filter(([k, d]) => k !== this.last && (this.cool[k] || 0) < t && !this.active.some((a) => a.name === k));
      let sum = cands.reduce((s, [, d]) => s + d.w, 0), r = rnd() * sum, pick = null;
      for (const [k, d] of cands) { r -= d.w; if (r <= 0) { pick = k; break; } }
      if (pick) this.trigger(pick, t);
      this.next = t + 22 + rnd() * 26;
    }
    this.active = this.active.filter((ev) => {
      const k = (t - ev.t0) / ev.dur;
      if (k >= 1) { ev.end?.(); return false; }
      ev.tick(k, t, dt);
      return true;
    });
  }

  /* ------------------------------------------------------------ 各事件 */
  start_convoy() {
    // 在地球外 170–240 的高轨上，沿与视线大致垂直的方向横穿
    const cam = this.camera.position, view = new THREE.Vector3(); this.camera.getWorldDirection(view);
    const R = 170 + rnd() * 70;
    const mid = cam.clone().addScaledVector(view, R * (0.8 + rnd() * 0.4)).add(new THREE.Vector3(0, (rnd() - 0.3) * 40, 0));
    if (mid.length() < 90) mid.setLength(140);
    const dir = new THREE.Vector3().crossVectors(view, new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(rnd() < 0.5 ? 1 : -1);
    dir.y += (rnd() - 0.5) * 0.3; dir.normalize();
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const len = 420, g = this.convoy, P = g.userData.place;
    const slots = [[0, 0], [-1, -1], [1, -1], [-2, -2], [2, -2], [-3, -3], [3, -3], [0, -3.2], [0, -5]];
    g.visible = true;
    return {
      dur: 85,
      tick: (k) => {
        const head = mid.clone().addScaledVector(dir, (k - 0.5) * len);
        slots.forEach(([sx, sb], i) => {
          const wob = Math.sin(k * 30 + i * 1.7) * 0.6;
          P(i, head.clone().addScaledVector(side, sx * 9).addScaledVector(dir, sb * 9).add(new THREE.Vector3(0, wob + Math.abs(sx) * 1.2, 0)), dir);
        });
        g.userData.glow.uThrust.value = 1;
        g.userData.commit();
      },
      end: () => { g.visible = false; },
    };
  }

  start_flyby() {
    const cam = this.camera.position.clone(), f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    const right = new THREE.Vector3().crossVectors(f, this.camera.up).normalize(), up = new THREE.Vector3().crossVectors(right, f);
    const s = rnd() < 0.5 ? 1 : -1;
    const a = cam.clone().addScaledVector(f, 26).addScaledVector(right, -70 * s).addScaledVector(up, 6);
    const c = cam.clone().addScaledVector(f, 11).addScaledVector(up, 2.5);
    const b = cam.clone().addScaledVector(f, 30).addScaledVector(right, 75 * s).addScaledVector(up, -3);
    const bez = (o, k) => o.set(0, 0, 0).addScaledVector(a, (1 - k) * (1 - k)).addScaledVector(c, 2 * k * (1 - k)).addScaledVector(b, k * k);
    // 航线不得穿过任何结构或天体
    const p = new THREE.Vector3();
    for (let k = 0; k <= 1; k += 0.02) if (this.collision?.resolve(bez(p, k), false)) return null;
    const g = this.fly; g.visible = true;
    const p2 = new THREE.Vector3(), fwd = new THREE.Vector3();
    return {
      dur: 7,
      tick: (k) => {
        const e = smooth(k);
        bez(p, e); bez(p2, Math.min(1, e + 0.01)); fwd.copy(p2).sub(p).normalize();
        g.userData.place(0, p, fwd);
        g.userData.glow.uThrust.value = 1.4; g.userData.commit();
      },
      end: () => { g.visible = false; },
    };
  }

  start_debris() {
    const cam = this.camera.position.clone(), f = new THREE.Vector3(); this.camera.getWorldDirection(f);
    const right = new THREE.Vector3().crossVectors(f, this.camera.up).normalize();
    const s = rnd() < 0.5 ? 1 : -1, depth = 22 + rnd() * 10;
    const a = cam.clone().addScaledVector(f, depth).addScaledVector(right, -55 * s), b = cam.clone().addScaledVector(f, depth).addScaledVector(right, 55 * s);
    const p = new THREE.Vector3();
    for (let k = 0; k <= 1; k += 0.05) if (this.collision?.resolve(p.lerpVectors(a, b, k), false)) return null;
    const g = this.debris; g.visible = true;
    g.quaternion.copy(this.camera.quaternion);
    return {
      dur: 16,
      tick: (k, t) => { g.position.lerpVectors(a, b, k); g.rotateZ(0.0015 * s); g.rotateY(0.002); },
      end: () => { g.visible = false; },
    };
  }

  start_comet() {
    const cam = this.camera.position, view = new THREE.Vector3(); this.camera.getWorldDirection(view);
    const D = 650 + rnd() * 350;
    const mid = cam.clone().addScaledVector(view, D).add(new THREE.Vector3(0, (rnd() * 0.5 + 0.1) * D * 0.4, 0));
    const vel = new THREE.Vector3().crossVectors(view, new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(rnd() < 0.5 ? 1 : -1);
    vel.y -= 0.35; vel.normalize();
    const span = D * 0.9;
    this.comet.visible = true;
    const head = this.cometHead.geometry.attributes.position;
    return {
      dur: 60,
      tick: (k) => {
        const p = mid.clone().addScaledVector(vel, (k - 0.5) * span);
        this.cometU.uHead.value.copy(p);
        this.cometU.uTail.value.copy(p).sub(this.sunC).normalize();
        this.cometU.uVel.value.copy(vel);
        this.cometU.uLen.value = D * 0.22;
        this.cometU.uA.value = smooth(clamp01(k * 6)) * smooth(clamp01((1 - k) * 6));
        head.setXYZ(0, p.x, p.y, p.z); head.needsUpdate = true;
      },
      end: () => { this.comet.visible = false; },
    };
  }

  start_flare() {
    this.cme.visible = true;
    return {
      dur: 18,
      tick: (k) => {
        // 耀斑：快升慢降；激波环在峰值后脱离日面向外扩张
        const f = k < 0.12 ? smooth(k / 0.12) : Math.pow(1 - (k - 0.12) / 0.88, 1.6);
        SUN.uFlare.value = f;
        LIGHT.uSunColor.value.copy(this.sunBase).multiplyScalar(1 + 0.45 * f);
        const c = clamp01((k - 0.1) / 0.9);
        this.cmeU.uR.value = 13 + c * 70;
        this.cmeU.uA.value = Math.sin(Math.PI * c) * (1 - c * 0.5);
      },
      end: () => { SUN.uFlare.value = 0; LIGHT.uSunColor.value.copy(this.sunBase); this.cme.visible = false; },
    };
  }

  start_dock() {
    const dock = this.world.docks?.[this.world.docks.length - 1];
    if (!dock) return null;
    const berth = dock.position.clone();
    const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(dock.quaternion).normalize();
    const port = berth.clone().addScaledVector(ax, 7);
    const out = port.clone().normalize();
    const far = port.clone().addScaledVector(out, 120).addScaledVector(ax, 40).add(new THREE.Vector3(30, 20, -10));
    const exit = port.clone().addScaledVector(out, 90).addScaledVector(ax, -60).add(new THREE.Vector3(-40, 30, 20));
    const g = this.dockShip; g.visible = true;
    const p = new THREE.Vector3(), p2 = new THREE.Vector3(), fwd = new THREE.Vector3();
    const toPort = port.clone().sub(far).normalize();
    return {
      dur: 52,
      tick: (k, t) => {
        const u = g.userData.glow;
        if (k < 0.45) {                     // 进港：持续减速，最后几秒反推
          const e = 1 - Math.pow(1 - k / 0.45, 3);
          p.lerpVectors(far, port, e);
          fwd.copy(toPort);
          u.uThrust.value = 0.25 * (1 - e); u.uRetro.value = k > 0.32 ? 1.3 * Math.sin((k - 0.32) / 0.13 * Math.PI) : 0;
        } else if (k < 0.65) {              // 停靠：锁定、闪灯
          p.copy(port); fwd.copy(toPort);
          u.uThrust.value = 0; u.uRetro.value = 0.35 * (Math.sin(t * 9) > 0.6 ? 1 : 0);
        } else {                            // 离港：缓缓加速
          const e = Math.pow((k - 0.65) / 0.35, 2.2);
          p.lerpVectors(port, exit, e); p2.lerpVectors(port, exit, Math.min(1, e + 0.02));
          fwd.copy(exit).sub(port).normalize().lerp(toPort, Math.max(0, 1 - e * 8)).normalize();
          u.uThrust.value = 0.3 + 1.2 * Math.min(1, e * 4); u.uRetro.value = 0;
        }
        g.userData.place(0, p, fwd); g.userData.commit();
      },
      end: () => { g.visible = false; },
    };
  }

  start_surge() { this.engines.surge(6); return { dur: 10, tick: () => {} }; }
  start_ignite() { this.engines.restart(5); return { dur: 14, tick: () => {} }; }
  start_realign(t) {
    this.world.realign?.(t);
    return { dur: 24, tick: (k) => this.activity?.boostPower(Math.sin(Math.PI * k)), end: () => this.activity?.boostPower(0) };
  }
}
