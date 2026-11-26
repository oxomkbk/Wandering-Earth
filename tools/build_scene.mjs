/* 场景资产构建器：assets/model.glb (Draco) -> assets/scene/*
   用法：node tools/build_scene.mjs
   无 npm 依赖，Draco 解码直接复用 vendor/draco 里的 wasm 解码器。

   产物
     manifest.json   调色板 / 分块索引 / 原始网格 / 尾焰 / 星点 / 星云椭球
     base.bin        全部非机械网格 + 机械分块的最粗 LOD（首屏即可交互）
     hull_L2.bin / hull_L1.bin   中间 LOD，后台依次补齐
     hull_<层>.bin   机械分块的 LOD0（全精度，最后流式补齐）
     tex/*           GLB 内嵌贴图原样导出

   机械类（M## / V5 / V6 / V10 工业材质）按「图层」做八叉树空间分块：
     - 同一分块内所有材质合并为一个网格，材质 ID 写入顶点（运行时查调色板）
     - 位置量化为 Int16（分块局部）、法线 Int8，10 字节 / 顶点
     - 每块生成 3 级顶点聚类 LOD
   原始 Blender 几何无任何删减：LOD0 即焊接后的原模型。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'assets/model.glb');
const OUT = path.join(ROOT, 'assets/scene');
fs.mkdirSync(path.join(OUT, 'tex'), { recursive: true });

const META = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/meta.json'), 'utf8'));
const MAX_TRIS = 60000;       // 八叉树叶子三角形上限
const MIN_LEAF = 1.2;         // 叶子最小边长
const LOD_CELLS = [0.07, 0.2, 0.55];   // 各级 LOD 的聚类格边长（世界单位）
const HULL_MAX = 90 * 1024 * 1024;     // 单个 LOD0 分卷上限（GitHub 单文件 100MB 限制内）

/* ------------------------------------------------------------ GLB 解析 */
const glb = fs.readFileSync(SRC);
const jsonLen = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const view = (i) => {
  const bv = gltf.bufferViews[i];
  return glb.subarray(binStart + (bv.byteOffset || 0), binStart + (bv.byteOffset || 0) + bv.byteLength);
};

const draco = await require(path.join(ROOT, 'vendor/draco/draco_wasm_wrapper.js'))({
  wasmBinary: fs.readFileSync(path.join(ROOT, 'vendor/draco/draco_decoder.wasm')),
});

function decodePrim(prim) {
  const ext = prim.extensions.KHR_draco_mesh_compression;
  const data = view(ext.bufferView);
  const decoder = new draco.Decoder();
  const buf = new draco.DecoderBuffer();
  buf.Init(new Int8Array(data.buffer, data.byteOffset, data.byteLength), data.byteLength);
  const mesh = new draco.Mesh();
  const st = decoder.DecodeBufferToMesh(buf, mesh);
  if (!st.ok()) throw new Error('draco: ' + st.error_msg());
  const nv = mesh.num_points(), nf = mesh.num_faces();
  const attr = (name, n) => {
    if (ext.attributes[name] === undefined) return null;
    const a = decoder.GetAttributeByUniqueId(mesh, ext.attributes[name]);
    const bytes = nv * n * 4;
    const ptr = draco._malloc(bytes);
    decoder.GetAttributeDataArrayForAllPoints(mesh, a, draco.DT_FLOAT32, bytes, ptr);
    const out = new Float32Array(draco.HEAPF32.buffer, ptr, nv * n).slice();
    draco._free(ptr);
    return out;
  };
  const pos = attr('POSITION', 3), nor = attr('NORMAL', 3), uv = attr('TEXCOORD_0', 2);
  const ib = nf * 3 * 4;
  const ip = draco._malloc(ib);
  decoder.GetTrianglesUInt32Array(mesh, ib, ip);
  const idx = new Uint32Array(draco.HEAPU32.buffer, ip, nf * 3).slice();
  draco._free(ip);
  draco.destroy(mesh); draco.destroy(buf); draco.destroy(decoder);
  return { pos, nor, uv, idx, nv, nf };
}

