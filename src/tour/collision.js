/* CameraCollisionController：保证巡游路径不穿模。
     - 机械结构：由各分块最粗一级 LOD 的顶点体素化出占用网格（1 BU / 格）
     - 天体：球形障碍（地球 / 太阳 / 行星）
     - 段落之间的长途转场额外避开「地球 + 发动机」的整体包络
   全部在建路径时离线完成：密集采样样条，发现侵入就在最深处插入一个外推的经由点再重建，
   所以播放时没有任何逐帧碰撞开销，镜头也不会出现被“弹开”的突变。 */
import * as THREE from 'three';

const CELL = 1.0;
const key = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

export class CameraCollisionController {
  constructor(hull, spheres) {
    this.spheres = spheres;
    this.grid = new Set();
    this.envelope = 37;                 // 地球 + 发动机包络半径
    const p = new THREE.Vector3();
    for (const L of hull.layers.values()) for (const c of L.chunks) {
      const g = c.geo[3] || c.geo[2] || c.geo[1] || c.geo[0];
      if (!g) continue;
      const a = g.attributes.position.array, n = a.length / 3, h = c.mesh.scale.x / 32767, o = c.mesh.position;
      for (let i = 0; i < n; i++) {
        p.set(a[i * 3] * h + o.x, a[i * 3 + 1] * h + o.y, a[i * 3 + 2] * h + o.z);
        this.grid.add(key(Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)));
      }
    }
  }

  occupied(p) {
    if (Math.abs(p.x) > 500 || Math.abs(p.y) > 500 || Math.abs(p.z) > 500) return false;
    return this.grid.has(key(Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)));
  }

  /** 返回把 p 推到安全位置的修正点；无侵入返回 null。bridge=true 时启用整体包络 */
  resolve(p, bridge) {
    for (const s of this.spheres) {
      const R = s.name === 'earth' && bridge ? this.envelope : s.r;
      const d = p.distanceTo(s.c);
      if (d < R) {
        const dir = d > 1e-3 ? p.clone().sub(s.c).divideScalar(d) : new THREE.Vector3(0, 1, 0);
        return { point: s.c.clone().addScaledVector(dir, R * 1.14), depth: R - d };
      }
    }
    if (this.occupied(p)) {
      // 近地：沿径向抬升；远处（空间站 / 飞船）：朝背离局部占用质心的方向退出
      const dir = new THREE.Vector3();
      if (p.length() < 60) dir.copy(p).normalize();
      else {
        const c = new THREE.Vector3(); let n = 0;
        for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) for (let z = -4; z <= 4; z++) {
          const q = new THREE.Vector3(p.x + x, p.y + y, p.z + z);
          if (this.occupied(q)) { c.add(q); n++; }
        }
        dir.copy(p).sub(c.divideScalar(Math.max(1, n)));
        if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
        dir.normalize();
      }
      const out = p.clone();
      let steps = 0;
      while (this.occupied(out) && steps++ < 30) out.addScaledVector(dir, 1.0);
      out.addScaledVector(dir, 1.5);
      return { point: out, depth: steps + 1 };
    }
    return null;
  }

  /** 沿整条路径采样统计侵入次数（验证用） */
  audit(path, step = 0.05) {
    const s = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(), fov: 0 };
    let hits = 0, n = 0, minEarth = 1e9;
    for (let t = 0; t <= path.duration; t += step, n++) {
      path.sample(t, s);
      minEarth = Math.min(minEarth, s.pos.length());
      if (this.resolve(s.pos, false)) hits++;
    }
    return { samples: n, hits, minEarthDist: +minEarth.toFixed(2) };
  }
}
