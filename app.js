/* 《流浪地球》V10 宇宙场景 · Three.js 实时电影版
   入口只做编排：加载 → 组装各子系统 → 主循环。具体实现都在 src/ 下：
     loader    资产流式加载        hull      机械分块 / LOD / 剔除 / 工业材质
     lighting  统一灯光            shadows   key 光静态阴影
     earth     冰封地球            space     天空 / 星点 / 星云 / 星系 / 太阳 / 行星
     engines   发动机等离子特效    life      尘埃 / 穿梭机
     post      HDR 后期            quality   自适应画质
     cameras   机位导演            ui        指挥界面
   几何由 tools/build_scene.mjs 从 assets/model.glb 预处理到 assets/scene/。 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadManifest, fetchBin, loadTexture, rawGeometry } from './src/loader.js';
import { makeNoise3D } from './src/noise.js';
import { LIGHT, patchStandard } from './src/lighting.js';
import { HullSystem } from './src/hull.js';
import { SceneShadows } from './src/shadows.js';
import { makeEarthMaterials, makeAurora } from './src/earth.js';
import * as SPACE from './src/space.js';
import { makePlumeMaterial, buildEngineFX, tagPlumeGeometry, ENGINE } from './src/engines.js';
import { makeDust } from './src/life.js';
import { buildWorld } from './src/world.js';
import { buildActivity } from './src/activity.js';
import { EventDirector } from './src/events.js';
import { SceneTargetResolver } from './src/tour/targets.js';
import { PostFX } from './src/post.js';
import { Quality, TIERS } from './src/quality.js';
import { Director, fitFov } from './src/cameras.js';
import { buildUI, setLoad } from './src/ui.js';
import { CinematicDirector } from './src/tour/director.js';
import { buildTourUI } from './src/tour/ui.js';

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) ? Number(Q.get(k)) : d);
const flag = (k, d) => (Q.has(k) ? Q.get(k) !== '0' : d);
const CFG = {
  cam: num('cam', 0),
  post: flag('bloom', true),
  dpr: num('dpr', Math.min(window.devicePixelRatio || 1, 2)),
  drift: flag('drift', true),
  fovscale: num('fovscale', 1.0),
  quality: flag('lite', false) ? 'low' : (Q.get('q') || 'auto'),
};

const $ = (id) => document.getElementById(id);
const canvas = $('stage');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(CFG.dpr);
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;      // 色调映射统一在后期合成里做
renderer.setClearColor(0x000000, 1);
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 9000);
camera.position.set(120, 82, 195);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.rotateSpeed = 0.5;
controls.zoomSpeed = 0.85;
controls.panSpeed = 0.7;

const post = new PostFX(renderer);
post.enabled = CFG.post;

/* ----------------------------------------------------------------- 状态 */
const S = {
  meta: null, man: null, hull: null, shadow: null, director: null, ui: null, quality: null,
  layers: new Map(),            // 图层名 → { objects:[], on:true, count }
  nebulae: [], fx: null, sats: null, tour: null, tourUI: null, world: null, targets: null, activity: null, events: null,
  streaming: true, ready: false, time: 0, renderW: 2, renderH: 2,
  fps: 0, frames: 0, lastFps: performance.now(), rawTris: 0,
};
const layer = (name) => {
  if (!S.layers.has(name)) S.layers.set(name, { name, objects: [], on: true, count: 0 });
  return S.layers.get(name);
};
const layerOn = (name) => S.layers.get(name)?.on !== false;

function applySize() {
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  const T = S.quality ? S.quality.T : TIERS.high;
  let s = S.quality ? S.quality.scale : 1;
  const px = w * h * CFG.dpr * CFG.dpr;
  s = Math.min(s, Math.sqrt(T.maxPixels / px));
  S.renderW = Math.max(2, Math.round(w * CFG.dpr * s));
  S.renderH = Math.max(2, Math.round(h * CFG.dpr * s));
  post.setSize(S.renderW, S.renderH, T.msaa, T.bloomLevels);
  // 渲染分辨率低于屏幕时按放大倍率加强重建锐化（原生分辨率也保留轻微锐化抵消 MSAA / FXAA 的柔化）
  const up = (w * CFG.dpr) / S.renderW;
  post.sharpen = Math.min(0.85, 0.3 + Math.max(0, up - 1) * 0.9);
}
addEventListener('resize', applySize);

