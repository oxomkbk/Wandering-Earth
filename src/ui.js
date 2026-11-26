/* 指挥界面：机位选择 / 图层 / 渲染开关 / 遥测。只负责 DOM，不碰渲染状态 —— 一切通过回调。 */

export const CAM_CN = {
  Camera_01_Cosmic_Epic: '宇宙史诗 · 主镜头',
  Camera_02_Planetary_Engine_Closeup: '行星发动机 · 特写',
  Camera_03_Universe_Panorama: '宇宙全景',
  Camera_04_Orbital_Station_Detail: '轨道空间站',
  Camera_05_Engine_Industrial_Macro: '发动机工业宏观',
  Camera_06_Heavy_Transport_Detail: '重型运输舰',
  Camera_07_Frozen_Earth_Detail: '冰封地球',
  Camera_08_Solar_Photosphere: '太阳光球层',
  Camera_09_Spiral_Galaxy_Detail: '螺旋星系',
  Camera_10_Space_Elevator: '太空电梯',
  Camera_11_Equatorial_Megaring: '赤道巨环',
  Camera_12_Surface_Engine_Network: '地表发动机网络',
  Camera_13_Migration_Flagship: '迁徙旗舰',
  Camera_14_Engine_Atmospheric_Crown: '发动机大气冠',
  Camera_15_Frozen_Underground_City: '冰封地下城',
  Camera_16_ARK02_Construction: '方舟建造',
  Camera_17_Lunar_Rescue: '月球救援',
};
export const LAYER_CN = {
  '01_SPACE_ENVIRONMENT': ['太空环境', '恒星 · 星系 · 星云'],
  '02_EARTH': ['地球', '冰封地表与地下城'],
  '03_PLANETARY_ENGINES': ['行星发动机群', '推进主阵列'],
  '04_EQUATORIAL_ENGINES': ['赤道转向发动机', '姿态控制环'],
  '05_SPACE_ELEVATOR': ['太空电梯', '轨道缆索'],
  '06_SPACE_STATION': ['空间站', '领航员平台'],
  '07_SPACESHIPS': ['飞船编队', '迁徙舰队'],
  '08_SPACE_INFRASTRUCTURE': ['轨道基础设施', '光伏卫星环'],
  '12_LUNAR_RESCUE': ['月球救援', '碎裂月面'],
  MISC: ['其他', '共享实例'],
};

const $ = (id) => document.getElementById(id);
const enName = (n) => n.replace(/^Camera_\d+_/, '').replace(/_/g, ' ').toUpperCase();
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(n));

export function setLoad(pct, sub, note) {
  $('lfill').style.width = Math.max(0, Math.min(100, pct)) + '%';
  $('lpct').textContent = String(Math.round(Math.max(0, Math.min(100, pct)))).padStart(3, '0');
  if (sub) $('lsub').textContent = sub;
  if (note) $('lnote').textContent = note;
}

