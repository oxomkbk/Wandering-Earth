/* 影院巡游的播放界面：入口按钮、底部播放条、段落片名。只订阅导演的事件，不持有播放状态。 */

const ICON = {
  play: '<path d="M4 2.5v11l9-5.5z"/>',
  pause: '<path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/>',
  prev: '<path d="M3 2.5h1.6v11H3zM13.5 2.5v11L5.6 8z"/>',
  next: '<path d="M11.4 2.5H13v11h-1.6zM2.5 2.5l7.9 5.5-7.9 5.5z"/>',
  restart: '<path d="M8 3a5 5 0 1 1-4.6 3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M1.2 3.2 4.6 3l-.3 3.4z"/>',
  stop: '<path d="M3.5 3.5h9v9h-9z"/>',
  loop: '<path d="M3 6.5V5.2A2.2 2.2 0 0 1 5.2 3H12M13 9.5v1.3A2.2 2.2 0 0 1 10.8 13H4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.6 1 13 3l-2.4 2zM5.4 11 3 13l2.4 2z"/>',
  full: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.5"/>',
};
const svg = (n) => `<svg viewBox="0 0 16 16" aria-hidden="true">${ICON[n]}</svg>`;
const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export function buildTourUI(director, { onEnter, onExit, fullscreen }) {
  const app = document.getElementById('app');
  const n = director.shots.length;

  /* 顶栏入口 */
  const entry = document.createElement('button');
  entry.id = 'tourEntry';
  entry.innerHTML = `${svg('play')}<span>影院巡游<small>CINEMATIC TOUR · ${mmss(director.duration)}</small></span>`;
  entry.onclick = () => director.play();
  document.querySelector('#topbar .telemetry').after(entry);

  /* 段落片名 */
  const card = document.createElement('div');
  card.id = 'tourCard';
  card.innerHTML = '<div class="tc-idx"></div><div class="tc-title"></div><div class="tc-en"></div>';
  app.appendChild(card);

  /* 播放条 */
  const bar = document.createElement('div');
  bar.id = 'tour';
  bar.innerHTML = `
    <div class="tr-track" title="拖动跳转"><div class="tr-fill"></div><div class="tr-marks"></div></div>
    <div class="tr-row">
      <div class="tr-info"><b class="tr-idx">01</b><span class="tr-total">/ ${String(n).padStart(2, '0')}</span>
        <div class="tr-names"><div class="tr-title"></div><div class="tr-en"></div></div></div>
      <div class="tr-ctl">
        <button data-a="restart" title="重新开始">${svg('restart')}</button>
        <button data-a="prev" title="上一段 ←">${svg('prev')}</button>
        <button data-a="toggle" class="main" title="播放 / 暂停 Space">${svg('pause')}</button>
        <button data-a="next" title="下一段 →">${svg('next')}</button>
        <button data-a="stop" title="退出巡游 Esc">${svg('stop')}</button>
      </div>
      <div class="tr-right">
        <span class="tr-time">00:00 / ${mmss(director.duration)}</span>
        <div class="tr-speed">${[0.5, 1, 1.5, 2].map((s) => `<button data-s="${s}">${s}×</button>`).join('')}</div>
        <button data-a="loop" title="循环播放">${svg('loop')}</button>
        <button data-a="full" title="全屏 F">${svg('full')}</button>
      </div>
    </div>`;
  app.appendChild(bar);
  const $ = (s) => bar.querySelector(s);

  const marks = $('.tr-marks');
  director.timeline.starts.forEach((t, i) => {
    if (!i) return;
    const m = document.createElement('i');
    m.style.left = (t / director.duration * 100) + '%';
    marks.appendChild(m);
  });

  const act = {
    restart: () => director.restart(), prev: () => director.prev(), next: () => director.next(),
    toggle: () => director.toggle(), stop: () => director.stop(),
    loop: () => director.setLoop(!director.loop), full: fullscreen,
  };
  bar.querySelectorAll('[data-a]').forEach((b) => { b.onclick = (e) => { act[b.dataset.a](); e.currentTarget.blur(); }; });
  bar.querySelectorAll('[data-s]').forEach((b) => { b.onclick = (e) => { director.setSpeed(Number(b.dataset.s)); e.currentTarget.blur(); }; });

  /* 进度条：点击 / 拖动跳转 */
  const track = $('.tr-track');
  const seekAt = (e) => { const r = track.getBoundingClientRect(); director.seek((e.clientX - r.left) / r.width * director.duration); };
  track.addEventListener('pointerdown', (e) => {
    track.setPointerCapture(e.pointerId); seekAt(e);
    const mv = (ev) => seekAt(ev);
    const up = () => { track.removeEventListener('pointermove', mv); track.removeEventListener('pointerup', up); };
    track.addEventListener('pointermove', mv); track.addEventListener('pointerup', up);
  });

  /* 播放时鼠标静止几秒后收起播放条 */
  let idleT = 0;
  const wake = () => {
    if (!director.active) return;
    app.classList.remove('tour-idle');
    clearTimeout(idleT);
    idleT = setTimeout(() => { if (director.active && director.playing && !bar.matches(':hover')) app.classList.add('tour-idle'); }, 2800);
  };
  addEventListener('pointermove', wake);
  addEventListener('keydown', wake);

  const sync = () => {
    bar.querySelector('[data-a="toggle"]').innerHTML = svg(director.playing ? 'pause' : 'play');
    bar.querySelector('[data-a="loop"]').classList.toggle('on', director.loop);
    bar.querySelectorAll('[data-s]').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) === director.speed));
    app.classList.toggle('tour-paused', director.active && !director.playing);
    if (!director.playing) app.classList.remove('tour-idle'); else wake();
  };
  let cardT = 0;
  const showShot = () => {
    const i = Math.max(0, director.shot), s = director.shots[i];
    $('.tr-idx').textContent = String(i + 1).padStart(2, '0');
    $('.tr-title').textContent = s.title; $('.tr-en').textContent = s.en;
    card.querySelector('.tc-idx').textContent = `${String(i + 1).padStart(2, '0')} — ${String(n).padStart(2, '0')}`;
    card.querySelector('.tc-title').textContent = s.title;
    card.querySelector('.tc-en').textContent = s.en;
    card.classList.remove('show'); void card.offsetWidth; card.classList.add('show');
    clearTimeout(cardT);
    cardT = setTimeout(() => card.classList.remove('show'), 5200);
  };

  director.on((type) => {
    if (type === 'enter') { app.classList.add('touring'); onEnter?.(); wake(); }
    if (type === 'exit') { app.classList.remove('touring', 'tour-idle', 'tour-paused'); card.classList.remove('show'); clearTimeout(cardT); onExit?.(); }
    if (type === 'shot') showShot();
    sync();
  });

  return {
    /** 每帧刷新进度（只改两个样式 / 文本节点） */
    tick() {
      if (!director.active) return;
      $('.tr-fill').style.width = (director.progress * 100).toFixed(2) + '%';
      const txt = `${mmss(director.time)} / ${mmss(director.duration)}`;
      const el = $('.tr-time');
      if (el.textContent !== txt) el.textContent = txt;
    },
  };
}