/* --------------------------------------------------------------- 组装 */
function buildRawMeshes(man, buf, tier) {
  const recOf = (m) => man.raw.find((r) => r.material === m);
  const center = (r) => new THREE.Vector3((r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2, (r.min[2] + r.max[2]) / 2);
  const radius = (r) => ((r.max[0] - r.min[0]) + (r.max[1] - r.min[1]) + (r.max[2] - r.min[2])) / 6;

  // 太阳的真实位置决定主光方向
  const sunRec = recOf('Sun_Granulated_Plasma');
  const sunC = center(sunRec), sunR = radius(sunRec);
  LIGHT.uSunPos.value.copy(sunC);
  LIGHT.uSunDir.value.copy(sunC).normalize();

  const texCache = new Map();
  const tex = (f) => { if (!texCache.has(f)) texCache.set(f, loadTexture(f)); return texCache.get(f); };
  const dayTex = tex(recOf('Earth_Frozen_Crust').tex);
  dayTex.wrapS = THREE.RepeatWrapping;
  const earth = makeEarthMaterials(dayTex);
  const sun = SPACE.makeSunMaterials(tex(sunRec.tex), sunC, sunR);
  const ringHost = recOf('P06_Ringed_Unique_Surface');

  for (const rec of man.raw) {
    const g = rawGeometry(buf, rec);
    let material, order = 0, extra = null;
    const name = rec.material;
    if (rec.cls === 'star') {
      material = SPACE.starMeshMaterial(name); order = -800;
    } else if (rec.cls === 'nebula') {
      material = SPACE.makeNebulaMaterial(name, rec.ellipsoid, tier.nebulaSteps); order = -500;
      S.nebulae.push(material);
    } else if (rec.cls === 'galaxy') {
      material = SPACE.makeGalaxyMaterial(tex(rec.tex), Number(name.slice(3, 5)) / 7); order = -450;
    } else if (rec.cls === 'plume') {
      const pl = man.plumes.find((p) => p.material === name && p.layer === rec.layer);
      material = makePlumeMaterial(name, rec.layer, pl ? pl.len : 8); order = 8;
      tagPlumeGeometry(g, rec, S.fx.engines);
    } else if (earth[name]) {
      material = earth[name].material; order = earth[name].order; extra = earth[name];
    } else if (sun[name]) {
      material = sun[name]; order = name === 'Sun_Granulated_Plasma' ? 0 : 18;
    } else if (/^P\d\d_/.test(name)) {
      material = SPACE.makePlanetMaterial(name, center(rec), radius(rec));
    } else if (/^Ringed_Planet/.test(name)) {
      material = SPACE.makeRingMaterial(center(ringHost), radius(ringHost)); order = 2;
    } else {
      material = new THREE.MeshStandardMaterial({ color: 0x808890, roughness: 0.6, metalness: 0.2 });
      material.onBeforeCompile = patchStandard;
    }
    const mesh = new THREE.Mesh(g, material);
    mesh.name = rec.name;
    mesh.renderOrder = order;
    mesh.userData.web_layer = rec.layer;
    mesh.userData.web_material = name;
    if (rec.cls === 'nebula' || rec.cls === 'plume') mesh.frustumCulled = rec.cls === 'plume';
    if (extra?.shadow) mesh.layers.enable(1);
    scene.add(mesh);
    const L = layer(rec.layer);
    L.objects.push(mesh); L.count++;
    S.rawTris += rec.ic / 3;
  }
  const glare = SPACE.makeSunGlare(sunC, sunR);
  scene.add(glare);
  layer('01_SPACE_ENVIRONMENT').objects.push(glare);
}

function buildHubs(man) {
  const mid = (L) => new THREE.Vector3((L.min[0] + L.max[0]) / 2, (L.min[1] + L.max[1]) / 2, (L.min[2] + L.max[2]) / 2);
  const hubs = [];
  const st = man.layers['06_SPACE_STATION'], el = man.layers['05_SPACE_ELEVATOR'], lu = man.layers['12_LUNAR_RESCUE'];
  if (st) hubs.push({ p: mid(st), r: 10 }, { p: mid(st), r: 14 });
  if (el) hubs.push({ p: new THREE.Vector3(el.min[0] + 6, el.max[1] - 8, el.min[2] + 6), r: 6 });
  if (lu) hubs.push({ p: mid(lu), r: 8 });
  // 舰队：取几台飞船推进器的位置往前推一点
  const ships = man.plumes.filter((p) => p.layer === '07_SPACESHIPS');
  for (let i = 0; i < ships.length; i += 5) {
    const p = ships[i];
    hubs.push({ p: new THREE.Vector3(...p.base).addScaledVector(new THREE.Vector3(...p.dir), -8), r: 4 });
  }
  // 地表：地下城入口与两处发动机基座
  hubs.push({ p: new THREE.Vector3(2, 10, 19).setLength(29.5), r: 2 }, { p: new THREE.Vector3(20, -12, 18).setLength(33), r: 3 },
    { p: new THREE.Vector3(-18, 16, 14).setLength(30), r: 3 });
  return hubs;
}

function setLayer(name, on) {
  const L = S.layers.get(name);
  if (!L) return;
  L.on = on;
  for (const o of L.objects) o.visible = on;
  if (name === '02_EARTH') LIGHT.uPlanetOn.value = on ? 1 : 0;
  S.fx?.applyLights(layerOn);
  if (/^0[234]_/.test(name) && S.shadow) S.shadow.dirty = true;
}

function applyTier(t, changed) {
  const T = TIERS[t];
  if (S.hull) S.hull.errPx = T.lodErr;
  post.params.fxaa = T.fxaa;
  for (const m of S.nebulae) if (m.defines.STEPS !== T.nebulaSteps) { m.defines.STEPS = T.nebulaSteps; m.needsUpdate = true; }
  applySize();
}

/* ------------------------------------------------------------- 主循环 */
const clock = new THREE.Clock();
let teleT = 0;
function frame() {
  requestAnimationFrame(frame);
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.1);
  S.time += dt;
  LIGHT.uTime.value = S.time;
  S.fx.system.update(S.time, dt);
  S.world.update(S.time, dt);
  S.activity.update(S.time, dt);
  S.events.update(S.time, dt, { touring: !!S.tour?.active });
  // 巡游播放时由导演接管相机；否则走手动 / 机位系统。两者共用这一条渲染循环
  if (S.tour?.active) { S.tour.update(dt); S.tourUI.tick(); } else S.director.update(dt);
  // 所有机位 / 巡游只给出参考 FOV，这里按真实视口宽高比换算，窗口与全屏变化时取景随之适配
  { const f = fitFov(camera.userData.fovRef ?? camera.fov, camera.aspect);
    if (Math.abs(f - camera.fov) > 1e-4) { camera.fov = f; camera.updateProjectionMatrix(); } }
  if (S.sats) { S.sats.group.rotation.y = S.time * 0.012; S.sats.group.updateMatrixWorld(true); }
  camera.updateMatrixWorld();

  const px = S.renderH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  ENGINE.uPx.value = px;
  S.starPx.value = px;
  S.hull.update(camera, S.renderH, layerOn('02_EARTH'));
  // 三角形预算：超出时逐步放宽 LOD 误差，回落后再收紧（近景巨构仍保持可交互）
  { const T = S.quality.T, over = S.hull.stats.tris > T.triBudget;
    S.hull.errPx = THREE.MathUtils.clamp(S.hull.errPx * (over ? 1.05 : 0.99), T.lodErr, T.lodErr * 3.2); }
  if (S.shadow.dirty) S.shadow.render(scene, S.hull);

  renderer.info.reset();
  // 镜头：对焦在注视点；巡游时开启电影景深，手动探索时按开关决定
  post.params.focus = Math.max(1, camera.position.distanceTo(controls.target));
  post.params.dof = (S.tour?.active || S.dofManual) ? 1 : 0;
  post.render(scene, camera, dt);
  S.quality.tick(raw);

  S.frames++;
  const now = performance.now();
  if (now - S.lastFps > 500) {
    const el = now - S.lastFps;
    S.fps = Math.round(S.frames * 1000 / el);
    S.ui.perf({ fps: S.fps, ms: el / S.frames, tris: renderer.info.render.triangles, calls: renderer.info.render.calls,
      rw: S.renderW, rh: S.renderH, tier: (S.quality.mode === 'auto' ? 'AUTO·' : '') + S.quality.T.label });
    S.frames = 0; S.lastFps = now;
  }
  if ((teleT += dt) > 0.2) {
    teleT = 0;
    const p = camera.position, d = new Date();
    S.ui.telemetry({
      thrust: S.fx.system.mean,
      engines: `${S.fx.system.burning} / ${S.fx.system.count}`,
      dist: p.length() * 236,     // 1 BU ≈ 236 km（地球半径 27 BU）
      clock: `T+${String(Math.floor(S.time / 60)).padStart(2, '0')}:${(S.time % 60).toFixed(1).padStart(4, '0')}`,
      pos: `X ${p.x.toFixed(1)}  Y ${p.y.toFixed(1)}  Z ${p.z.toFixed(1)}`,
    });
  }
}

