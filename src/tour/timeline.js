/* CinematicTimeline：把分镜表排成一条连续的时间线。
     - 段落之间不切镜：上一段末帧到下一段首帧是一次真实的飞行，时长按距离估算
     - 调用 CameraCollisionController 检查整条样条，侵入处自动插入经由点后重建
     - 提供「时间 → 段落」「段落 → 起始时间」的查询，供进度条与上一段 / 下一段使用 */
import * as THREE from 'three';
import { CameraPathController } from './path.js';

const UP = new THREE.Vector3(0, 1, 0);

export class CinematicTimeline {
  constructor(shots, collision) {
    this.shots = shots;
    const keys = [];
    let t = 0;
    shots.forEach((s, si) => s.keys.forEach((k, ki) => {
      let bridge = false;
      if (keys.length) {
        let d = k.d;
        if (d === undefined) {            // 段落间转场：远则久，但有上下限，长途也不拖沓
          const dist = keys[keys.length - 1].pos.distanceTo(k.pos);
          d = THREE.MathUtils.clamp(4.5 + dist / 34, 7, 15);
          // 转场还要给「转头」留够时间：视线夹角越大飞得越久，平均摇镜约 7°/s
          const prev = keys[keys.length - 1];
          const a0 = prev.look.clone().sub(prev.pos).normalize(), a1 = k.look.clone().sub(k.pos).normalize();
          d = Math.max(d, THREE.MathUtils.radToDeg(a0.angleTo(a1)) / 7);
          bridge = true;
        }
        t += d;
      }
      keys.push({ t, pos: k.pos.clone(), look: k.look.clone(), up: (k.up || UP).clone().normalize(), fov: k.fov, shot: si, first: ki === 0, bridge });
    }));

    // 碰撞修正：反复「采样 → 在最深的侵入处插经由点」直到干净
    this.fixes = 0;
    let path = new CameraPathController(keys);
    const s = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(), fov: 0 };
    for (let iter = 0; iter < 6; iter++) {
      const inserts = [];
      for (let i = 0; i < keys.length - 1; i++) {
        const a = keys[i], b = keys[i + 1];
        let worst = null;
        const N = Math.max(16, Math.ceil((b.t - a.t) / 0.05));
        for (let j = 1; j < N; j++) {
          const tt = a.t + (b.t - a.t) * j / N;
          path.sample(tt, s);
          // 整体包络只约束转场的中段；起飞 / 进场的最后一小段允许贴近结构
          const mid = b.bridge && s.pos.distanceTo(a.pos) > 22 && s.pos.distanceTo(b.pos) > 22;
          const r = collision.resolve(s.pos, mid);
          if (r && (!worst || r.depth > worst.depth)) worst = { ...r, t: tt, look: s.look.clone(), up: s.up.clone(), fov: s.fov };
        }
        if (worst) inserts.push({ t: worst.t, pos: worst.point, look: worst.look, up: worst.up, fov: worst.fov, shot: b.bridge ? a.shot : b.shot, first: false, bridge: b.bridge, via: true });
      }
      if (!inserts.length) break;
      this.fixes += inserts.length;
      keys.push(...inserts);
      keys.sort((x, y) => x.t - y.t);
      path = new CameraPathController(keys);
    }
    this.path = path;
    this.duration = path.duration;

    // 段落区间：转场的后半程就算进下一段（片名在飞向主体的途中出现）
    this.starts = shots.map((_, si) => {
      const i = keys.findIndex((k) => k.shot === si && k.first);
      if (si === 0) return 0;
      const prev = keys[i - 1];
      return prev.t + (keys[i].t - prev.t) * 0.45;
    });
  }

  shotAt(t) {
    let i = 0;
    while (i < this.starts.length - 1 && t >= this.starts[i + 1]) i++;
    return i;
  }
}
