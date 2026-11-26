/* 「活着的宇宙」：不属于任何原模型、但让空间有尺度与生气的附加动态
     星际尘埃   相机周围循环的微粒，移动镜头时产生视差
     穿梭机     沿设计好的弧线往返于空间站 / 太空电梯 / 舰队 / 地表之间的灯点（带拖尾）
     轨道设施   08 图层整体绕地轴缓慢公转 */
import * as THREE from 'three';
import { LIGHT } from './lighting.js';
import { ENGINE } from './engines.js';

export function makeDust(count = 2600) {
  const pos = new Float32Array(count * 3), dat = new Float32Array(count * 2);
  let s = 99;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < count; i++) {
    pos.set([rnd(), rnd(), rnd()], i * 3);
    dat.set([0.4 + rnd() * 1.4, rnd()], i * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDat', new THREE.BufferAttribute(dat, 2));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx, uSunDir: LIGHT.uSunDir, uBox: { value: 70 } },
    vertexShader: /* glsl */`
      attribute vec2 aDat; uniform float uTime, uPx, uBox; uniform vec3 uSunDir; varying float vI;
      void main(){
        vec3 drift = vec3(0.11, 0.03, -0.07) * uTime * (0.4 + aDat.y);
        vec3 p = mod(position * uBox + drift - cameraPosition, uBox) - uBox * 0.5;
        float d = length(p);
        vec4 mv = viewMatrix * vec4(p + cameraPosition, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = 0.035 * aDat.x * uPx / max(-mv.z, 0.2);
        gl_PointSize = clamp(px, 1.0, 5.0);
        // 太近（会糊成大圆斑）和太远都淡出；逆光时更亮（前向散射）
        float fwd = pow(max(dot(normalize(p), -uSunDir), 0.0), 6.0);
        vI = smoothstep(0.6, 3.0, d) * (1.0 - smoothstep(uBox * 0.30, uBox * 0.5, d)) * clamp(px, 0.2, 1.0) * (0.10 + 0.9 * fwd) * aDat.x;
      }`,
    fragmentShader: /* glsl */`
      varying float vI;
      void main(){ vec2 q = gl_PointCoord - 0.5; float a = exp(-dot(q, q) * 14.0); gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * a * vI * 0.55, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.renderOrder = 14; pts.name = 'SpaceDust';
  return pts;
}

/* 穿梭机：每艘 = 5 个沿同一条贝塞尔弧线、相位依次滞后的点（头亮尾暗） */
export function makeShuttles(hubs, count = 64) {
  const TRAIL = 5, n = count * TRAIL;
  const A = new Float32Array(n * 3), B = new Float32Array(n * 3), C = new Float32Array(n * 3), D = new Float32Array(n * 4);
  let s = 4242;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const jit = (v, k) => v.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(k));
  for (let i = 0; i < count; i++) {
    const ia = Math.floor(rnd() * hubs.length);
    let ib = Math.floor(rnd() * hubs.length);
    if (ib === ia) ib = (ia + 1) % hubs.length;
    const a = jit(hubs[ia].p, hubs[ia].r), b = jit(hubs[ib].p, hubs[ib].r);
    // 控制点外推到两端更高的轨道上，弧线永远绕开地球
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const rad = Math.max(a.length(), b.length(), 44) * (1.05 + rnd() * 0.3);
    const c = (mid.lengthSq() < 1 ? new THREE.Vector3(0, 1, 0) : mid.clone().normalize()).multiplyScalar(rad * 1.25);
    const speed = (0.012 + rnd() * 0.02) * (60 / Math.max(30, a.distanceTo(b)));
    const phase = rnd(), warm = rnd() < 0.55 ? 1 : 0;
    for (let k = 0; k < TRAIL; k++) {
      const j = (i * TRAIL + k);
      A.set([a.x, a.y, a.z], j * 3); B.set([b.x, b.y, b.z], j * 3); C.set([c.x, c.y, c.z], j * 3);
      D.set([phase, speed, k, warm], j * 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(A, 3));
  g.setAttribute('aB', new THREE.BufferAttribute(B, 3));
  g.setAttribute('aC', new THREE.BufferAttribute(C, 3));
  g.setAttribute('aD', new THREE.BufferAttribute(D, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: LIGHT.uTime, uPx: ENGINE.uPx },
    vertexShader: /* glsl */`
      attribute vec3 aB, aC; attribute vec4 aD; uniform float uTime, uPx; varying vec3 vC;
      void main(){
        // 往返：0→1→0，两端平滑减速
        float f = fract(aD.x + uTime * aD.y) * 2.0;
        float dirSign = f > 1.0 ? -1.0 : 1.0;
        f = f > 1.0 ? 2.0 - f : f;
        f = clamp(f - dirSign * aD.z * 0.006, 0.0, 1.0);
        f = f * f * (3.0 - 2.0 * f);
        vec3 p = mix(mix(position, aC, f), mix(aC, aB, f), f);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = 0.10 * uPx / max(-mv.z, 0.2);
        gl_PointSize = clamp(px, 1.4, 7.0) * (1.0 - aD.z * 0.13);
        float blink = aD.z < 0.5 ? 0.75 + 0.25 * step(0.5, fract(uTime * 1.3 + aD.x * 7.0)) : 1.0;
        vec3 col = aD.w > 0.5 ? vec3(1.0, 0.62, 0.28) : vec3(0.45, 0.78, 1.0);
        vC = col * blink * (aD.z < 0.5 ? 5.0 : 1.6 / (aD.z + 0.6)) * clamp(px / 1.4, 0.25, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vC;
      void main(){ vec2 q = gl_PointCoord - 0.5; gl_FragColor = vec4(vC * exp(-dot(q, q) * 16.0), 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.renderOrder = 15; pts.name = 'Shuttles';
  return pts;
}
