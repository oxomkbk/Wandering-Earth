/* 机位导演：17 个 Blender 机位原样保留，切换改为电影式运镜
     - 位置走「拉远 → 掠过 → 推近」的弧线，永不穿过地球
     - 焦距、朝向、roll 同步缓入缓出；时长随距离自适应
     - 任意时刻拖拽 / 滚轮即可打断并接管，OrbitControls 的阻尼提供惯性
     - 静止数秒后进入极慢的环绕漂移，一有输入立即停止 */
import * as THREE from 'three';

const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const SAFE_R = 36;      // 地球 + 发动机的安全包络
export const REF_ASPECT = 16 / 9;
/** 参考 FOV → 实际垂直 FOV：比 16:9 窄的屏幕保住水平取景（主体不被裁掉），
    更宽的屏幕（21:9 / 32:9）保住垂直取景、向两侧自然展开。全程无黑边。 */
export function fitFov(ref, aspect) {
  if (aspect >= REF_ASPECT) return ref;
  const t = Math.tan(THREE.MathUtils.degToRad(ref) / 2) * REF_ASPECT / aspect;
  return Math.min(100, THREE.MathUtils.radToDeg(2 * Math.atan(t)));
}

export class Director {
  constructor(camera, controls, cams, { fovScale = 1 } = {}) {
    this.camera = camera; this.controls = controls; this.cams = cams;
    this.fovScale = fovScale;
    this.active = 0; this.anim = null;
    this.drift = true; this.idle = 0;
    this.onChange = null;
    const stop = () => { this.idle = 0; if (this.anim) this.cancel(); };
    controls.addEventListener('start', stop);
    controls.domElement.addEventListener('wheel', stop, { passive: true });
  }

  /** 机位的「参考垂直 FOV」：以 16:9 画幅为基准。实际渲染时再由 fitFov 按真实宽高比适配 */
  fovFor(c) {
    const f = THREE.MathUtils.degToRad(c.fov_deg) * this.fovScale;
    if (c.sensor_fit === 'VERTICAL') return THREE.MathUtils.radToDeg(f);
    return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(f / 2) / REF_ASPECT));
  }

  pose(i) {
    const c = this.cams[i];
    const p = new THREE.Vector3(...c.pos);
    const f = new THREE.Vector3(...c.target).sub(p).normalize();
    const dist = Math.min(90, Math.max(12, p.length() * 0.35));
    return { p, t: p.clone().addScaledVector(f, dist), up: new THREE.Vector3(...(c.up || [0, 1, 0])), fov: this.fovFor(c), near: Math.max(0.04, c.clip_near || 0.1) };
  }

  go(i, immediate = false) {
    if (!this.cams.length) return;
    i = (i + this.cams.length) % this.cams.length;
    const to = this.pose(i);
    const { camera, controls } = this;
    this.active = i; this.idle = 0;
    controls.minDistance = 0.4;
    controls.maxDistance = 2500;
    if (immediate) {
      camera.position.copy(to.p); controls.target.copy(to.t); camera.up.copy(to.up);
      camera.userData.fovRef = to.fov; camera.near = to.near; camera.updateProjectionMatrix();
      controls.update();
      this.anim = null;
    } else {
      const d = camera.position.distanceTo(to.p);
      camera.near = Math.min(camera.near, to.near);
      this.anim = {
        p0: camera.position.clone(), t0: controls.target.clone(), u0: camera.up.clone(), f0: camera.userData.fovRef ?? camera.fov,
        to, k: 0, dur: THREE.MathUtils.clamp(1.5 + d / 110, 1.7, 4.2), lift: Math.min(0.22, d / 600),
      };
    }
    this.onChange?.(i);
  }

  cancel() {
    if (!this.anim) return;
    this.camera.near = this.anim.to.near;
    this.camera.updateProjectionMatrix();
    this.anim = null;
  }

  update(dt) {
    const { camera, controls } = this;
    const a = this.anim;
    if (a) {
      a.k = Math.min(1, a.k + dt / a.dur);
      const e = ease(a.k);
      const p = camera.position.lerpVectors(a.p0, a.to.p, e);
      // 中段略微拉远，形成一个呼吸式的弧线
      p.multiplyScalar(1 + a.lift * Math.sin(Math.PI * e));
      const r = p.length();
      if (r < SAFE_R) p.setLength(THREE.MathUtils.lerp(r, SAFE_R, Math.sin(Math.PI * e)));
      controls.target.lerpVectors(a.t0, a.to.t, ease(Math.min(1, a.k * 1.12)));
      camera.up.lerpVectors(a.u0, a.to.up, e).normalize();
      camera.userData.fovRef = THREE.MathUtils.lerp(a.f0, a.to.fov, e);
      if (a.k >= 1) { camera.near = a.to.near; this.anim = null; }
      camera.updateProjectionMatrix();
    }
    this.idle += dt;
    // 空闲漂移：缓起，速度极低，像一台挂在滑轨上的摄影机
    const want = this.drift && !a && this.idle > 5;
    controls.autoRotate = want;
    controls.autoRotateSpeed = want ? 0.10 * Math.min(1, (this.idle - 5) / 4) : 0;
    controls.update();
  }

  get transitioning() { return !!this.anim; }
}
