/* SceneTargetResolver：从真实模型数据（manifest 的包围盒 / 尾焰 / 椭球）和 17 个原始机位
   解析出巡游要拍的「主体」及其世界坐标。巡游里不出现凭空编造的坐标。 */
import * as THREE from 'three';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const boxCenter = (b) => V(b.min).add(V(b.max)).multiplyScalar(0.5);
const boxRadius = (b) => V(b.min).distanceTo(V(b.max)) * 0.5;

export class SceneTargetResolver {
  constructor(manifest, meta, fovFor) {
    this.man = manifest; this.meta = meta; this.fovFor = fovFor;
    const raw = (name) => manifest.raw.find((r) => r.material.startsWith(name));
    const sphere = (name) => { const r = raw(name); return r && { c: boxCenter(r), r: (r.max[0] - r.min[0]) / 2 }; };

    this.earth = { c: new THREE.Vector3(), r: 27 };
    this.sun = sphere('Sun_Granulated_Plasma');
    this.planets = {};
    for (const r of manifest.raw) if (/^P\d\d_/.test(r.material)) this.planets[r.material.slice(0, 3)] = { c: boxCenter(r), r: (r.max[0] - r.min[0]) / 2 };
    this.galaxy = sphere('GAL01');
    this.nebulae = manifest.nebulae.map((n) => ({ name: n.name, c: V(n.c), r: Math.max(...n.radii) }));

    const L = manifest.layers;
    const lay = (n) => L[n] && { c: boxCenter(L[n]), r: boxRadius(L[n]), min: V(L[n].min), max: V(L[n].max) };
    this.station = lay('06_SPACE_STATION');
    this.lunar = lay('12_LUNAR_RESCUE');
    this.elevator = lay('05_SPACE_ELEVATOR');
    if (this.elevator) {
      // 电梯的两端：取离地心最近 / 最远的分块中心
      const cs = L['05_SPACE_ELEVATOR'].chunks.map((c) => V(c.c)).sort((a, b) => a.length() - b.length());
      this.elevator.base = cs[0]; this.elevator.top = cs[cs.length - 1];
    }
    // 主发动机群：喷口位置与整体朝向
    const eng = manifest.plumes.filter((p) => p.material === 'V8_Cluster_Outer_Ion_Surface' && p.layer === '03_PLANETARY_ENGINES');
    this.engines = eng.map((p) => ({ base: V(p.base), dir: V(p.dir) }));
    this.engineAxis = this.engines.reduce((s, e) => s.add(e.dir), new THREE.Vector3()).normalize();

    // 球形障碍（巡游路径不得穿入）
    this.spheres = [{ c: this.earth.c, r: 27.9, name: 'earth' }];
    if (this.sun) this.spheres.push({ c: this.sun.c, r: this.sun.r * 1.35, name: 'sun' });
    for (const [k, p] of Object.entries(this.planets)) this.spheres.push({ c: p.c, r: p.r * 1.5, name: k });
  }

  /** 原始机位 i（0 起）的位姿；look 取视线与地球包络的交点，否则沿视线取主体距离 */
  cam(i, lookDist) {
    const c = this.meta.cameras[i];
    const pos = V(c.pos), fwd = V(c.target).sub(pos).normalize();
    let d = lookDist;
    if (!d) {
      const b = pos.dot(fwd), cc = pos.lengthSq() - 31 * 31, h = b * b - cc;
      d = h > 0 && -b - Math.sqrt(h) > 0 ? -b - Math.sqrt(h) : 60;
    }
    return { pos, look: pos.clone().addScaledVector(fwd, d), up: V(c.up || [0, 1, 0]), fov: this.fovFor(c), fwd, name: c.name };
  }
}
