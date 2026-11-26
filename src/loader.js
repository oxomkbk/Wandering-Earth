/* 资产加载：manifest + 分文件二进制流。几何直接以 TypedArray 视图挂到 ArrayBuffer 上，
   没有 Draco 解码、没有逐顶点拷贝。 */
import * as THREE from 'three';

const BASE = './assets/scene/';

export async function loadManifest() {
  const r = await fetch(BASE + 'manifest.json');
  if (!r.ok) throw new Error('manifest.json HTTP ' + r.status + '（请先运行 node tools/build_scene.mjs）');
  return r.json();
}

/** 带进度的二进制下载，直接写入预分配的 ArrayBuffer */
export async function fetchBin(name, expected, onProgress) {
  const r = await fetch(BASE + name);
  if (!r.ok) throw new Error(name + ' HTTP ' + r.status);
  const total = Number(r.headers.get('content-length')) || expected;
  if (!r.body || !total) return r.arrayBuffer();
  const out = new Uint8Array(total);
  const reader = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > out.length) throw new Error(name + ' 长度超出预期');
    out.set(value, got);
    got += value.length;
    onProgress?.(got, total);
  }
  return out.buffer;
}

export function loadTexture(file, { srgb = true, repeat = false } = {}) {
  const t = new THREE.TextureLoader().load(BASE + file);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** 机械分块几何：Int16 位置 + Int8 法线/材质号（交错） */
export function hullGeometry(buf, lod) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Int16Array(buf, lod.po, lod.vc * 3), 3, true));
  const ib = new THREE.InterleavedBuffer(new Int8Array(buf, lod.no, lod.vc * 4), 4);
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(ib, 3, 0, true));
  g.setAttribute('aMat', new THREE.InterleavedBufferAttribute(ib, 1, 3, false));
  g.setIndex(new THREE.BufferAttribute(
    lod.i32 ? new Uint32Array(buf, lod.io, lod.ic) : new Uint16Array(buf, lod.io, lod.ic), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.7321);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  return g;
}

/** 非机械网格几何 */
export function rawGeometry(buf, rec) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, rec.po, rec.vc * 3), 3));
  if (rec.no !== undefined) {
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, rec.no, rec.vc * 4), 4, true));
  }
  if (rec.uo !== undefined) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, rec.uo, rec.vc * 2), 2));
  if (rec.fo !== undefined) g.setAttribute('aFx', new THREE.BufferAttribute(new Uint8Array(buf, rec.fo, rec.vc * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(
    rec.i32 ? new Uint32Array(buf, rec.io, rec.ic) : new Uint16Array(buf, rec.io, rec.ic), 1));
  const mn = new THREE.Vector3(...rec.min), mx = new THREE.Vector3(...rec.max);
  g.boundingBox = new THREE.Box3(mn, mx);
  g.boundingSphere = new THREE.Sphere(mn.clone().add(mx).multiplyScalar(0.5), mn.distanceTo(mx) * 0.5);
  return g;
}