/* 后台补齐更精细的 LOD：先中间级，再按体积从小到大补 LOD0 */
async function streamDetail(man) {
  const order = man.files.map((f, i) => ({ ...f, i })).slice(1)
    .sort((a, b) => (/_L\d/.test(b.name) - /_L\d/.test(a.name)) || a.bytes - b.bytes);
  const total = order.reduce((s, f) => s + f.bytes, 0);
  let done = 0;
  for (const f of order) {
    try {
      const buf = await fetchBin(f.name, f.bytes, (got) => {
        S.ui.stream(`细节流式载入 ${Math.round((done + got) / total * 100)}% · ${f.name.replace(/^hull_|\.bin$/g, '')}`);
      });
      S.hull.attach(f.i, buf);
      done += f.bytes;
      if (/_L1/.test(f.name)) S.shadow.dirty = true;
      await new Promise((r) => setTimeout(r, 30));
    } catch (e) { console.warn('STREAM_FAIL', f.name, e); }
  }
  S.streaming = false;
  S.ui.stream('全精度几何就绪', true);
  console.log('STREAM_DONE');
}

/* ----------------------------------------------------------------- 入口 */
async function main() {
  try {
    setLoad(3, '读取场景元数据…');
    const [meta, man] = await Promise.all([
      fetch('./assets/meta.json').then((r) => { if (!r.ok) throw new Error('meta.json HTTP ' + r.status); return r.json(); }),
      loadManifest(),
    ]);
    S.meta = meta; S.man = man;
    setLoad(8, `源工程 ${meta.source}`, `${(man.stats.srcTris / 1e6).toFixed(1)}M 三角形 · ${man.stats.hull.chunks} 个空间分块 · 4 级 LOD`);

    S.quality = new Quality({
      mode: CFG.quality,
      onTier: (t, changed) => { applyTier(t, changed); S.ui?.setQuality(S.quality.mode); },
      onScale: () => applySize(),
    });
    const tier = S.quality.T;

    LIGHT.uNoise3.value = makeNoise3D(64);
    const base = man.files[0];
    const buf = await fetchBin(base.name, base.bytes, (got, total) =>
      setLoad(8 + 72 * got / total, `载入基础几何 ${(got / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`));

    setLoad(82, '烘焙深空环境…');
    await new Promise((r) => setTimeout(r, 20));
    const baked = SPACE.bakeSky(renderer, tier.sky);
    scene.environment = baked.env;
    const dome = SPACE.makeSkyDome(baked.sky);
    scene.add(dome);
    layer('01_SPACE_ENVIRONMENT').objects.push(dome);

    setLoad(88, '组装机械结构与天体…');
    await new Promise((r) => setTimeout(r, 20));
    S.hull = new HullSystem(man, scene);
    S.hull.errPx = tier.lodErr;
    S.hull.attach(0, buf);
    for (const L of S.hull.layers.values()) {
      const rec = layer(L.name);
      rec.objects.push(L.group);
      rec.count += man.layers[L.name].nodes.length;
    }
    S.sats = S.hull.layers.get('08_SPACE_INFRASTRUCTURE') || null;
    if (S.sats) S.sats.dynamic = true;

    S.fx = buildEngineFX(man, tier.particles);
    buildRawMeshes(man, buf, tier);
    post.params.sunWorld = LIGHT.uSunPos.value;
    for (const a of makeAurora()) { scene.add(a); layer('02_EARTH').objects.push(a); }

    const stars = SPACE.makeStars(man, buf);
    S.starPx = stars.material.uniforms.uPx;
    scene.add(stars);
    layer('01_SPACE_ENVIRONMENT').objects.push(stars);

    for (const o of S.fx.heat) { post.heatScene.add(o); layer('03_PLANETARY_ENGINES').objects.push(o); }
    for (const [name, objs] of Object.entries(S.fx.groups)) for (const o of objs) { scene.add(o); layer(name).objects.push(o); }
    S.fx.applyLights(layerOn);

    const dust = makeDust(Math.round(2600 * tier.particles));
    scene.add(dust);
    layer('01_SPACE_ENVIRONMENT').objects.push(dust);

    S.shadow = new SceneShadows(renderer);
    S.shadow.dirty = true;

    S.director = new Director(camera, controls, meta.cameras, { fovScale: CFG.fovscale });
    S.director.drift = CFG.drift;

    const layerList = [...S.layers.values()].sort((a, b) => a.name.localeCompare(b.name));
    S.ui = buildUI({
      cams: meta.cameras, layers: layerList,
      state: { post: CFG.post, drift: CFG.drift, quality: CFG.quality },
      on: {
        camera: (i) => { S.tour?.stop(); S.director.go(i); },
        layer: setLayer,
        post: (v) => { post.enabled = v; },
        drift: (v) => { S.director.drift = v; },
        ignite: () => S.ignite(),
        shafts: (v) => { post.params.shafts = v ? 0.45 : 0; },
        dof: (v) => { S.dofManual = v; },
        mblur: (v) => { post.params.mblur = v ? 0.32 : 0; },
        detail: (v) => { for (const L of S.hull.layers.values()) L.material.userData.uniforms.uDetail.value = v ? 1 : 0; },
        quality: (m) => S.quality.setMode(m),
        exposure: (v) => { post.params.exposure = v; },
        bloom: (v) => { post.params.bloom = v; },
      },
    });
    S.director.onChange = (i) => S.ui.setCamera(i);
    applySize();
    S.director.go(THREE.MathUtils.clamp(CFG.cam, 0, meta.cameras.length - 1), true);

    const toggleFullscreen = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    };
    S.toggleFullscreen = toggleFullscreen;
    // 世界扩建：深空幕布 / 小行星 / 轨道设施 / 交通 / 电梯轿厢
    S.targets = new SceneTargetResolver(man, meta, (c) => S.director.fovFor(c));
    S.world = buildWorld({ targets: S.targets, hubs: buildHubs(man), quality: tier.particles, nebulaSteps: tier.nebulaSteps });
    for (const [name, objs] of Object.entries(S.world.layers)) for (const o of objs) { scene.add(o); layer(name).objects.push(o); }
    S.ignite = () => S.fx.system.restart(5);
    S.tour = new CinematicDirector({
      camera, controls, manifest: man, meta, hull: S.hull, targets: S.targets, obstacles: S.world.obstacles,
      onCue: (cue) => {
        if (cue === 'shutdown') S.fx.system.shutdown(2.5);
        else if (cue === 'ignite') S.fx.system.ignite(5, 0.2);
        else S.events?.trigger(cue, S.time);
      },
    });

    // 舰队编队漂移的参考方向：全部飞船推进器的平均喷流方向
    if (S.fx.engines.ships.length) LIGHT.uFleetDir.value.copy(S.fx.engines.ships.reduce((s, e) => s.add(e.dir), new THREE.Vector3()).normalize());
    // 常驻工业活动：无人机 / 焊接火花 / 机械臂 / 能量环 / 输能束（全部锚定在真实结构上）
    const c15 = S.targets.cam(14), c16 = S.targets.cam(15);
    let cityPoint = null;
    { const b = c15.pos.dot(c15.fwd), cc = c15.pos.lengthSq() - 27.2 * 27.2, h = b * b - cc;
      if (h > 0) cityPoint = c15.pos.clone().addScaledVector(c15.fwd, -b - Math.sqrt(h)); }
    S.activity = buildActivity({ targets: S.targets, engines: S.fx.engines, hull: S.hull, world: S.world, quality: tier.particles, cam16: c16, cityPoint });
    for (const [name, objs] of Object.entries(S.activity.layers)) for (const o of objs) { scene.add(o); layer(name).objects.push(o); }
    // 环境事件导演
    S.events = new EventDirector({
      scene, camera, engines: S.fx.system, world: S.world, activity: S.activity, collision: S.tour.collision,
      sunCenter: LIGHT.uSunPos.value.clone(),
      onEvent: (name, cn, en) => S.ui.event(cn, en),
    });
    S.tourUI = buildTourUI(S.tour, {
      fullscreen: toggleFullscreen,
      onEnter: () => { S.director.cancel(); },
      onExit: () => { S.director.idle = 0; },
    });
    console.log('TOUR_READY', JSON.stringify({ shots: S.tour.shots.length, duration: +S.tour.duration.toFixed(1), fixes: S.tour.timeline.fixes }));

    S.ui.status(`${meta.source} · ${(meta.glb.gltf_verts / 1e6).toFixed(2)}M 顶点 · ${meta.glb.meshes} 网格 · ${meta.cameras.length} 机位`);
    setLoad(96, '编译着色器…');
    await new Promise((r) => setTimeout(r, 20));
    S.ready = true;
    frame();
    setLoad(100, '就绪');
    setTimeout(() => $('loading').classList.add('done'), 350);
    // 开场：全阵列熄火待命，幕布拉开后从阵列中心向外逐台点火
    S.fx.system.shutdown(0.01);
    S.fx.system.pending = { at: 1.4, spread: 4.5 };
    console.log('APP_READY', JSON.stringify(man.stats));
    streamDetail(man);
  } catch (err) {
    console.error('APP_FAIL', err);
    $('loading').classList.add('fail');
    $('lsub').textContent = String(err && err.message || err);
    $('lnote').textContent = '请通过本地 HTTP 服务打开（不要直接双击 html），并确认已运行 node tools/build_scene.mjs 生成 assets/scene/。';
    $('status').textContent = '载入失败';
    $('status').classList.add('err');
    window.__APP__.error = String(err && err.stack || err);
  }
}

