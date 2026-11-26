/* 逐图层隔离实拍，定位视觉问题来源（Node 22 CDP，无 npm 依赖）
   Usage: node diag_web.mjs <url> <outdir> [mode=layers|exclude] */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9342;
const URLARG = process.argv[2] || 'http://127.0.0.1:8199/?lite=1&bloom=0&dpr=0.5&cam=0';
const OUT = process.argv[3] || 'D:/wkbdblender/_work/ultimate/preview/web_diag';
const MODE = process.argv[4] || 'layers';
const W = 1280, H = 720;
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`,
  `--window-size=${W},${H}`, '--no-sandbox', '--disable-gpu',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--no-proxy-server', '--user-data-dir=D:/wkbdblender/_work/cdp-v10diag',
  'about:blank',
], { stdio: 'ignore' });

let ws, id = 0;
const pending = new Map(), errors = [];
function send(method, params = {}) {
  const i = ++id; ws.send(JSON.stringify({ id: i, method, params }));
  return new Promise((res, rej) => pending.set(i, { resolve: res, reject: rej }));
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result?.value;
}
async function shot(name) {
  await sleep(700);
  await ev('__APP__.renderOnce()');
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const p = `${OUT}/${name}.png`;
  writeFileSync(p, Buffer.from(s.data, 'base64'));
  console.log('SHOT', p);
}

async function main() {
  let ver = null;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch {}
    await sleep(400);
  }
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      const q = pending.get(d.id); pending.delete(d.id);
      d.error ? q.reject(new Error(JSON.stringify(d.error))) : q.resolve(d.result);
    } else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
      errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
    }
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride',
    { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URLARG });
  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    if (await ev('!!(window.__APP__ && window.__APP__.ready)')) break;
    await sleep(1000);
  }
  console.log('READY', await ev('__APP__.stats()'));
  const layers = await ev('__APP__.layerNames()');

  // 全开对照
  await ev('__APP__.layerNames().forEach(n=>__APP__.setLayer(n,true)); __APP__.renderOnce()');
  await shot('00_ALL');

  for (let i = 0; i < layers.length; i++) {
    const L = layers[i];
    if (MODE === 'layers') {
      await ev(`(function(){__APP__.layerNames().forEach(n=>__APP__.setLayer(n,false));__APP__.setLayer(${JSON.stringify(L)},true);__APP__.renderOnce();})()`);
    } else {
      await ev(`(function(){__APP__.layerNames().forEach(n=>__APP__.setLayer(n,true));__APP__.setLayer(${JSON.stringify(L)},false);__APP__.renderOnce();})()`);
    }
    await shot(`${MODE === 'layers' ? 'only' : 'no'}_${String(i).padStart(2, '0')}_${L}`);
  }
  console.log('LAYERS', JSON.stringify(layers));
  console.log('ERRORS', errors.slice(0, 10));
  console.log('DIAG_DONE');
}
main().catch((e) => console.error('DIAG_FAIL', e))
  .finally(() => { try { ws?.close(); } catch {} try { chrome.kill(); } catch {} });