/* ------------------------------------------------------------ 输出文件 */
class BinFile {
  constructor(name) { this.name = name; this.parts = []; this.size = 0; }
  push(ta) {
    const b = Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength);
    const off = this.size;
    this.parts.push(b);
    this.size += b.length;
    const pad = (4 - (this.size & 3)) & 3;
    if (pad) { this.parts.push(Buffer.alloc(pad)); this.size += pad; }
    return off;
  }
  write() {
    const fd = fs.openSync(path.join(OUT, this.name), 'w');
    for (const p of this.parts) fs.writeSync(fd, p);
    fs.closeSync(fd);
    return this.size;
  }
}
const files = [new BinFile('base.bin')];
const fileIndex = new Map([['base.bin', 0]]);
const fileFor = (name) => {
  if (!fileIndex.has(name)) { fileIndex.set(name, files.length); files.push(new BinFile(name)); }
  return fileIndex.get(name);
};
/* 大图层的 LOD0 按体积分卷，避免出现超过 GitHub 100MB 上限的单个文件 */
const hullPartState = new Map();
const hullPartFile = (layer, needed) => {
  let st = hullPartState.get(layer);
  if (!st) { st = { n: 0, idx: fileFor(`hull_${layer}.bin`) }; hullPartState.set(layer, st); }
  let f = files[st.idx];
  if (f.size > 0 && f.size + needed > HULL_MAX) {
    st.n++;
    st.idx = fileFor(`hull_${layer}_p${st.n + 1}.bin`);
  }
  return st.idx;
};

/* -------------------------------------------------------------- 分类 */
const classify = (m) => {
  if (/^(M16_|M17_|V5_Distant_|Galaxy_(Blue|Core|Old|Purple))/.test(m)) return 'star';
  if (/^(Ion_Plume|V7_Equatorial_Ion_Plume|V8_Cluster)/.test(m)) return 'plume';
  if (/^NEB\d|^V7_.*Rift/.test(m)) return 'nebula';
  if (/^GAL\d/.test(m)) return 'galaxy';
  if (/^(M\d\d_|V5_Flagship|V6_|V10_)/.test(m)) return 'hull';
  return 'raw';
};

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const v3 = (a) => [r4(a[0]), r4(a[1]), r4(a[2])];

/* ------------------------------------------------- 小工具：焊接 / 连通域 */
function hashInts(a, b, c, d) {
  let h = Math.imul(a | 0, 0x9E3779B1) ^ Math.imul(b | 0, 0x85EBCA77) ^
          Math.imul(c | 0, 0xC2B2AE3D) ^ Math.imul(d | 0, 0x27D4EB2F);
  h ^= h >>> 15; h = Math.imul(h, 0x2C1B3C6D); h ^= h >>> 12;
  return h >>> 0;
}