addEventListener('keydown', (e) => {
  if (!S.ready || e.metaKey || e.ctrlKey || e.target.tagName === 'INPUT') return;
  const n = S.meta.cameras.length;
  if (e.key === 'f' || e.key === 'F') { S.toggleFullscreen(); return; }
  if (S.tour.active) {
    // 巡游模式下的快捷键；其余按键不响应，避免误触切走机位
    if (e.key === ' ') { e.preventDefault(); S.tour.toggle(); }
    else if (e.key === 'Escape') S.tour.stop();
    else if (e.key === 'ArrowRight') S.tour.next();
    else if (e.key === 'ArrowLeft') S.tour.prev();
    return;
  }
  if (e.key === ' ') { e.preventDefault(); S.tour.play(); return; }
  if (e.key === 'i' || e.key === 'I') { S.ignite(); return; }
  if (e.key >= '1' && e.key <= '9') S.director.go(Number(e.key) - 1);
  else if (e.key === '0') S.director.go(9);
  else if (e.key === 'ArrowRight' || e.key === ']') S.director.go((S.director.active + 1) % n);
  else if (e.key === 'ArrowLeft' || e.key === '[') S.director.go((S.director.active - 1 + n) % n);
  else if (e.key === 'r' || e.key === 'R') S.director.go(S.director.active, true);
  else if (e.key === 'h' || e.key === 'H') $('app').classList.toggle('clean');
});

