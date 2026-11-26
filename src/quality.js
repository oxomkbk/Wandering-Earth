/* 自适应画质：先动「渲染分辨率」（连续、无感），再动「档位」（MSAA / 星云步数 / LOD 误差 / 粒子）。
   目标是维持可交互帧率的同时尽量保住电影感 —— 降档从不直接关掉某类特效。 */

export const TIERS = {
  high:   { label: '高',  msaa: 4, fxaa: 0, bloomLevels: 6, nebulaSteps: 20, lodErr: 1.4, triBudget: 3.6e6, maxScale: 1.0,  minScale: 0.62, particles: 1.0, sky: 1024, maxPixels: 3.8e6 },
  medium: { label: '中',  msaa: 2, fxaa: 1, bloomLevels: 6, nebulaSteps: 12,  lodErr: 2.1, triBudget: 2.4e6, maxScale: 0.85, minScale: 0.55, particles: 0.6, sky: 1024, maxPixels: 2.4e6 },
  low:    { label: '低',  msaa: 0, fxaa: 1, bloomLevels: 5, nebulaSteps: 7,  lodErr: 3.2, triBudget: 1.4e6, maxScale: 0.7,  minScale: 0.45, particles: 0.35, sky: 512, maxPixels: 1.4e6 },
};
const ORDER = ['low', 'medium', 'high'];

export class Quality {
  constructor({ mode = 'auto', onTier, onScale }) {
    this.mode = mode;                       // auto | high | medium | low
    this.tier = mode === 'auto' ? 'high' : mode;
    this.scale = TIERS[this.tier].maxScale;
    this.onTier = onTier; this.onScale = onScale;
    this.acc = 0; this.n = 0; this.ms = 16; this.cool = 0; this.bad = 0; this.good = 0;
    this.ceil = 9; this.ceilT = 0; this.sinceRaise = 99;   // 垂直同步下升分辨率会直接掉到半帧率：记住失败的上限，隔一阵再试
    this.target = 1000 / 50;                // 目标 50 fps 以上
  }
  get T() { return TIERS[this.tier]; }

  setMode(mode) {
    this.mode = mode;
    const t = mode === 'auto' ? this.tier : mode;
    this.setTier(t);
  }
  setTier(t) {
    const changed = t !== this.tier;
    this.tier = t;
    this.scale = Math.min(this.T.maxScale, Math.max(this.T.minScale, this.scale));
    if (this.mode !== 'auto') this.scale = this.T.maxScale;
    this.bad = this.good = 0; this.cool = 1.5;
    this.onTier?.(t, changed);
    this.onScale?.(this.scale);
  }

  /** 每帧喂入帧间隔（秒）。页面隐藏 / 资源流入时的长帧会被忽略 */
  tick(dt, busy = false) {
    if (dt > 0.25 || busy) { this.acc = 0; this.n = 0; return; }
    this.acc += dt; this.n++;
    if (this.acc < 0.6) return;
    this.ms = this.acc / this.n * 1000;
    this.acc = 0; this.n = 0;
    this.sinceRaise += 0.6;
    if (this.ceilT > 0 && (this.ceilT -= 0.6) <= 0) this.ceil = 9;
    if (this.cool > 0) { this.cool -= 0.6; return; }
    if (this.mode !== 'auto') return;
    const T = this.T;
    if (this.ms > this.target * 1.12) {
      this.good = 0;
      if (this.scale > T.minScale + 0.01) {
        // 像素着色开销近似与像素数成正比 → 按比例一步到位，避免来回抖动
        const k = Math.sqrt(this.target / this.ms);
        this.scale = Math.max(T.minScale, this.scale * Math.max(0.8, k));
        if (this.sinceRaise < 4) { this.ceil = this.scale; this.ceilT = 40; }
        this.onScale?.(this.scale);
      } else if (++this.bad >= 3) {
        const i = ORDER.indexOf(this.tier);
        if (i > 0) this.setTier(ORDER[i - 1]);
      }
    } else if (this.ms < this.target * 0.9) {
      this.bad = 0;
      const top = Math.min(T.maxScale, this.ceil);
      if (this.scale < top - 0.01) {
        this.scale = Math.min(top, this.scale * 1.06);
        this.sinceRaise = 0;
        this.onScale?.(this.scale);
      } else if (this.scale >= T.maxScale - 0.01 && ++this.good >= 8) {
        const i = ORDER.indexOf(this.tier);
        if (i < ORDER.length - 1 && this.ms < this.target * 0.88) { this.setTier(ORDER[i + 1]); this.scale = this.T.minScale + 0.15; this.onScale?.(this.scale); }
        this.good = 0;
      }
    } else { this.bad = 0; this.good = 0; }
  }
}