export function buildUI({ cams, layers, state, on }) {
  /* 机位 */
  const camBox = $('cams');
  $('camCount').textContent = `CAMERAS · ${cams.length}`;
  cams.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'cam';
    b.innerHTML = `<i>${String(i + 1).padStart(2, '0')}</i><span><em>${CAM_CN[c.name] || enName(c.name)}</em><small>${enName(c.name)} · ${Math.round(c.lens)}mm</small></span><u></u>`;
    b.onclick = () => on.camera(i);
    camBox.appendChild(b);
  });

  /* 图层 */
  const layBox = $('layers');
  for (const L of layers) {
    const [cn, sub] = LAYER_CN[L.name] || [L.name, ''];
    const lab = document.createElement('label');
    lab.className = 'layer';
    lab.innerHTML = `<input type="checkbox" checked><span class="box"></span><span class="nm" title="${L.name}">${cn}<small>${sub}</small></span><b>${L.count}</b>`;
    const input = lab.querySelector('input');
    input.onchange = () => on.layer(L.name, input.checked);
    L.input = input;
    layBox.appendChild(lab);
  }
  document.querySelectorAll('[data-layer-all]').forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.layerAll === '1';
      layers.forEach((L) => { if (L.input.checked !== v) { L.input.checked = v; on.layer(L.name, v); } });
    };
  });

  /* 开关 */
  const togBox = $('toggles');
  const toggles = [
    ['电影后期', 'BLOOM · GRADE', state.post, on.post],
    ['镜头漂移', 'IDLE DRIFT', state.drift, on.drift],
    ['体积光', 'GOD RAYS', true, on.shafts],
    ['景深 · 自由视角', 'DEPTH OF FIELD', false, on.dof],
    ['运动模糊', 'MOTION BLUR', true, on.mblur],
    ['表面细节', 'PANEL DETAIL', true, on.detail],
  ];
  for (const [label, en, init, fn] of toggles) {
    const row = document.createElement('div');
    row.className = 'tog' + (init ? ' on' : '');
    row.innerHTML = `<span>${label}<small>${en}</small></span><i class="sw"></i>`;
    row.onclick = () => { const v = !row.classList.contains('on'); row.classList.toggle('on', v); fn(v); };
    togBox.appendChild(row);
  }

  /* 画质档位 */
  const qBox = $('quality');
  const setQ = (mode) => qBox.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.q === mode));
  qBox.querySelectorAll('button').forEach((b) => { b.onclick = () => { setQ(b.dataset.q); on.quality(b.dataset.q); }; });
  setQ(state.quality);

  const ig = $('igniteBtn');
  if (ig) ig.onclick = () => { on.ignite(); ig.classList.remove('fire'); void ig.offsetWidth; ig.classList.add('fire'); };

  $('exposure').oninput = (e) => { const v = Number(e.target.value); $('expVal').textContent = (v >= 0 ? '+' : '') + v.toFixed(2) + ' EV'; on.exposure(v); };
  $('bloomStrength').oninput = (e) => { const v = Number(e.target.value); $('bloomVal').textContent = v.toFixed(2); on.bloom(v); };
  $('collapse').onclick = () => $('panel').classList.toggle('folded');

  const camBtns = [...camBox.children];
  let shotTimer = 0;
  return {
    setCamera(i) {
      camBtns.forEach((b, k) => b.classList.toggle('on', k === i));
      camBtns[i]?.scrollIntoView({ block: 'nearest' });
      const c = cams[i];
      $('shotIdx').textContent = String(i + 1).padStart(2, '0');
      $('shotTotal').textContent = '/ ' + String(cams.length).padStart(2, '0');
      $('shotName').textContent = CAM_CN[c.name] || enName(c.name);
      $('shotEn').textContent = `${enName(c.name)} — ${Math.round(c.lens)} MM · F ${c.fov_deg.toFixed(1)}°`;
      const s = $('shot');
      s.classList.remove('show'); void s.offsetWidth; s.classList.add('show');
      clearTimeout(shotTimer);
      shotTimer = setTimeout(() => s.classList.add('rest'), 4200);
      s.classList.remove('rest');
    },
    setLayerChecked(name, v) { const L = layers.find((x) => x.name === name); if (L) L.input.checked = v; },
    perf(p) {
      $('pfFps').textContent = String(p.fps).padStart(2, '0');
      $('pfMs').textContent = p.ms.toFixed(1);
      $('pfTris').textContent = fmt(p.tris);
      $('pfCalls').textContent = p.calls;
      $('pfRes').textContent = `${p.rw}×${p.rh}`;
      $('pfTier').textContent = p.tier;
      $('pfFps').parentElement.classList.toggle('warn', p.fps < 30);
    },
    telemetry(t) {
      $('tmThrust').textContent = (t.thrust * 100).toFixed(1) + '%';
      $('tmEngines').textContent = t.engines;
      $('tmDist').textContent = t.dist.toFixed(1);
      $('tmClock').textContent = t.clock;
      $('tmPos').textContent = t.pos;
    },
    stream(text, done) { const el = $('stream'); el.textContent = text; el.classList.toggle('done', !!done); },
    status(text, err) { const el = $('status'); el.textContent = text; el.classList.toggle('err', !!err); },
    setQuality: setQ,
    /** 环境事件提示：右上角一条细窄的电讯条，4.5 秒后淡出；同时最多保留 3 条 */
    event(cn, en) {
      const box = $('events');
      const el = document.createElement('div');
      el.className = 'ev';
      const t = new Date();
      el.innerHTML = `<i></i><span><b>${cn}</b><small>${en} · ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}</small></span>`;
      box.prepend(el);
      while (box.children.length > 3) box.lastChild.remove();
      requestAnimationFrame(() => el.classList.add('in'));
      setTimeout(() => { el.classList.remove('in'); el.classList.add('out'); setTimeout(() => el.remove(), 900); }, 4500);
    },
  };
}