/* CDP / 自动化接口（沿用原有命名，verify_web.mjs / diag_web.mjs 可继续使用） */
window.__APP__ = {
  get ready() { return S.ready; },
  stats: () => ({
    ready: S.ready, camera: S.director?.active, cameraName: S.meta?.cameras[S.director?.active]?.name,
    verts: S.meta?.glb.gltf_verts, meshes: S.meta?.glb.meshes, layers: S.layers.size,
    fps: S.fps, calls: renderer.info.render.calls, tris: renderer.info.render.triangles,
    hull: S.hull && { ...S.hull.stats, lod: [...S.hull.stats.lod] },
    render: [S.renderW, S.renderH], tier: S.quality?.tier, scale: S.quality?.scale, mode: S.quality?.mode,
    streaming: S.streaming, bloom: post.enabled, dpr: CFG.dpr,
    geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
  }),
  setCamera: (i) => S.director.go(i, true),
  goCamera: (i) => S.director.go(i, false),
  setLayer: (name, on) => { setLayer(name, !!on); S.ui.setLayerChecked(name, !!on); },
  layerNames: () => [...S.layers.keys()].sort(),
  setBloom: (on) => { post.enabled = !!on; },
  setExposure: (v) => { post.params.exposure = v; },
  setAutoRotate: (v) => { S.director.drift = !!v; },
  setQuality: (m) => { S.quality.setMode(m); S.ui.setQuality(m); },
  engines: () => S.fx.system,
  events: () => S.events,
  trigger: (name) => S.events.trigger(name, S.time),
  renderOnce: () => { S.director.update(0); camera.updateMatrixWorld(); S.hull.update(camera, S.renderH, layerOn('02_EARTH')); post.render(scene, camera, 0); },
  cameraInfo: () => ({ pos: camera.position.toArray(), target: controls.target.toArray(), fov: camera.fov, near: camera.near, far: camera.far }),
  meta: () => S.meta,
  scene: () => scene,
  tour: () => S.tour,
  internals: () => ({ S, post, LIGHT, renderer, camera, controls }),
};

main();
