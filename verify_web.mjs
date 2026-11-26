/* 真实起服务 + 无头 Chrome 逐机位截图验证（Node 22 内置 fetch/WebSocket，无 npm 依赖）
   Usage: node verify_web.mjs <url> <outdir> [cameras "0,1,2"] [width] [height] [waitReadyMs]
*/
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9341;
const URLARG = process.argv[2] || 'http://127.0.0.1:8199/?lite=1&bloom=0&dpr=0.6';
const OUT = process.argv[3] || 'D:/wkbdblender/_work/ultimate/preview/web';
const CAMS = (process.argv[4] || '0,1,2,9,10').split(',').map(Number);
const W = Number(process.argv[5] || 1400);
const H = Number(process.argv[6] || 790);
const WAIT_READY = Number(process.argv[7] || 240000);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--window-size=${W},${H}`,
  '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader',
  '--use-gl=angle', '--use-angle=swiftshader',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--no-proxy-server', '--disable-background-timer-throttling',
  '--autoplay-policy=no-user-gesture-required',
  '--user-data-dir=D:/wkbdblender/_work/cdp-v10web',
  'about:blank',
], { stdio: 'ignore' });

let ws, msgId = 0;
const pending = new Map();
const logs = [], errors = [];
function send(method, params = {}) {
  const id = ++msgId;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' +
    (r.exceptionDetails.exception?.description || ''));
  return r.result?.value;
}

async function main() {
  let ver = null;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {}
    await sleep(400);
  }
  if (!ver) throw new Error('devtools never came up');
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const tab = tabs.find((t) => t.type === 'page');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const { resolve, reject } = pending.get(d.id); pending.delete(d.id);
      d.error ? reject(new Error(JSON.stringify(d.error))) : resolve(d.result);
      return;
    }
    if (d.method === 'Runtime.consoleAPICalled') {
      const line = `[${d.params.type}] ` + (d.params.args || [])
        .map((a) => a.value ?? a.description ?? a.type).join(' ');
      logs.push(line);
      if (d.params.type === 'error') errors.push(line);
    }
    if (d.method === 'Runtime.exceptionThrown')
      errors.push('[exception] ' + (d.params.exceptionDetails?.text || ''));
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride',
    { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  console.log('NAV', URLARG);
  await send('Page.navigate', { url: URLARG });

  const t0 = Date.now();
  let ready = false, lastSub = '';
  while (Date.now() - t0 < WAIT_READY) {
    try {
      const s = await ev('document.getElementById("lsub")?.textContent || ""');
      if (s && s !== lastSub) { lastSub = s; console.log('  LOAD', s); }
      ready = await ev('!!(window.__APP__ && window.__APP__.ready)');
      if (ready) break;
      const err = await ev('window.__APP__ && window.__APP__.error ? window.__APP__.error.slice(0,400) : null');
      if (err) { console.log('  APP_ERROR', err); break; }
    } catch {}
    await sleep(1200);
  }
  console.log('READY', ready, 'in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  if (!ready) {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${OUT}/NOT_READY.png`, Buffer.from(s.data, 'base64'));
  } else {
    console.log('STATS', JSON.stringify(await ev('__APP__.stats()')));
    console.log('LAYERS', JSON.stringify(await ev('__APP__.layerNames()')));
    for (const i of CAMS) {
      try {
        const r = await ev(`(function(){__APP__.setCamera(${i});__APP__.renderOnce();return __APP__.cameraInfo();})()`);
        await sleep(900);
        await ev('__APP__.renderOnce()');
        const s = await send('Page.captureScreenshot', { format: 'png' });
        const p = `${OUT}/cam_${String(i).padStart(2, '0')}.png`;
        writeFileSync(p, Buffer.from(s.data, 'base64'));
        console.log('SHOT', p, 'fov=', r?.fov?.toFixed(2),
          'stats=', JSON.stringify(await ev('__APP__.stats()')));
      } catch (e) { console.log('SHOT_FAIL', i, String(e).slice(0, 200)); }
    }
  }
  console.log('CONSOLE_ERRORS', errors.length);
  errors.slice(0, 20).forEach((e) => console.log('  ', e.slice(0, 300)));
  console.log('LOG_TAIL', logs.slice(-8).join(' | ').slice(0, 900));
  console.log('VERIFY_DONE');
}

main().catch((e) => { console.error('VERIFY_FAIL', e); process.exitCode = 1; })
  .finally(() => { try { ws?.close(); } catch {} try { chrome.kill(); } catch {} });
