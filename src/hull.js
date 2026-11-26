/* 机械结构系统：发动机 / 空间站 / 飞船 / 电梯等全部工业模型。
   - 单一 PBR 材质 + 调色板纹理：每个分块一次 draw call，所有材质共用一个 shader
   - 程序化细节：分缝面板、逐板色差、油污磨损、拉丝微法线、功能灯动画
   - 每帧做 视锥 + 地平线遮挡 剔除，并按屏幕误差选择 LOD */
import * as THREE from 'three';
import { LIGHT, LIGHT_PARS, LIGHT_STD_INJECT, PLANET_R, FLEET_GLSL } from './lighting.js';
import { hullGeometry } from './loader.js';

/* 材质外观表：[类型, 面板密度(格/单位), 磨损, 发光模式, 发光倍率, 基色倍率]
   发光模式 1 能量流 2 暖光窗 3 警示闪烁 4 导航呼吸 5 熔岩裂隙 6 离子恒亮 */
const LOOKS = {
  M01_Deep_space_steel:           { panel: 2.2, wear: 0.75, tint: 1.9 },
  M02_Brushed_titanium:           { panel: 1.6, wear: 0.55, tint: 1.45 },
  M03_Black_industrial_armor:     { panel: 1.2, wear: 0.8, tint: 2.4, rough: 0.5 },
  M04_Ceramic_thermal_tiles:      { panel: 5.0, wear: 0.5, tint: 1.15 },
  M05_Heat_aged_copper:           { panel: 0.0, wear: 0.9, tint: 2.0, heat: 1 },
  M06_Gold_foil_insulation:       { panel: 7.0, wear: 0.2, tint: 1.6, foil: 1 },
  M07_Fractured_glacier:          { panel: 0.0, wear: 0.3, tint: 1.25, ice: 1 },
  M08_Stencil_white:              { panel: 0.0, wear: 0.45, tint: 1.0 },
  M09_Safety_orange:              { panel: 0.0, wear: 0.6, tint: 1.1 },
  M10_Photovoltaic_blue:          { panel: 9.0, wear: 0.1, tint: 2.2, pv: 1 },
  M11_Cockpit_glass:              { panel: 0.0, wear: 0.0, tint: 1.6, glass: 1 },
  M12_Ion_blue_white:             { mode: 6, glow: 9.0 },
  M13_Energy_cyan:                { mode: 1, glow: 5.0 },
  M14_Warning_vermilion:          { mode: 3, glow: 7.0 },
  M15_Industrial_warm_light:      { mode: 2, glow: 5.5 },
  M19_Equatorial_navigation_blue: { mode: 4, glow: 6.0 },
  M20_Hydraulic_chrome:           { panel: 0.0, wear: 0.25, tint: 1.5 },
  M21_Heavy_armor_graphite:       { panel: 1.4, wear: 0.7, tint: 2.2 },
  M22_Offwhite_industrial_paint:  { panel: 1.8, wear: 0.7, tint: 1.05 },
  M23_Oxidized_heat_shield:       { panel: 3.0, wear: 0.9, tint: 1.9, heat: 1 },
  M24_Nonslip_service_deck:       { panel: 6.0, wear: 0.6, tint: 2.0 },
  M25_Nozzle_refractory_alloy:    { panel: 0.0, wear: 0.8, tint: 1.7, heat: 1 },
  M26_Ceramic_composite_panels:   { panel: 3.0, wear: 0.45, tint: 1.25 },
  V5_Flagship_Ceramic_Armor:      { panel: 1.5, wear: 0.5, tint: 1.25 },
  V5_Flagship_Graphite:           { panel: 1.5, wear: 0.6, tint: 2.6 },
  V6_Recessed_Panel_Seams:        { panel: 0.0, wear: 0.3, tint: 2.0 },
  V6_Subtle_Ceramic_Panels:       { panel: 2.5, wear: 0.5, tint: 1.5 },
  V10_Compacted_Snow_And_Ice:     { panel: 0.0, wear: 0.4, tint: 2.3, ice: 1 },
  V10_Habitation_Insulated_Panels:{ panel: 4.0, wear: 0.55, tint: 1.3 },
  V10_Underground_City_Armor:     { panel: 2.5, wear: 0.7, tint: 1.7 },
  V10_Lunar_Exposed_Thermal_Fissures: { mode: 5, glow: 6.0 },
  V10_Lunar_Fracture_Rock:        { panel: 0.0, wear: 1.0, tint: 1.5, rock: 1 },
  V10_Rescue_Orange_Paint:        { panel: 2.0, wear: 0.6, tint: 1.15 },
  V10_City_LowIntensity_Warm_Windows: { mode: 2, glow: 4.0 },
};

