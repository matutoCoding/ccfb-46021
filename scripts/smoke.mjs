// 无头浏览器冒烟测试: IndexedDB 种子 → 求解 → 场纹理 → 10 万粒子 → 六页面切换
// 运行: node scripts/smoke.mjs (使用系统 Chrome, 需先启动 vite dev)
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:5173';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await puppeteer.launch({
  headless: true,
  executablePath: CHROME_PATH,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950, deviceScaleFactor: 1 });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});

// 给应用一点初始化时间的辅助
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await page.goto(BASE + '#/flow', { waitUntil: 'networkidle2', timeout: 30000 });
  await wait(2500);

  // 1. IndexedDB 种子
  const seed = await page.evaluate(async () => {
    const dbs = await indexedDB.databases?.() ?? [];
    const open = indexedDB.open('cycling-windtunnel');
    const db = await new Promise((res, rej) => {
      open.onsuccess = () => res(open.result);
      open.onerror = () => rej(open.error);
    });
    const count = (store) =>
      new Promise((res) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).count();
        req.onsuccess = () => res(req.result);
      });
    return {
      dbs: dbs.map((d) => d.name),
      riders: await count('riders'),
      poses: await count('poses'),
      equipment: await count('equipment'),
      conditions: await count('conditions'),
    };
  });
  check('IndexedDB 种子 (3 骑手)', seed.riders === 3, `riders=${seed.riders}`);
  check('IndexedDB 种子 (12 姿势)', seed.poses === 12, `poses=${seed.poses}`);
  check('IndexedDB 种子 (10 装备)', seed.equipment === 10, `equipment=${seed.equipment}`);
  check('IndexedDB 种子 (4 工况)', seed.conditions === 4, `conditions=${seed.conditions}`);

  // 2. WebGL2 上下文
  const glInfo = await page.evaluate(() => {
    const canvas = document.querySelector('.stage canvas');
    if (!canvas) return { ok: false, reason: 'no canvas' };
    const gl = canvas.getContext('webgl2');
    return {
      ok: !!gl,
      renderer: gl?.getParameter(gl.RENDERER),
      halfFloat: !!gl?.getExtension('OES_texture_half_float_linear'),
      colorFloat: !!gl?.getExtension('EXT_color_buffer_float'),
    };
  });
  check('WebGL2 上下文', glInfo.ok, glInfo.renderer ?? glInfo.reason);
  // 半浮点线性过滤: 真机 GPU 普遍支持, 无头 SwiftShader 可能缺失, 仅上报不判失败
  if (!glInfo.halfFloat) console.log('     注: 该环境不支持半浮点线性过滤, 已走 clamp 兼容路径 (真机 GPU 通常支持)');
  check('浮点离屏扩展', glInfo.colorFloat);

  // 3. 等待自动求解完成 (流场页会自动跑一次)
  await wait(3500);
  const hud = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('.hud')].map((e) => e.textContent);
    return texts.join(' | ');
  });
  check('3D 场景 HUD 渲染', /FPS/.test(hud), hud.slice(0, 90));

  // 4. 粒子数量调到 10 万并验证无异常
  await page.evaluate(() => {
    const range = document.querySelector('input[type=range][max="150000"]');
    if (range) {
      range.value = '100000';
      range.dispatchEvent(new Event('input'));
      range.dispatchEvent(new Event('change'));
    }
  });
  await wait(2500);
  const fpsText = await page.evaluate(() => document.querySelector('.hud.tl')?.textContent ?? '');
  const fpsMatch = fpsText.match(/(\d+)\s*FPS/);
  check('10 万粒子场景运行', /\d+\s*FPS/.test(fpsText), fpsText.replace(/\s+/g, ' ').trim().slice(0, 60));
  if (fpsMatch) console.log(`     实测帧率: ${fpsMatch[1]} FPS (软件渲染环境, 真机 GPU 会更高)`);

  // 5. 六个页面逐一切换
  const pages = ['#/riders', '#/equipment', '#/conditions', '#/flow', '#/compare', '#/records'];
  for (const hash of pages) {
    await page.goto(BASE + hash, { waitUntil: 'networkidle2' });
    await wait(700);
    const hasCanvas = await page.evaluate(() => !!document.querySelector('.stage canvas'));
    const hasSidebar = await page.evaluate(() => !!document.querySelector('.sidebar'));
    check(`页面 ${hash}`, hasCanvas && hasSidebar);
  }

  // 6. 骑手页关节角交互
  await page.goto(BASE + '#/riders', { waitUntil: 'networkidle2' });
  await wait(600);
  const sliderCount = await page.evaluate(() => document.querySelectorAll('.sidebar input[type=range]').length);
  check('骑手页 7 个关节角滑块', sliderCount === 7, `sliders=${sliderCount}`);

  // 7. 试验记录落库
  await page.goto(BASE + '#/flow', { waitUntil: 'networkidle2' });
  await wait(3000);
  const recCount = await page.evaluate(async () => {
    const open = indexedDB.open('cycling-windtunnel');
    const db = await new Promise((res) => (open.onsuccess = () => res(open.result)));
    return new Promise((res) => {
      const tx = db.transaction('records', 'readonly');
      const req = tx.objectStore('records').count();
      req.onsuccess = () => res(req.result);
    });
  });
  check('求解产生试验记录', recCount >= 1, `records=${recCount}`);

  const fieldCount = await page.evaluate(async () => {
    const open = indexedDB.open('cycling-windtunnel');
    const db = await new Promise((res) => (open.onsuccess = () => res(open.result)));
    return new Promise((res) => {
      const tx = db.transaction('fields', 'readonly');
      const req = tx.objectStore('fields').count();
      req.onsuccess = () => res(req.result);
    });
  });
  check('速度场快照入库', fieldCount >= 1, `fields=${fieldCount}`);
} catch (e) {
  check('冒烟测试异常', false, e.message);
}

await wait(500);
// favicon 404 与 WebGL 扩展缺失属于环境噪声, 不计入失败
const realErrors = errors.filter((e) => !e.includes('favicon') && !e.includes('404'));
check('运行时无未捕获错误', realErrors.length === 0, realErrors.slice(0, 3).join(' || '));
if (realErrors.length) console.log('  错误明细:', realErrors.slice(0, 8));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
