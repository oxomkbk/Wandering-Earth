/* CameraShotManager：巡游分镜表。
   13 个段落、约 5 分钟，覆盖全部 17 个原始机位与所有图层里的主体。
   所有坐标都来自 SceneTargetResolver（模型包围盒 / 喷口 / 原始机位），这里只描述「怎么拍」：
     d    距上一关键帧的秒数（段落首帧省略 → 按转场距离自动估算）
     pos  相机位置    look 注视点    fov 垂直视场角    up 可选的倾斜 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const v = (x, y, z) => new THREE.Vector3(x, y, z);

/** 绕 center 沿 axis 旋转的弧线关键帧（不含起点） */
function orbit(center, from, axis, deg, n, d, look, fov, scaleEnd = 1) {
  const out = [], rel = from.clone().sub(center), ax = axis.clone().normalize();
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    const p = rel.clone().applyAxisAngle(ax, THREE.MathUtils.degToRad(deg * k)).multiplyScalar(1 + (scaleEnd - 1) * k).add(center);
    out.push({ d, pos: p, look: look.clone(), fov });
  }
  return out;
}

export class CameraShotManager {
  constructor(T) { this.T = T; this.shots = this.build(); }

  build() {
    const T = this.T, O = T.earth.c;
    const C = (i, d, extra = {}) => { const c = T.cam(i, extra.lookDist); return { d, pos: c.pos, look: extra.look || c.look, up: c.up, fov: extra.fov || c.fov }; };
    const c1 = T.cam(0), c3 = T.cam(2), c13 = T.cam(12), c8 = T.cam(7), c9 = T.cam(8), c15 = T.cam(14), c17 = T.cam(16);
    const shots = [];
    const add = (title, en, keys, cues = []) => shots.push({ title, en, keys, cues });

    /* 01 序章：从深空缓缓推近，整个舞台第一次亮相（机位 01 / 03） */
    add('深空序章', 'PROLOGUE · THE WANDERING EARTH', [
      { pos: c1.pos.clone().normalize().multiplyScalar(470).add(v(-40, 70, 0)), look: v(-10, 0, -20), fov: 26 },
      C(0, 15, { look: O.clone() }),
      C(2, 10, { look: O.clone() }),
    ], [{ at: 3, cue: 'convoy' }]);

    /* 02 冰封地球：贴着晨昏线的宽轨道环绕，再翻越极区俯视冰盖（机位 11 / 07） */
    add('冰封地球', 'FROZEN EARTH · ORBITAL SURVEY', [
      ...orbit(O, c3.pos, v(0.15, 1, -0.1), -62, 3, 5.5, O, 42, 0.62),
      C(10, 8),
      C(6, 9),
    ], [{ at: 4, cue: 'realign' }]);

    /* 03 行星发动机 · 点火：先让全阵列熄火，远景里是一片沉默的巨构；
          镜头贴进喷口内部时核心开始预热，随后拉到中景正面迎接爆燃（机位 12 / 05 / 02 / 14） */
    add('行星发动机 · 点火', 'PLANETARY ENGINES · IGNITION SEQUENCE', [
      C(11, undefined),
      C(4, 10),
      C(1, 10),
      C(13, 10),
    ], [{ at: -6, cue: 'shutdown' }, { at: 6.5, cue: 'ignite' }]);

    /* 04 冰封地下城：从高空俯冲下降，绕城螺旋压低机位，最后贴着冰面掠过城门
       城市中心 = 机位 15 视线与地表（r≈26.9）的交点 */
    {
      const b = c15.pos.dot(c15.fwd), h = b * b - (c15.pos.lengthSq() - 26.9 * 26.9);
      const city = c15.pos.clone().addScaledVector(c15.fwd, h > 0 ? -b - Math.sqrt(h) : 7);
      const n = city.clone().normalize();
      const t1 = c15.fwd.clone().addScaledVector(n, -c15.fwd.dot(n)).normalize();
      const t2 = n.clone().cross(t1).normalize();
      const at = (up, a, r) => { const k = THREE.MathUtils.degToRad(a); return city.clone().addScaledVector(n, up).addScaledVector(t1, -Math.cos(k) * r).addScaledVector(t2, Math.sin(k) * r); };
      const lk = (up) => city.clone().addScaledVector(n, up);
      add('冰封地下城', 'UNDERGROUND CITY · SURFACE GATE', [
        { pos: at(15, -20, 6), look: lk(0), up: t1, fov: 40 },
        { d: 7, pos: at(7.5, 25, 7), look: lk(0.1), up: n.clone().add(t1).normalize(), fov: 44 },
        { d: 7, pos: at(3.2, 80, 7.5), look: lk(0.4), up: n, fov: 48 },
        { d: 7, pos: at(1.6, 135, 6.0), look: lk(0.6), up: n, fov: 52 },
        { d: 7, pos: at(2.8, 185, 10), look: lk(0.6), up: n, fov: 50 },
      ]);
    }

    /* 05 太空电梯 · 升空：一条不间断的长镜头
          A 高空俯瞰逼近 → B 贴地环绕基座、仰望缆索 → C 沿缆索螺旋上升（先快后慢，途中回望地球弧线）
          → E 环绕顶端平台 → F 拉远收入整条电梯与地球（含机位 10 的构图） */
    if (T.elevator) {
      const base = T.elevator.base, top = T.elevator.top;
      const axis = top.clone().sub(base), len = axis.length(); axis.normalize();
      const rad = base.clone().normalize();
      const side = axis.clone().cross(UP).normalize(), side2 = axis.clone().cross(side).normalize();
      const on = (k) => base.clone().addScaledVector(axis, len * k);
      const ring = (k, deg, r) => { const a = THREE.MathUtils.degToRad(deg); return on(k).addScaledVector(side, Math.cos(a) * r).addScaledVector(side2, Math.sin(a) * r); };
      const c10 = T.cam(9);
      add('太空电梯 · 升空', 'SPACE ELEVATOR · SURFACE TO ORBIT', [
        // A：高空逼近，电梯从大气边缘升起
        { pos: rad.clone().multiplyScalar(66).addScaledVector(side, 30).addScaledVector(side2, -8), look: on(0.15), fov: 38 },
        { d: 10, pos: rad.clone().multiplyScalar(41).addScaledVector(side, 20).addScaledVector(side2, -6), look: on(0.10), fov: 44 },
        // B：基座。低机位贴着冰面绕行，仰望缆索刺入天空
        { d: 9, pos: base.clone().addScaledVector(rad, 2.6).addScaledVector(side, 11).addScaledVector(side2, -3), look: on(0.16), fov: 56 },
        { d: 9, pos: base.clone().addScaledVector(rad, 3.4).addScaledVector(side, 3).addScaledVector(side2, -11), look: on(0.22), fov: 58 },
        // C：螺旋上升。视线先追着前方的缆索，中段回望脚下的地球弧线，再抬头迎向顶端
        { d: 8, pos: ring(0.20, -70, 8.5), look: on(0.42), fov: 54 },
        { d: 8, pos: ring(0.44, -20, 9.5), look: on(0.24), fov: 50 },
        { d: 8, pos: ring(0.66, 35, 10.5), look: on(0.40), fov: 48 },
        { d: 8, pos: ring(0.86, 80, 12), look: on(1.0), fov: 46 },
        // E：环绕顶端平台
        { d: 8, pos: ring(1.08, 130, 20), look: top.clone(), fov: 44 },
        { d: 7, pos: ring(1.12, 200, 24), look: top.clone(), fov: 44 },
        { d: 7, pos: ring(1.02, 268, 26), look: top.clone().lerp(base, 0.15), fov: 46 },
        // F：拉远，整条电梯、地球与周围的轨道设施同框
        { d: 12, pos: c10.pos.clone(), look: on(0.45), up: c10.up, fov: c10.fov },
        { d: 10, pos: c10.pos.clone().multiplyScalar(1.55).add(v(10, 16, 6)), look: on(0.5), fov: 40 },
      ]);
    }

    /* 06 领航员空间站：绕站一周的近景环绕（机位 04 / 16） */
    if (T.station) {
      const S = T.station.c;
      const c4 = T.cam(3);
      add('领航员空间站', 'NAVIGATOR STATION · DRYDOCK', [
        C(3, undefined, { look: S.clone() }),
        ...orbit(S, c4.pos, v(0.2, 1, 0.1), 85, 3, 5.5, S, 44, 0.9),
        C(15, 8, { look: S.clone() }),
      ], [{ at: -14, cue: 'dock' }]);
    }

    /* 07 月球救援：掠过碎裂月面与救援舰（机位 17） */
    if (T.lunar) {
      add('月球救援', 'LUNAR RESCUE · FRACTURED MOON', [
        C(16, undefined, { look: T.lunar.c.clone() }),
        { d: 9, pos: c17.pos.clone().lerp(T.lunar.c, 0.42).add(v(0, 9, 6)), look: T.lunar.c.clone().add(v(4, -6, -12)), fov: c17.fov - 8 },
      ], [{ at: -3, cue: 'debris' }]);
    }

    /* 08 迁徙舰队：运输舰侧飞 → 旗舰俯冲 → 拉远收入整支舰队（机位 06 / 13） */
    add('迁徙舰队', 'MIGRATION FLEET · FLAGSHIP', [
      C(5, undefined),
      C(12, 11, { lookDist: 96 }),
      { d: 9, pos: c13.pos.clone().addScaledVector(c13.fwd, -46).add(v(18, 20, 0)), look: c13.look.clone(), fov: 40 },
    ], [{ at: 9, cue: 'flyby' }]);

    /* 09 群星：飞越类地行星，抵达带环行星与它的浓雾邻居 */
    const P = T.planets;
    if (P.P01 && P.P06 && P.P10) {
      const toSun = (p, k) => T.sun.c.clone().sub(p.c).normalize().multiplyScalar(p.r * k);
      add('群星与星环', 'OUTER WORLDS · RINGS AND MOONS', [
        { pos: P.P01.c.clone().add(toSun(P.P01, 3.2)).add(v(0, P.P01.r * 2.2, P.P01.r * 4)), look: P.P01.c.clone(), fov: 38 },
        { d: 12, pos: P.P06.c.clone().add(toSun(P.P06, 4.5)).add(v(8, 13, 22)), look: P.P06.c.clone(), fov: 36 },
        { d: 9, pos: P.P06.c.clone().add(v(-16, 7, 16)), look: P.P10.c.clone().lerp(P.P06.c, 0.4), fov: 42 },
      ], [{ at: -6, cue: 'comet' }]);
    }

    /* 10 太阳：迎着日冕推近，沿光球层缓慢侧移（机位 08） */
    add('太阳', 'SOL · PHOTOSPHERE', [
      C(7, undefined, { look: T.sun.c.clone() }),
      ...orbit(T.sun.c, c8.pos, v(0.1, 1, 0.2), 38, 2, 6.5, T.sun.c, 40, 0.86),
    ], [{ at: 3, cue: 'flare' }]);

    /* 11 气态巨行星与它的冰卫星 */
    if (P.P05 && P.P09) {
      add('气态巨行星', 'GAS GIANT · FROZEN MOON', [
        { pos: P.P05.c.clone().add(v(-34, 8, 30)), look: P.P05.c.clone(), fov: 38 },
        { d: 11, pos: P.P05.c.clone().add(v(-6, -6, 44)), look: P.P05.c.clone().lerp(P.P09.c, 0.12), fov: 50 },
      ]);
    }

    /* 12 螺旋星系：穿过紫色星云的卷须，推向星系核（机位 09） */
    add('螺旋星系', 'SPIRAL GALAXY · VIOLET RIFT', [
      C(8, undefined, { look: T.galaxy.c.clone() }),
      { d: 10, pos: c9.pos.clone().lerp(T.galaxy.c, 0.34).add(v(6, 8, 0)), look: T.galaxy.c.clone(), fov: c9.fov - 5 },
    ]);

    /* 13 终章：一路后撤回到地球前方，太阳、星云、舰队、空间站与燃烧的发动机同框，再缓缓拉远 */
    const fin = c1.pos.clone().normalize();
    add('终章 · 流浪', 'FINALE · TWO THOUSAND FIVE HUNDRED YEARS', [
      { pos: fin.clone().multiplyScalar(215).add(v(22, 12, 0)), look: v(-8, 2, -14), fov: 40 },
      { d: 12, pos: fin.clone().multiplyScalar(330).add(v(40, 34, 0)), look: v(-16, 4, -30), fov: 34 },
      { d: 14, pos: fin.clone().multiplyScalar(520).add(v(60, 70, 0)), look: v(-24, 6, -50), fov: 28 },
    ], [{ at: -2, cue: 'surge' }, { at: 5, cue: 'convoy' }]);
    return shots;
  }
}
