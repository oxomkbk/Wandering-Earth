/* CameraPathController：按「时间」参数化的 Catmull-Rom 样条。
   每段用三次 Hermite（等价于三次 Bezier）求值，切线取非均匀 Catmull-Rom 的有限差分，
   所以位置、注视点、焦距、up 在所有关键帧处速度连续 —— 镜头带着动量穿过每个机位，不会停顿。
   切线长度再做一次限幅：慢镜头两侧不会被相邻的长途转场“甩”出去（起步 / 收尾自然缓入缓出）。 */
import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

function tangents(keys, get, limit) {
  const n = keys.length, out = [];
  for (let i = 0; i < n; i++) {
    const m = new THREE.Vector3();
    if (i > 0 && i < n - 1) {
      const h0 = keys[i].t - keys[i - 1].t, h1 = keys[i + 1].t - keys[i].t;
      _a.copy(get(keys[i])).sub(get(keys[i - 1])).divideScalar(h0);
      _b.copy(get(keys[i + 1])).sub(get(keys[i])).divideScalar(h1);
      m.copy(_a).multiplyScalar(h1).addScaledVector(_b, h0).divideScalar(h0 + h1);
      if (limit) {
        const cap = limit * Math.min(_a.length(), _b.length());
        if (m.length() > cap) m.setLength(cap);
      }
    }
    // 首尾切线为零：开场从静止缓起，终场缓缓停稳
    out.push(m);
  }
  return out;
}

function hermite(out, p0, p1, m0, m1, h, u) {
  const u2 = u * u, u3 = u2 * u;
  const a = 2 * u3 - 3 * u2 + 1, b = u3 - 2 * u2 + u, c = -2 * u3 + 3 * u2, d = u3 - u2;
  return out.copy(p0).multiplyScalar(a).addScaledVector(m0, b * h).addScaledVector(p1, c).addScaledVector(m1, d * h);
}

export class CameraPathController {
  /** keys: [{ t, pos, look, up, fov }]，t 严格递增 */
  constructor(keys) {
    this.keys = keys;
    this.duration = keys[keys.length - 1].t;
    this.mPos = tangents(keys, (k) => k.pos, 2.4);
    this.mLook = tangents(keys, (k) => k.look, 2.4);
    this.mUp = tangents(keys, (k) => k.up, 3);
    this._i = 0;
  }

  segment(t) {
    const k = this.keys;
    let i = this._i;
    if (i > k.length - 2 || t < k[i].t || t > k[i + 1].t) {
      let lo = 0, hi = k.length - 2;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (k[mid].t <= t) lo = mid; else hi = mid - 1; }
      i = this._i = lo;
    }
    return i;
  }

  sample(t, out) {
    t = Math.max(0, Math.min(this.duration, t));
    const i = this.segment(t), k0 = this.keys[i], k1 = this.keys[i + 1];
    const h = k1.t - k0.t, u = (t - k0.t) / h;
    hermite(out.pos, k0.pos, k1.pos, this.mPos[i], this.mPos[i + 1], h, u);
    hermite(out.look, k0.look, k1.look, this.mLook[i], this.mLook[i + 1], h, u);
    hermite(out.up, k0.up, k1.up, this.mUp[i], this.mUp[i + 1], h, u).normalize();
    // 焦距用 smootherstep：变焦比位移更容易显得机械
    const s = u * u * u * (u * (u * 6 - 15) + 10);
    out.fov = k0.fov + (k1.fov - k0.fov) * s;
    return out;
  }
}

/** 由位置 / 注视点 / up 求相机朝向四元数 */
const _m = new THREE.Matrix4();
export function lookQuaternion(out, pos, look, up) {
  _m.lookAt(pos, look, up);
  return out.setFromRotationMatrix(_m);
}