/** 按位置焊接，返回每个顶点的位置类 id */
function weldPositions(pos, nv, eps = 1e-4) {
  let cap = 1; while (cap < nv * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const id = new Uint32Array(nv);
  const inv = 1 / eps;
  let n = 0;
  const rep = new Uint32Array(nv);
  for (let v = 0; v < nv; v++) {
    const x = Math.round(pos[v * 3] * inv), y = Math.round(pos[v * 3 + 1] * inv), z = Math.round(pos[v * 3 + 2] * inv);
    let h = hashInts(x, y, z, 7) & (cap - 1);
    for (;;) {
      const e = table[h];
      if (e === -1) { table[h] = n; rep[n] = v; id[v] = n++; break; }
      const r = rep[e];
      if (Math.round(pos[r * 3] * inv) === x && Math.round(pos[r * 3 + 1] * inv) === y &&
          Math.round(pos[r * 3 + 2] * inv) === z) { id[v] = e; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  return { id, n };
}

/** 三角形连通域（按焊接后的位置），返回每顶点的分量号 */
function components(pos, idx, nv) {
  const { id, n } = weldPositions(pos, nv);
  const parent = new Uint32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < idx.length; i += 3) {
    const a = find(id[idx[i]]), b = find(id[idx[i + 1]]), c = find(id[idx[i + 2]]);
    if (a !== b) parent[b] = a;
    const a2 = find(a), c2 = find(c);
    if (a2 !== c2) parent[c2] = a2;
  }
  const label = new Int32Array(n).fill(-1);
  const comp = new Uint32Array(nv);
  let nc = 0;
  for (let v = 0; v < nv; v++) {
    const r = find(id[v]);
    if (label[r] === -1) label[r] = nc++;
    comp[v] = label[r];
  }
  return { comp, nc };
}

/** 3x3 对称矩阵 Jacobi 特征分解 */
function eig3(m) {
  const a = [[m[0], m[1], m[2]], [m[1], m[3], m[4]], [m[2], m[4], m[5]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 40; it++) {
    let p = 0, q = 1, mx = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > mx) { mx = Math.abs(a[0][2]); p = 0; q = 2; }
    if (Math.abs(a[1][2]) > mx) { mx = Math.abs(a[1][2]); p = 1; q = 2; }
    if (mx < 1e-12) break;
    const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
    const c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) {
      const akp = a[k][p], akq = a[k][q];
      a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
    }
    for (let k = 0; k < 3; k++) {
      const apk = a[p][k], aqk = a[q][k];
      a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
    }
    for (let k = 0; k < 3; k++) {
      const vkp = v[k][p], vkq = v[k][q];
      v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
    }
  }
  const out = [0, 1, 2].map((i) => ({ val: a[i][i], vec: [v[0][i], v[1][i], v[2][i]] }));
  out.sort((x, y) => y.val - x.val);
  return out;
}

function pca(pos, verts) {
  let cx = 0, cy = 0, cz = 0;
  const n = verts.length;
  for (const v of verts) { cx += pos[v * 3]; cy += pos[v * 3 + 1]; cz += pos[v * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  const m = [0, 0, 0, 0, 0, 0];
  for (const v of verts) {
    const x = pos[v * 3] - cx, y = pos[v * 3 + 1] - cy, z = pos[v * 3 + 2] - cz;
    m[0] += x * x; m[1] += x * y; m[2] += x * z; m[3] += y * y; m[4] += y * z; m[5] += z * z;
  }
  return { c: [cx, cy, cz], e: eig3(m.map((x) => x / n)) };
}

/** 通用精确焊接（pos+nor+uv 完全一致才合并），用于非机械网格 */
function weldExact(d, keepNor, keepUv) {
  const { pos, nor, uv, idx, nv } = d;
  let cap = 1; while (cap < nv * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const remap = new Uint32Array(nv);
  const rep = new Uint32Array(nv);
  const pi = new Int32Array(pos.buffer, pos.byteOffset, nv * 3);
  const ni = keepNor && nor ? new Int32Array(nor.buffer, nor.byteOffset, nv * 3) : null;
  const ui = keepUv && uv ? new Int32Array(uv.buffer, uv.byteOffset, nv * 2) : null;
  let n = 0;
  for (let v = 0; v < nv; v++) {
    let h = hashInts(pi[v * 3], pi[v * 3 + 1], pi[v * 3 + 2], ni ? ni[v * 3] ^ (ni[v * 3 + 1] << 3) ^ (ni[v * 3 + 2] << 7) : 1);
    if (ui) h = hashInts(h, ui[v * 2], ui[v * 2 + 1], 3);
    h &= cap - 1;
    for (;;) {
      const e = table[h];
      if (e === -1) { table[h] = n; rep[n] = v; remap[v] = n++; break; }
      const r = rep[e];
      if (pi[r * 3] === pi[v * 3] && pi[r * 3 + 1] === pi[v * 3 + 1] && pi[r * 3 + 2] === pi[v * 3 + 2] &&
          (!ni || (ni[r * 3] === ni[v * 3] && ni[r * 3 + 1] === ni[v * 3 + 1] && ni[r * 3 + 2] === ni[v * 3 + 2])) &&
          (!ui || (ui[r * 2] === ui[v * 2] && ui[r * 2 + 1] === ui[v * 2 + 1]))) { remap[v] = e; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  const P = new Float32Array(n * 3), N = ni ? new Int8Array(n * 4) : null, U = ui ? new Float32Array(n * 2) : null;
  for (let k = 0; k < n; k++) {
    const v = rep[k];
    P[k * 3] = pos[v * 3]; P[k * 3 + 1] = pos[v * 3 + 1]; P[k * 3 + 2] = pos[v * 3 + 2];
    if (N) {
      N[k * 4] = Math.round(nor[v * 3] * 127); N[k * 4 + 1] = Math.round(nor[v * 3 + 1] * 127);
      N[k * 4 + 2] = Math.round(nor[v * 3 + 2] * 127);
    }
    if (U) { U[k * 2] = uv[v * 2]; U[k * 2 + 1] = uv[v * 2 + 1]; }
  }
  const I = n > 65535 ? new Uint32Array(idx.length) : new Uint16Array(idx.length);
  for (let i = 0; i < idx.length; i++) I[i] = remap[idx[i]];
  return { P, N, U, I, n, remap, rep };
}

/* -------------------------------------------------------------- 第一遍 */
const prims = [];
for (const nd of gltf.nodes) {
  if (nd.mesh === undefined) continue;
  const me = gltf.meshes[nd.mesh];
  me.primitives.forEach((p) => {
    const mat = gltf.materials[p.material];
    const layer = nd.extras?.web_layer || (nd.name.startsWith('WEB__') ? nd.name.split('__')[1] : 'MISC');
    prims.push({ node: nd.name, layer, mat: mat.name, matDef: mat, prim: p, cls: classify(mat.name) });
  });
}
console.log('prims', prims.length, 'by class',
  prims.reduce((o, p) => (o[p.cls] = (o[p.cls] || 0) + 1, o), {}));

const manifest = {
  version: 2, source: META.source, files: [],
  palette: [], layers: {}, raw: [], plumes: [], stars: [], nebulae: [], textures: {},
  stats: {},
};

/* 贴图导出 */
(gltf.images || []).forEach((im, i) => {
  const ext = im.mimeType === 'image/png' ? 'png' : 'jpg';
  const fn = `tex/${im.name.replace(/[^\w.-]/g, '_')}.${ext}`;
  fs.writeFileSync(path.join(OUT, fn), view(im.bufferView));
  manifest.textures[i] = fn;
});
const texOfMaterial = (md) => {
  const t = md.pbrMetallicRoughness?.baseColorTexture ?? md.emissiveTexture;
  if (!t) return null;
  return manifest.textures[gltf.textures[t.index].source] || null;
};

/* 调色板 */
const metaMat = new Map(META.materials.map((m) => [m.name, m]));
const paletteIndex = new Map();
const palId = (name) => {
  if (!paletteIndex.has(name)) {
    const m = metaMat.get(name) || {};
    paletteIndex.set(name, manifest.palette.length);
    manifest.palette.push({
      name, kind: m.kind || 'pbr', base: m.base || [0.4, 0.4, 0.4],
      metallic: m.metallic ?? 0.5, roughness: m.roughness ?? 0.5,
      emission: m.emission || [0, 0, 0], strength: m.emission_strength || 0,
      noise: m.noise_scale || 2.5,
    });
  }
  return paletteIndex.get(name);
};

/* ---------------------------------------------------- 非机械网格 -> base */
const base = files[0];
const OCC = new Map();
let rawTris = 0;
function buildRaw() {
for (const p of prims) {
  if (p.cls === 'hull') continue;
  const d = decodePrim(p.prim);
  const needUv = p.cls === 'galaxy' || p.cls === 'plume' || p.cls === 'raw';
  // 球体 / 椭球 / 星点的法线在着色器里由位置解析求出，不必存储
  const needNor = p.cls === 'plume';
  const w = weldExact(d, needNor, needUv);
  const rec = {
    name: p.node, layer: p.layer, material: p.mat, cls: p.cls,
    vc: w.n, ic: w.I.length, i32: w.I.BYTES_PER_ELEMENT === 4,
    po: base.push(w.P), io: base.push(w.I),
    tex: texOfMaterial(p.matDef),
  };
  if (w.N) rec.no = base.push(w.N);
  if (w.U) rec.uo = base.push(w.U);
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let v = 0; v < w.n; v++) for (let k = 0; k < 3; k++) {
    const x = w.P[v * 3 + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x;
  }
  rec.min = v3(mn); rec.max = v3(mx);
  rawTris += w.I.length / 3;

  if (p.cls === 'nebula') {
    const all = Array.from({ length: w.n }, (_, i) => i);
    const { c, e } = pca(w.P, all);
    const radii = e.map((ax) => {
      let r = 0;
      for (let v = 0; v < w.n; v++) {
        const t = Math.abs((w.P[v * 3] - c[0]) * ax.vec[0] + (w.P[v * 3 + 1] - c[1]) * ax.vec[1] + (w.P[v * 3 + 2] - c[2]) * ax.vec[2]);
        if (t > r) r = t;
      }
      return r;
    });
    rec.ellipsoid = { c: v3(c), axes: e.map((ax) => v3(ax.vec)), radii: v3(radii) };
    manifest.nebulae.push({ name: p.mat, ...rec.ellipsoid });
  }

  if (p.cls === 'star') {
    const { comp, nc } = components(w.P, w.I, w.n);
    const sum = new Float64Array(nc * 4);
    for (let v = 0; v < w.n; v++) {
      const c = comp[v] * 4;
      sum[c] += w.P[v * 3]; sum[c + 1] += w.P[v * 3 + 1]; sum[c + 2] += w.P[v * 3 + 2]; sum[c + 3]++;
    }
    const out = new Float32Array(nc * 4);
    for (let c = 0; c < nc; c++) {
      out[c * 4] = sum[c * 4] / sum[c * 4 + 3]; out[c * 4 + 1] = sum[c * 4 + 1] / sum[c * 4 + 3];
      out[c * 4 + 2] = sum[c * 4 + 2] / sum[c * 4 + 3];
    }
    for (let v = 0; v < w.n; v++) {
      const c = comp[v] * 4;
      const r = Math.hypot(w.P[v * 3] - out[c], w.P[v * 3 + 1] - out[c + 1], w.P[v * 3 + 2] - out[c + 2]);
      if (r > out[c + 3]) out[c + 3] = r;
    }
    manifest.stars.push({ material: p.mat, layer: p.layer, count: nc, off: base.push(out) });
  }

  if (p.cls === 'plume') {
    const { comp, nc } = components(w.P, w.I, w.n);
    const lists = Array.from({ length: nc }, () => []);
    for (let v = 0; v < w.n; v++) lists[comp[v]].push(v);
    const fx = new Uint8Array(w.n * 4);
    lists.forEach((verts, ci) => {
      const { c, e } = pca(w.P, verts);
      let ax = e[0].vec.slice();
      let tmin = 1e9, tmax = -1e9;
      const ts = new Float32Array(verts.length), rs = new Float32Array(verts.length);
      verts.forEach((v, k) => {
        const x = w.P[v * 3] - c[0], y = w.P[v * 3 + 1] - c[1], z = w.P[v * 3 + 2] - c[2];
        const t = x * ax[0] + y * ax[1] + z * ax[2];
        ts[k] = t; rs[k] = Math.hypot(x - ax[0] * t, y - ax[1] * t, z - ax[2] * t);
        if (t < tmin) tmin = t; if (t > tmax) tmax = t;
      });
      const len = Math.max(1e-4, tmax - tmin);
      // 哪一端更粗 → 那一端是喷口
      let ra = 0, na = 0, rb = 0, nb = 0, maxR = 0;
      for (let k = 0; k < verts.length; k++) {
        const u = (ts[k] - tmin) / len;
        if (u < 0.3) { ra += rs[k]; na++; } else if (u > 0.7) { rb += rs[k]; nb++; }
        if (rs[k] > maxR) maxR = rs[k];
      }
      let flip = (rb / Math.max(1, nb)) > (ra / Math.max(1, na));
      {
        // 喷口端判定：行星发动机取靠近地心的一端；飞船取贴近船体的一端
        const endA = [0, 1, 2].map((k) => c[k] + ax[k] * tmin), endB = [0, 1, 2].map((k) => c[k] + ax[k] * tmax);
        if (p.layer === '07_SPACESHIPS') {
          const occ = OCC.get(p.layer);
          const near = (e) => {
            let n = 0; const R = Math.max(2, Math.ceil(maxR * 2.5));
            const ix = Math.floor(e[0]), iy = Math.floor(e[1]), iz = Math.floor(e[2]);
            for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) for (let z = -R; z <= R; z++)
              if (occ && occ.has(`${ix + x},${iy + y},${iz + z}`)) n++;
            return n;
          };
          const na2 = near(endA), nb2 = near(endB);
          if (na2 !== nb2) flip = nb2 > na2;
        } else {
          flip = Math.hypot(...endB) < Math.hypot(...endA);
        }
      }
      if (flip) ax = ax.map((x) => -x);
      const baseT = flip ? tmax : tmin;
      const bp = [c[0] + e[0].vec[0] * baseT, c[1] + e[0].vec[1] * baseT, c[2] + e[0].vec[2] * baseT];
      const seed = (hashInts(Math.round(bp[0] * 50), Math.round(bp[1] * 50), Math.round(bp[2] * 50), 11) & 255);
      verts.forEach((v, k) => {
        let u = (ts[k] - tmin) / len; if (flip) u = 1 - u;
        fx[v * 4] = Math.round(u * 255);
        fx[v * 4 + 1] = Math.round(Math.min(1, rs[k] / Math.max(1e-5, maxR)) * 255);
        fx[v * 4 + 2] = seed;
        fx[v * 4 + 3] = 255;
      });
      manifest.plumes.push({ material: p.mat, layer: p.layer, base: v3(bp), dir: v3(ax), len: r4(len), radius: r4(maxR), seed, verts: verts.length });
    });
    rec.fo = base.push(fx);
  }
  manifest.raw.push(rec);
  console.log(`raw  ${p.cls.padEnd(6)} ${p.node}  v ${d.nv} -> ${w.n}  t ${w.I.length / 3}`);
}
}

/* ------------------------------------------------------------ 机械分块 */
function clusterLOD(qp, qn, nv, idx, G) {
  G = Math.max(2, Math.min(1000, G));
  const cs = 65535 / G;
  let cap = 1; while (cap < nv * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const keyA = new Int32Array(nv), keyB = new Int32Array(nv);
  const remap = new Uint32Array(nv);
  const sx = new Float64Array(nv), sy = new Float64Array(nv), sz = new Float64Array(nv);
  const snx = new Float64Array(nv), sny = new Float64Array(nv), snz = new Float64Array(nv);
  const cnt = new Uint32Array(nv), mats = new Int8Array(nv);
  let n = 0;
  for (let v = 0; v < nv; v++) {
    const x = qp[v * 3], y = qp[v * 3 + 1], z = qp[v * 3 + 2];
    const nx = qn[v * 4], ny = qn[v * 4 + 1], nz = qn[v * 4 + 2], m = qn[v * 4 + 3];
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const face = ax >= ay && ax >= az ? (nx < 0 ? 0 : 1) : ay >= az ? (ny < 0 ? 2 : 3) : (nz < 0 ? 4 : 5);
    const a = ((x + 32768) / cs | 0) + ((y + 32768) / cs | 0) * 1024 + ((z + 32768) / cs | 0) * 1048576;
    const b = m * 8 + face;
    let h = hashInts(a, b, 5, 9) & (cap - 1);
    for (;;) {
      const e = table[h];
      if (e === -1) { table[h] = n; keyA[n] = a; keyB[n] = b; mats[n] = m; remap[v] = n++; break; }
      if (keyA[e] === a && keyB[e] === b) { remap[v] = e; break; }
      h = (h + 1) & (cap - 1);
    }
    const c = remap[v];
    sx[c] += x; sy[c] += y; sz[c] += z; snx[c] += nx; sny[c] += ny; snz[c] += nz; cnt[c]++;
  }
  const P = new Int16Array(n * 3), N = new Int8Array(n * 4);
  for (let c = 0; c < n; c++) {
    P[c * 3] = Math.round(sx[c] / cnt[c]); P[c * 3 + 1] = Math.round(sy[c] / cnt[c]); P[c * 3 + 2] = Math.round(sz[c] / cnt[c]);
    const l = Math.hypot(snx[c], sny[c], snz[c]) || 1;
    N[c * 4] = Math.round(snx[c] / l * 127); N[c * 4 + 1] = Math.round(sny[c] / l * 127);
    N[c * 4 + 2] = Math.round(snz[c] / l * 127); N[c * 4 + 3] = mats[c];
  }
  // 三角形：去退化 + 去重
  let tcap = 1; while (tcap < idx.length) tcap <<= 1;
  const tt = new Int32Array(tcap).fill(-1);
  const I = new Uint32Array(idx.length);
  let ni = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a === b || b === c || a === c) continue;
    let lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
    let h = hashInts(lo, mid, hi, 13) & (tcap - 1);
    let dup = false;
    for (;;) {
      const e = tt[h];
      if (e === -1) { tt[h] = ni; break; }
      const x = I[e], y = I[e + 1], z = I[e + 2];
      const l2 = Math.min(x, y, z), h2 = Math.max(x, y, z), m2 = x + y + z - l2 - h2;
      if (l2 === lo && h2 === hi && m2 === mid) { dup = true; break; }
      h = (h + 1) & (tcap - 1);
    }
    if (dup) continue;
    I[ni] = a; I[ni + 1] = b; I[ni + 2] = c; ni += 3;
  }
  return { P, N, nv: n, I: I.subarray(0, ni) };
}

function compactIdx(I, nv) {
  if (nv > 65535) return I instanceof Uint32Array ? I : Uint32Array.from(I);
  return Uint16Array.from(I);
}

let hullStats = { chunks: 0, v0: 0, t0: 0, lodT: [0, 0, 0, 0], srcV: 0 };

function buildLayer(layer, lp) {
  // 合并解码
  let nv = 0, nt = 0;
  const dec = lp.map((p) => { const d = decodePrim(p.prim); nv += d.nv; nt += d.nf; return d; });
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  const idx = new Uint32Array(nt * 3), triMat = new Uint8Array(nt);
  let vo = 0, to = 0;
  dec.forEach((d, k) => {
    pos.set(d.pos, vo * 3);
    if (d.nor) nor.set(d.nor, vo * 3);
    for (let i = 0; i < d.idx.length; i++) idx[to * 3 + i] = d.idx[i] + vo;
    triMat.fill(palId(lp[k].mat), to, to + d.nf);
    vo += d.nv; to += d.nf;
    dec[k] = null;
  });
  hullStats.srcV += nv;
  if (layer === '07_SPACESHIPS') {
    const occ = new Set();
    for (let v = 0; v < nv; v++) occ.add(`${Math.floor(pos[v * 3])},${Math.floor(pos[v * 3 + 1])},${Math.floor(pos[v * 3 + 2])}`);
    OCC.set(layer, occ);
  }

  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (let v = 0; v < nv; v++) for (let k = 0; k < 3; k++) {
    const x = pos[v * 3 + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x;
  }
  const size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) + 1e-3;
  const leaves = [];
  const all = new Uint32Array(nt); for (let i = 0; i < nt; i++) all[i] = i;
  (function split(tris, ox, oy, oz, s) {
    if (tris.length <= MAX_TRIS || s <= MIN_LEAF) { if (tris.length) leaves.push(tris); return; }
    const h = s / 2, mxh = ox + h, myh = oy + h, mzh = oz + h;
    const counts = new Uint32Array(8), code = new Uint8Array(tris.length);
    for (let k = 0; k < tris.length; k++) {
      const t = tris[k] * 3, a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const cx = (pos[a] + pos[b] + pos[c]) / 3, cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
      const o = (cx >= mxh ? 1 : 0) | (cy >= myh ? 2 : 0) | (cz >= mzh ? 4 : 0);
      code[k] = o; counts[o]++;
    }
    const kids = Array.from(counts, (n) => new Uint32Array(n));
    const fill = new Uint32Array(8);
    for (let k = 0; k < tris.length; k++) kids[code[k]][fill[code[k]]++] = tris[k];
    for (let o = 0; o < 8; o++) split(kids[o], ox + (o & 1 ? h : 0), oy + (o & 2 ? h : 0), oz + (o & 4 ? h : 0), h);
  })(all, mn[0], mn[1], mn[2], size);

  const chunks = [];
  for (const tris of leaves) {
    let a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9];
    for (let k = 0; k < tris.length; k++) for (let j = 0; j < 3; j++) {
      const v = idx[tris[k] * 3 + j] * 3;
      for (let c = 0; c < 3; c++) { const x = pos[v + c]; if (x < a[c]) a[c] = x; if (x > b[c]) b[c] = x; }
    }
    const cen = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const half = Math.max(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + 1e-4;
    const sc = 32767 / half;
    const nc = tris.length * 3;
    let cap = 1; while (cap < nc * 2) cap <<= 1;
    const table = new Int32Array(cap).fill(-1);
    const qp = new Int16Array(nc * 3), qn = new Int8Array(nc * 4), I = new Uint32Array(nc);
    let n = 0, ni = 0;
    const tri = [0, 0, 0];
    for (let k = 0; k < tris.length; k++) {
      const t = tris[k], m = triMat[t];
      for (let j = 0; j < 3; j++) {
        const v = idx[t * 3 + j] * 3;
        const x = Math.round((pos[v] - cen[0]) * sc), y = Math.round((pos[v + 1] - cen[1]) * sc), z = Math.round((pos[v + 2] - cen[2]) * sc);
        const nx = Math.round(nor[v] * 127), ny = Math.round(nor[v + 1] * 127), nz = Math.round(nor[v + 2] * 127);
        let h = hashInts(x + y * 65536, z + m * 65536, nx + ny * 256 + nz * 65536, 1) & (cap - 1);
        for (;;) {
          const e = table[h];
          if (e === -1) {
            table[h] = n;
            qp[n * 3] = x; qp[n * 3 + 1] = y; qp[n * 3 + 2] = z;
            qn[n * 4] = nx; qn[n * 4 + 1] = ny; qn[n * 4 + 2] = nz; qn[n * 4 + 3] = m;
            tri[j] = n++; break;
          }
          if (qp[e * 3] === x && qp[e * 3 + 1] === y && qp[e * 3 + 2] === z &&
              qn[e * 4] === nx && qn[e * 4 + 1] === ny && qn[e * 4 + 2] === nz && qn[e * 4 + 3] === m) { tri[j] = e; break; }
          h = (h + 1) & (cap - 1);
        }
      }
      if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
      I[ni++] = tri[0]; I[ni++] = tri[1]; I[ni++] = tri[2];
    }
    const L0 = { P: qp.subarray(0, n * 3), N: qn.subarray(0, n * 4), nv: n, I: I.subarray(0, ni) };
    const levels = [L0];
    if (ni / 3 > 400) {
      for (const cell of LOD_CELLS) {
        const prev = levels.findLast((x) => x);
        const c = clusterLOD(L0.P, L0.N, L0.nv, L0.I, Math.round(half * 2 / cell));
        levels.push(c.I.length < prev.I.length * 0.8 && c.I.length >= 12 ? c : null);
      }
    }
    const lods = [];
    levels.forEach((L, li) => {
      if (!L) { lods.push(null); return; }
      // 小块没有独立 LOD：L0 直接进 base，首屏即全精度
      const coarsest = levels.findLastIndex((x) => x);
      const II = compactIdx(L.I, L.nv);
      const i32 = II.BYTES_PER_ELEMENT === 4;
      const fi = li === coarsest ? 0
        : li === 0 ? hullPartFile(layer, L.nv * 10 + II.length * (i32 ? 4 : 2))
        : fileFor(`hull_L${li}.bin`);
      const f = files[fi];
      lods.push({ f: fi, vc: L.nv, ic: II.length, i32,
        po: f.push(L.P), no: f.push(L.N), io: f.push(II) });
      hullStats.lodT[li] += II.length / 3;
    });
    // 缺失级别向更精细一级回退
    for (let li = 1; li < 4; li++) if (lods[li] === undefined || lods[li] === null) lods[li] = -1;
    chunks.push({ c: v3(cen), h: r4(half), min: v3(a), max: v3(b), lods });
    hullStats.chunks++; hullStats.v0 += n; hullStats.t0 += ni / 3;
  }
  manifest.layers[layer] = { min: v3(mn), max: v3(mx), chunks, srcVerts: nv, srcTris: nt,
    nodes: lp.map((p) => p.node) };
  console.log(`hull ${layer}: prims ${lp.length} v ${nv} t ${nt} -> chunks ${chunks.length}`);
}

fileFor('hull_L2.bin'); fileFor('hull_L1.bin');
const hullLayers = [...new Set(prims.filter((p) => p.cls === 'hull').map((p) => p.layer))].sort();
for (const layer of hullLayers) buildLayer(layer, prims.filter((p) => p.cls === 'hull' && p.layer === layer));
buildRaw();

/* ---------------------------------------------------------------- 写出 */
manifest.lodCells = LOD_CELLS;
manifest.files = files.map((f) => ({ name: f.name, bytes: f.write() }));
manifest.stats = {
  srcVerts: META.glb.gltf_verts, srcTris: META.glb.gltf_tris,
  hull: hullStats, rawTris,
  plumes: manifest.plumes.length, stars: manifest.stars.reduce((s, x) => s + x.count, 0),
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest));
console.log('FILES', manifest.files.map((f) => `${f.name} ${(f.bytes / 1048576).toFixed(1)}MB`).join(' | '));
console.log('STATS', JSON.stringify(manifest.stats));