function buildPalette(palette) {
  const W = 64, H = 4;
  const d = new Float32Array(W * H * 4);
  palette.forEach((p, i) => {
    const L = LOOKS[p.name] || { panel: 1.5, wear: 0.5, tint: 1.5 };
    const t = L.tint ?? 1;
    const emissive = !!L.mode;
    const type = L.ice ? 1 : L.pv ? 2 : L.glass ? 3 : L.foil ? 4 : L.heat ? 5 : L.rock ? 6 : 0;
    // 第 0 行：基色 + 金属度
    d.set(emissive ? [0.02, 0.02, 0.025, 0.0]
      : [Math.min(0.92, p.base[0] * t), Math.min(0.92, p.base[1] * t), Math.min(0.92, p.base[2] * t),
         L.ice || L.rock ? 0.0 : Math.min(1, p.metallic)], i * 4);
    // 第 1 行：自发光 + 粗糙度
    const g = emissive ? L.glow : 0;
    d.set([p.emission[0] * g, p.emission[1] * g, p.emission[2] * g, L.rough ?? p.roughness], (W + i) * 4);
    // 第 2 行：类型 / 面板密度 / 磨损 / 发光模式
    d.set([type, L.panel ?? 0, L.wear ?? 0, L.mode ?? 0], (2 * W + i) * 4);
  });
  const tex = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

const HULL_FRAG_PARS = /* glsl */`
varying float vMat;
varying vec3 vLPos;
uniform sampler2D uPalette;
uniform float uDetail;
vec3 hBump; vec3 hEmis; float hRough; float hMetal;
`;

const HULL_FRAG_COLOR = /* glsl */`
{
  int mi = int(vMat + 0.5);
  vec4 P0 = texelFetch(uPalette, ivec2(mi, 0), 0);
  vec4 P1 = texelFetch(uPalette, ivec2(mi, 1), 0);
  vec4 P2 = texelFetch(uPalette, ivec2(mi, 2), 0);
  vec3 base = P0.rgb; hMetal = P0.a; hRough = P1.a; hEmis = P1.rgb; hBump = vec3(0.0);
  vec3 lp = vLPos;
  float dist = length(vViewPosition);
  int type = int(P2.x + 0.5);
  float wear = P2.z, mode = P2.w;

  // 导数与纹理采样放在分支外，避免非一致控制流里的隐式导数
  // 远处亚像素三角形的导数可能为 0：不能直接 normalize，否则 NaN 会被辉光放大成黑斑
  vec3 ng = cross(dFdx(lp), dFdy(lp));
  float ngl = length(ng);
  ng = ngl > 1e-12 ? ng / ngl : vec3(0.0, 1.0, 0.0);
  vec3 an = abs(ng);
  vec2 tuv = an.x > an.y && an.x > an.z ? lp.yz : (an.y > an.z ? lp.xz : lp.xy);
  vec2 tfw = fwidth(tuv);
  float n1 = texture(uNoise3, lp * 0.09).r;
  vec4 nz = texture(uNoise3, lp * 0.71 + 0.31);
  vec4 nf = texture(uNoise3, lp * 6.3);

  if (mode < 0.5) {
    // 分缝面板 + 逐板色差
    float ps = P2.y;
    if (ps > 0.0 && uDetail > 0.5) {
      vec2 g = tuv * ps + floor(dot(ng, vec3(1.0, 2.0, 4.0)) * 1.5) * 7.31;
      vec2 fw = tfw * ps;
      float aa = max(fw.x, fw.y);
      float fade = 1.0 - smoothstep(0.18, 0.6, aa);
      vec2 id = floor(g), f = fract(g);
      float h = hash21(id);
      // 部分面板再对半切一刀，打破规则网格
      if (h > 0.55) { f.x = fract(f.x * 2.0); id.x += 0.5 * step(0.5, fract(g.x)); }
      float h2 = hash21(id + 17.0);
      vec2 e = min(f, 1.0 - f);
      float seam = 1.0 - smoothstep(0.0, 0.03 + aa, min(e.x, e.y));
      base *= mix(1.0, 0.80 + 0.40 * h2, fade);
      hRough = clamp(hRough + (h2 - 0.5) * 0.26 * fade, 0.06, 1.0);
      base *= 1.0 - 0.6 * seam * fade;
      hRough = mix(hRough, 0.9, seam * fade * 0.7);
    }

    // 油污 / 积尘 / 掉漆
    float dirt = smoothstep(0.38, 0.78, n1 * 0.55 + nz.g * 0.45);
    base *= mix(1.0, 0.55, dirt * wear);
    hRough = mix(hRough, min(1.0, hRough + 0.32), dirt * wear);
    float chip = smoothstep(0.80, 0.9, nf.b * 0.6 + nz.b * 0.4) * wear;
    base = mix(base, base * 0.45 + 0.05, chip * (1.0 - hMetal));
    hRough = clamp(hRough + (nf.a - 0.5) * 0.14, 0.05, 1.0);

    if (type == 1) {               // 冰 / 雪：冷色次表面感 + 霜
      float fr = smoothstep(0.35, 0.75, nz.r);
      base = mix(base, vec3(0.78, 0.88, 0.97), fr * 0.55);
      hRough = mix(0.22, 0.75, fr);
      hEmis += vec3(0.010, 0.022, 0.040) * (1.0 - fr);
    } else if (type == 2) {        // 光伏板：电池片栅线 + 镜面蓝
      vec2 g = tuv * 26.0; vec2 fw = tfw * 26.0;
      float fade = 1.0 - smoothstep(0.2, 0.6, max(fw.x, fw.y));
      vec2 e = min(fract(g), 1.0 - fract(g));
      float grid = 1.0 - smoothstep(0.0, 0.06 + max(fw.x, fw.y), min(e.x, e.y));
      base = mix(base, vec3(0.55, 0.62, 0.72), grid * fade * 0.5);
      hMetal = 0.85; hRough = mix(0.16, 0.5, grid * fade);
    } else if (type == 3) {        // 座舱玻璃
      hMetal = 0.9; hRough = 0.06; base = vec3(0.05, 0.11, 0.16);
    } else if (type == 4) {        // 金箔：褶皱
      hBump += (nf.rgb - 0.5) * 0.45;
      hRough = 0.24;
    } else if (type == 5) {        // 受热金属：回火色
      float heat = smoothstep(0.3, 0.8, nz.r * 0.6 + n1 * 0.4);
      base = mix(base, base * vec3(0.55, 0.62, 1.25), heat * 0.35);
      base = mix(base, base * vec3(1.35, 0.82, 0.5), (1.0 - heat) * 0.25);
    } else if (type == 6) {        // 岩石
      hBump += (nf.rgb - 0.5) * 0.6 + (nz.rgb - 0.5) * 0.5;
      base *= 0.6 + 0.8 * nz.r;
      hRough = 0.95;
    }

    // 舱窗灯：只出现在深色装甲上，成簇分布（像有人在里面工作的舱段），
    // 远到亚像素时退化为平均亮度，避免闪烁；少数窗格缓慢明灭
    float darkM = 1.0 - smoothstep(0.07, 0.22, dot(P0.rgb, vec3(0.333)));
    if (type == 0 && darkM > 0.0 && uDetail > 0.5) {
      vec2 wg = tuv * vec2(6.0, 2.6) + floor(dot(ng, vec3(1.0, 2.0, 4.0)) * 1.5) * 3.7;
      vec2 wfw = tfw * vec2(6.0, 2.6);
      float aa = max(wfw.x, wfw.y);
      vec2 wid = floor(wg), wf = fract(wg);
      float cluster = smoothstep(0.44, 0.66, n1 * 0.65 + nz.r * 0.35);
      float hw = hash21(wid * 1.37 + 11.0);
      float lit = step(0.50, hw) * cluster;
      float e = aa + 0.03;
      float rect = smoothstep(0.30 - e, 0.30, wf.x) * smoothstep(0.70 + e, 0.70, wf.x) * smoothstep(0.34 - e, 0.34, wf.y) * smoothstep(0.66 + e, 0.66, wf.y);
      float cov = mix(rect, 0.16, smoothstep(0.30, 0.9, aa)) * (1.0 - smoothstep(1.5, 4.0, aa) * 0.6);
      float h2 = hash21(wid + 3.0);
      vec3 wc = h2 > 0.78 ? vec3(0.55, 0.82, 1.0) : mix(vec3(1.0, 0.62, 0.30), vec3(1.0, 0.82, 0.55), h2);
      float flick = h2 > 0.93 ? 0.5 + 0.5 * step(0.5, fract(uTime * 0.13 + h2 * 17.0)) : 1.0;
      hEmis += wc * lit * cov * darkM * flick * 4.6;
      base *= 1.0 - 0.6 * lit * cov;
    }
    // 拉丝 / 锤纹微法线：只在近处生效
    float near = 1.0 - smoothstep(12.0, 60.0, dist);
    hBump += (nf.rgb - 0.5) * 0.07 * near * (0.4 + hMetal);
  } else {
    float k = 1.0;
    if (mode < 1.5) {              // 能量导管：沿结构流动的脉冲
      float ph = dot(lp, vec3(0.9, 1.3, 0.7)) * 1.4 - uTime * 2.4;
      float s = 0.5 + 0.5 * sin(ph);
      k = 0.45 + 0.75 * s * s * s + 0.25 * nz.g;
    } else if (mode < 2.5) {       // 工业暖光：每盏灯各自缓慢呼吸，少数频闪
      float c = hash31(floor(lp * 3.0));
      k = 0.72 + 0.28 * sin(uTime * (0.5 + c * 1.6) + c * 40.0);
      if (c > 0.94) k *= step(0.35, fract(uTime * 0.7 + c * 9.0));
      hEmis *= mix(vec3(1.0, 0.86, 0.72), vec3(1.0, 1.0, 1.0), c);
    } else if (mode < 3.5) {       // 警示灯：短促闪烁，相位按位置错开
      float c = hash31(floor(lp * 0.6));
      float t = fract(uTime * 0.6 + c);
      k = 0.10 + 1.7 * (smoothstep(0.0, 0.03, t) * (1.0 - smoothstep(0.10, 0.22, t)));
    } else if (mode < 4.5) {       // 导航灯：慢呼吸
      k = 0.55 + 0.45 * sin(uTime * 0.9 + dot(lp, vec3(0.21)));
    } else if (mode < 5.5) {       // 熔岩裂隙
      k = 0.35 + 1.5 * nz.r * (0.8 + 0.2 * sin(uTime * 0.7 + n1 * 30.0));
    } else {
      k = 0.9 + 0.1 * sin(uTime * 7.0 + lp.x * 3.0);
    }
    hEmis *= k;
    hRough = 0.5; hMetal = 0.0;
  }
  diffuseColor.rgb = base;
}
`;

export function makeHullMaterial(paletteTex, sway = false) {
  const mat = new THREE.MeshStandardMaterial({ side: THREE.FrontSide, envMapIntensity: 1.0 });
  mat.userData.uniforms = { uPalette: { value: paletteTex }, uDetail: { value: 1 }, uLayerInv: { value: new THREE.Matrix4() } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, LIGHT, mat.userData.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aMat;
        uniform mat4 uLayerInv;
        uniform float uTime; uniform vec3 uFleetDir;
        ${FLEET_GLSL}
        varying float vMat; varying vec3 vWPos; varying vec3 vLPos;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp4 = modelMatrix * vec4(transformed, 1.0);
        vLPos = (uLayerInv * wp4).xyz; vMat = aMat;
        ${sway ? `// 舰队编队漂移：纹理坐标（vLPos）用静止位置，避免面板细节在船体上“游动”
        wp4.xyz += fleetSway(wp4.xyz, uTime, uFleetDir);
        mvPosition = viewMatrix * wp4;
        gl_Position = projectionMatrix * mvPosition;` : ''}
        vWPos = wp4.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\n' + LIGHT_PARS + HULL_FRAG_PARS)
      .replace('#include <color_fragment>', HULL_FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = hRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = hMetal;')
      .replace('#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = normal + (viewMatrix * vec4(hBump, 0.0)).xyz;
        // LOD 聚类后少数顶点的平均法线为零，normalize 得到 NaN（MSAA 外插时更明显）：改用几何面法线
        if ((floatBitsToUint(normal.x) & 0x7f800000u) == 0x7f800000u || (floatBitsToUint(normal.y) & 0x7f800000u) == 0x7f800000u ||
            (floatBitsToUint(normal.z) & 0x7f800000u) == 0x7f800000u || dot(normal, normal) < 1e-8)
          normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        normal = normalize(normal);`)
      .replace('#include <opaque_fragment>', '// 半浮点缓冲上限 65504：极光滑金属的镜面高光可能溢出成 Inf\noutgoingLight = min(outgoingLight, vec3(16000.0));\n#include <opaque_fragment>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = hEmis;')
      .replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\n' + LIGHT_STD_INJECT);
  };
  mat.customProgramCacheKey = () => 'hull_v6' + (sway ? '_sway' : '');
  return mat;
}

/* 阴影 / 深度用的极简材质（量化位置由 modelMatrix 还原，无需特殊处理） */
export const DEPTH_MAT = new THREE.ShaderMaterial({
  vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'void main(){ gl_FragColor = vec4(1.0); }',
  side: THREE.DoubleSide, colorWrite: false,
});

const _v = new THREE.Vector3(), _s = new THREE.Sphere(), _f = new THREE.Frustum(), _m = new THREE.Matrix4();

export class HullSystem {
  constructor(manifest, scene) {
    this.manifest = manifest;
    this.palette = buildPalette(manifest.palette);
    this.layers = new Map();
    this.cells = [0, ...manifest.lodCells];
    this.errPx = 1.5;
    this.horizon = true;
    this.stats = { chunks: 0, drawn: 0, tris: 0, lod: [0, 0, 0, 0] };
    this.root = new THREE.Group();
    this.root.name = 'HULL';
    scene.add(this.root);
    for (const [name, L] of Object.entries(manifest.layers)) {
      const group = new THREE.Group();
      group.name = name;
      const material = makeHullMaterial(this.palette, name === '07_SPACESHIPS');
      const chunks = L.chunks.map((c) => {
        const mesh = new THREE.Mesh(undefined, material);
        mesh.position.fromArray(c.c);
        mesh.scale.setScalar(c.h);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        mesh.visible = false;
        mesh.layers.enable(1);            // 第 1 层 = 阴影投射者
        group.add(mesh);
        const mn = new THREE.Vector3(...c.min), mx = new THREE.Vector3(...c.max);
        const center = mn.clone().add(mx).multiplyScalar(0.5);
        // lods[i] 为 -1 表示沿用更精细的一级
        const src = c.lods.map((l, i) => (l === -1 || l === null ? null : l));
        return { mesh, src, geo: [null, null, null, null], center, radius: mn.distanceTo(mx) * 0.5, wc: center.clone(), cur: -1 };
      });
      this.root.add(group);
      this.layers.set(name, { name, group, material, chunks, dynamic: false, tris: L.srcTris });
      this.stats.chunks += chunks.length;
    }
  }

  /** 某个二进制文件到位：为引用它的 LOD 建几何 */
  attach(fileIdx, buf) {
    let n = 0;
    for (const L of this.layers.values()) for (const c of L.chunks) {
      c.src.forEach((l, i) => {
        if (l && l.f === fileIdx && !c.geo[i]) { c.geo[i] = hullGeometry(buf, l); n++; }
      });
    }
    return n;
  }

  /** 取 ≥ want 的可用级别，没有则往更精细退 */
  pick(c, want) {
    for (let i = want; i < 4; i++) if (c.geo[i]) return i;
    for (let i = want - 1; i >= 0; i--) if (c.geo[i]) return i;
    return -1;
  }
  /** 该块实际存在的级别里，want 应映射到哪一级（缺失级 = 沿用更精细一级） */
  resolve(c, want) {
    let i = want;
    while (i > 0 && !c.src[i]) i--;
    return i;
  }

  update(camera, viewportH, earthVisible) {
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _f.setFromProjectionMatrix(_m);
    const cam = camera.position;
    const pxScale = viewportH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const d2 = cam.lengthSq();
    const occR = PLANET_R - 0.6;
    const useHorizon = this.horizon && earthVisible && d2 > (PLANET_R + 0.5) ** 2;
    const st = this.stats;
    st.drawn = 0; st.tris = 0; st.lod.fill(0);
    for (const L of this.layers.values()) {
      if (!L.group.visible) continue;
      if (L.dynamic) L.material.userData.uniforms.uLayerInv.value.copy(L.group.matrixWorld).invert();
      for (const c of L.chunks) {
        const p = L.dynamic ? c.wc.copy(c.center).applyMatrix4(L.group.matrixWorld) : c.center;
        _s.center.copy(p); _s.radius = c.radius;
        let vis = _f.intersectsSphere(_s);
        if (vis && useHorizon) {
          // 地平线剔除：分块整体落在地球背面的“阴影锥”里则不可见
          const R = occR - c.radius;
          if (R > 0) {
            _v.copy(p).sub(cam);
            const vtvc = -_v.dot(cam);              // (P-C)·(O-C)
            const dh2 = d2 - R * R;
            if (vtvc > dh2 && vtvc * vtvc > dh2 * _v.lengthSq()) vis = false;
          }
        }
        if (!vis) { c.mesh.visible = false; continue; }
        const dist = Math.max(0.05, p.distanceTo(cam) - c.radius);
        let want = 0;
        for (let i = 3; i > 0; i--) if (this.cells[i] * pxScale / dist <= this.errPx) { want = i; break; }
        const lv = this.pick(c, this.resolve(c, want));
        if (lv < 0) { c.mesh.visible = false; continue; }
        if (c.cur !== lv) { c.mesh.geometry = c.geo[lv]; c.cur = lv; }
        c.mesh.visible = true;
        st.drawn++; st.lod[lv]++; st.tris += c.src[lv].ic / 3;
      }
    }
  }

  /** 阴影渲染用：把给定图层的所有分块切到固定 LOD 并全部显示；返回还原函数 */
  forceLOD(layerNames, level) {
    const saved = [];
    for (const name of layerNames) {
      const L = this.layers.get(name);
      if (!L) continue;
      for (const c of L.chunks) {
        saved.push([c, c.mesh.visible, c.cur]);
        const lv = this.pick(c, this.resolve(c, level));
        if (lv >= 0 && L.group.visible) {
          if (c.cur !== lv) { c.mesh.geometry = c.geo[lv]; c.cur = lv; }
          c.mesh.visible = true;
        } else c.mesh.visible = false;
      }
    }
    return () => { for (const [c, v, cur] of saved) { c.mesh.visible = v; if (c.cur !== cur && cur >= 0) { c.mesh.geometry = c.geo[cur]; c.cur = cur; } } };
  }
}
