/* 可平铺 3D 噪声体纹理：一次生成，全场景（地表 / 云 / 星云 / 尾焰 / 金属磨损）共用。
   R: 低频 fbm   G: 中频 fbm   B: 高频 fbm   A: 细颗粒 */
import * as THREE from 'three';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lattice(period, seed) {
  const r = rng(seed), n = period * period * period;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = r();
  return a;
}

/** 在 size³ 体素上叠加若干周期的平铺 value noise */
function fbmChannel(size, periods, seed) {
  const out = new Float32Array(size * size * size);
  let amp = 0.5, total = 0;
  periods.forEach((P, o) => {
    const L = lattice(P, seed + o * 101);
    const k = P / size;
    const ix0 = new Int32Array(size), ix1 = new Int32Array(size), fx = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const x = i * k, f = x - Math.floor(x);
      ix0[i] = Math.floor(x) % P; ix1[i] = (ix0[i] + 1) % P;
      fx[i] = f * f * (3 - 2 * f);
    }
    let p = 0;
    for (let z = 0; z < size; z++) {
      const z0 = ix0[z] * P * P, z1 = ix1[z] * P * P, wz = fx[z];
      for (let y = 0; y < size; y++) {
        const y0 = ix0[y] * P, y1 = ix1[y] * P, wy = fx[y];
        for (let x = 0; x < size; x++, p++) {
          const x0 = ix0[x], x1 = ix1[x], wx = fx[x];
          const a = L[z0 + y0 + x0] + (L[z0 + y0 + x1] - L[z0 + y0 + x0]) * wx;
          const b = L[z0 + y1 + x0] + (L[z0 + y1 + x1] - L[z0 + y1 + x0]) * wx;
          const c = L[z1 + y0 + x0] + (L[z1 + y0 + x1] - L[z1 + y0 + x0]) * wx;
          const d = L[z1 + y1 + x0] + (L[z1 + y1 + x1] - L[z1 + y1 + x0]) * wx;
          const ab = a + (b - a) * wy, cd = c + (d - c) * wy;
          out[p] += (ab + (cd - ab) * wz) * amp;
        }
      }
    }
    total += amp; amp *= 0.5;
  });
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

export function makeNoise3D(size = 64) {
  const ch = [
    fbmChannel(size, [4, 8, 16, 32], 11),
    fbmChannel(size, [8, 16, 32, 64], 23),
    fbmChannel(size, [16, 32, 64], 37),
    fbmChannel(size, [32, 64], 53),
  ];
  const n = size * size * size;
  const data = new Uint8Array(n * 4);
  for (let c = 0; c < 4; c++) {
    // 拉伸到满量程，保证各通道对比度一致
    let mn = 1, mx = 0;
    for (let i = 0; i < n; i++) { const v = ch[c][i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    const s = 255 / (mx - mn);
    for (let i = 0; i < n; i++) data[i * 4 + c] = (ch[c][i] - mn) * s;
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** 着色器里常用的小哈希 */
export const HASH_GLSL = /* glsl */`
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash31(vec3 p3){ p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec3 hash33(vec3 p3){ p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
`;
