// AI Menu Upload browser tests in headless Chrome. Separate from runProductFormBrowser.mjs so
// that runner stays unchanged: real OCR needs a longer time limit and network access to the
// jsDelivr CDN, and UI tests replace tesseract.js with a scripted stand-in.
// Usage: node tests/runAiMenuBrowser.mjs <entry.browser.tsx> [width,height] [screenshot.png]
//   AI_MENU_FAKE_OCR=1   replace tesseract.js with window.__fakeTesseract (no network)
//   AI_MENU_TIMEOUT=300  seconds to wait for #test-results (default 60)
import { build } from '../../backend/node_modules/esbuild/lib/main.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';

const testDirectory = fileURLToPath(new URL('.', import.meta.url));
const [entry, viewport = '1280,900', screenshot] = process.argv.slice(2);
const timeoutSeconds = Number(process.env.AI_MENU_TIMEOUT || 60);
const fakeOcr = process.env.AI_MENU_FAKE_OCR === '1';
const temporary = await mkdtemp(join(tmpdir(), 'pos-ai-menu-'));
let server, chrome;
// Never leave a test browser running, even after an unexpected crash.
process.on('exit', () => chrome?.kill('SIGKILL'));
try {
  await build({ entryPoints: [resolve(testDirectory, entry)], bundle: true, outfile: join(temporary, 'ui.js'), format: 'iife', jsx: 'automatic',
    loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'ai-menu-test-doubles', setup(context) {
      // UI fixtures never need the usage lifecycle; the same isolation as runProductFormBrowser.mjs.
      context.onLoad({ filter: /[\\/]utils[\\/]useWebUsage\.ts$/ }, () => ({
        contents: "import { useCallback } from 'react'; export function useWebUsage() { const release = useCallback(() => Promise.resolve(), []); return { authorized: true, ready: true, message: '', blocked: false, suspended: false, release, retry() {} }; }",
        loader: 'ts', resolveDir: resolve(testDirectory, '../src/utils') }));
      if (fakeOcr) {
        context.onResolve({ filter: /^tesseract\.js$/ }, () => ({ path: 'fake-tesseract', namespace: 'ai-menu' }));
        context.onLoad({ filter: /.*/, namespace: 'ai-menu' }, () => ({ loader: 'js',
          contents: 'export const OEM = { LSTM_ONLY: 1 }; export const PSM = { SPARSE_TEXT: "11", SINGLE_LINE: "7" }; export function createWorker(...args) { return window.__fakeTesseract.createWorker(...args); }' }));
      }
    } }] });
  server = createServer(async (req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><meta charset="utf-8"><link rel="stylesheet" href="/ui.css"></head><body><div id="root"></div><pre id="test-results">pending</pre><script src="/ui.js"></script></body></html>'); return; }
    if (req.url === '/ui.js' || req.url === '/ui.css') {
      res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(await readFile(join(temporary, req.url.slice(1))).catch(() => '')); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  chrome = spawn(process.env.CHROME_BIN || '/usr/bin/google-chrome', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--window-size=${viewport}`, '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(temporary, 'chrome')}`, '--remote-debugging-port=0', 'about:blank']);
  const closed = new Promise(done => chrome.once('close', done));
  let debugPort;
  for (let attempt = 0; attempt < 200 && !debugPort; attempt++) {
    try { debugPort = (await readFile(join(temporary, 'chrome', 'DevToolsActivePort'), 'utf8')).split('\n')[0]; }
    catch { await new Promise(done => setTimeout(done, 50)); }
  }
  if (!debugPort) throw new Error('Chrome debugging port did not become available');
  const target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', fail, { once: true }); });
  let id = 0;
  const command = (method, params = {}) => new Promise((done, fail) => {
    const requestId = ++id;
    socket.addEventListener('message', function receive(event) {
      const message = JSON.parse(event.data);
      if (message.id !== requestId) return;
      socket.removeEventListener('message', receive);
      if (message.error) fail(new Error(message.error.message)); else done(message.result);
    });
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  const evaluate = async expression => (await command('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const [width, height] = viewport.split(',').map(Number);
  await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  let output = 'pending';
  const deadline = Date.now() + timeoutSeconds * 1000;
  while (Date.now() < deadline) {
    output = await evaluate('document.getElementById("test-results")?.textContent');
    if (output && output !== 'pending') break;
    await new Promise(done => setTimeout(done, 200));
  }
  if (screenshot) await writeFile(screenshot, Buffer.from((await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64'));
  socket.close(); chrome.kill(); await closed;
  if (!output || output === 'pending') throw new Error(`Browser checks did not complete within ${timeoutSeconds}s`);
  const result = JSON.parse(output);
  console.log(JSON.stringify(result, null, 2));
  if (result.failed) process.exitCode = 1;
} finally {
  chrome?.kill();
  if (server) await new Promise(done => server.close(done));
  await rm(temporary, { recursive: true, force: true });
}
