/* CinematicDirector + CinematicPlaybackController
   导演：组装 目标解析 → 分镜 → 时间线 → 碰撞修正，并在主循环里按 delta time 驱动相机。
   播放控制：播放 / 暂停 / 继续 / 停止 / 重播 / 上一段 / 下一段 / 倍速 / 循环 / 拖动进度。
   朝向用四元数，并对「目标朝向」做指数阻尼的 slerp —— 镜头有重量感，但暂停时严格静止。
   进入时保存、退出时恢复相机位姿、OrbitControls 与界面状态；不新建任何渲染循环。 */
import * as THREE from 'three';
import { SceneTargetResolver } from './targets.js';
import { CameraCollisionController } from './collision.js';
import { CameraShotManager } from './shots.js';
import { CinematicTimeline } from './timeline.js';
import { lookQuaternion } from './path.js';

export class CinematicDirector {
  constructor({ camera, controls, manifest, meta, hull, fovFor, targets, obstacles = [], onCue }) {
    this.camera = camera; this.controls = controls; this.onCue = onCue;
    this.targets = targets || new SceneTargetResolver(manifest, meta, fovFor);
    this.targets.spheres.push(...obstacles);
    this.collision = new CameraCollisionController(hull, this.targets.spheres);
    this.shotManager = new CameraShotManager(this.targets);
    this.timeline = new CinematicTimeline(this.shotManager.shots, this.collision);
    this.shots = this.shotManager.shots;
    // 段落提示点（如发动机点火）：换算成时间线上的绝对时刻
    this.cues = [];
    this.shots.forEach((s, i) => {
      const first = this.timeline.path.keys.find((k) => k.shot === i && k.first);
      for (const c of s.cues || []) this.cues.push({ t: Math.max(0, first.t + c.at), cue: c.cue });
    });
    this.cues.sort((a, b) => a.t - b.t);
    this._cueT = 0;

    this.active = false; this.playing = false; this.ended = false;
    this.time = 0; this.speed = 1; this.loop = false;
    this.shot = -1;
    this.saved = null;
    this.listeners = new Set();
    this._s = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(), fov: 40 };
    this._q = new THREE.Quaternion();
    this._snap = true;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type) { for (const fn of this.listeners) fn(type, this); }
  get duration() { return this.timeline.duration; }
  get progress() { return this.time / this.timeline.duration; }

  /* ---------------------------------------------------------- 播放控制 */
  play() {
    if (!this.active) this.enter();
    if (this.ended) { this.time = 0; this.ended = false; this._snap = true; }
    this.playing = true;
    this.emit('state');
  }
  pause() { if (!this.active) return; this.playing = false; this.emit('state'); }
  toggle() { (this.playing ? this.pause() : this.play()); }
  restart() { if (!this.active) this.enter(); this.seek(0); this.playing = true; this.emit('state'); }
  next() { if (this.active) this.seek(this.timeline.starts[Math.min(this.shots.length - 1, this.timeline.shotAt(this.time) + 1)]); }
  prev() {
    if (!this.active) return;
    const i = this.timeline.shotAt(this.time);
    // 段落刚开始时按「上一段」才真的回到上一段，否则回到本段开头
    this.seek(this.timeline.starts[this.time - this.timeline.starts[i] < 2.5 ? Math.max(0, i - 1) : i]);
  }
  seek(t) {
    this.time = THREE.MathUtils.clamp(t, 0, this.timeline.duration);
    this.ended = false; this._snap = true; this._cueT = this.time;
    if (!this.playing) this.apply(0);
    this.emit('seek');
  }
  setSpeed(v) { this.speed = v; this.emit('state'); }
  setLoop(v) { this.loop = v; this.emit('state'); }

  enter() {
    const { camera, controls } = this;
    this.saved = {
      pos: camera.position.clone(), quat: camera.quaternion.clone(), up: camera.up.clone(),
      fov: camera.userData.fovRef, near: camera.near, target: controls.target.clone(), enabled: controls.enabled,
    };
    controls.enabled = false;
    this.active = true; this.time = 0; this.ended = false; this.shot = -1; this._snap = true; this._cueT = 0;
    camera.near = 0.05;
    this.emit('enter');
  }

  stop() {
    if (!this.active) return;
    const { camera, controls } = this, s = this.saved;
    this.active = false; this.playing = false;
    camera.position.copy(s.pos); camera.quaternion.copy(s.quat); camera.up.copy(s.up);
    camera.userData.fovRef = s.fov; camera.near = s.near; camera.updateProjectionMatrix();
    controls.target.copy(s.target); controls.enabled = s.enabled;
    controls.update();
    this.saved = null;
    this.emit('exit');
  }

  /* ------------------------------------------------- 主循环每帧调用一次 */
  update(dt) {
    if (!this.active) return;
    if (this.playing) {
      this.time += dt * this.speed;
      for (const c of this.cues) if (c.t > this._cueT && c.t <= this.time) this.onCue?.(c.cue);
      this._cueT = this.time;
      if (this.time >= this.timeline.duration) {
        if (this.loop) { this.time = 0; this._snap = true; this._cueT = 0; }
        else { this.time = this.timeline.duration; this.playing = false; this.ended = true; this.emit('state'); }
      }
    }
    this.apply(this.playing ? dt * this.speed : 0);
    const i = this.timeline.shotAt(this.time);
    if (i !== this.shot) { this.shot = i; this.emit('shot'); }
  }

  apply(dt) {
    const { camera, controls } = this, s = this._s;
    this.timeline.path.sample(this.time, s);
    camera.position.copy(s.pos);
    camera.up.copy(s.up);
    lookQuaternion(this._q, s.pos, s.look, s.up);
    if (this._snap) { camera.quaternion.copy(this._q); this._snap = false; }
    else if (dt > 0) camera.quaternion.slerp(this._q, 1 - Math.exp(-dt * 5.5));
    camera.userData.fovRef = s.fov;
    controls.target.copy(s.look);
  }
}
