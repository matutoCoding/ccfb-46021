// 截图脚本: 采集六个页面的实际渲染画面
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'fs';

const BASE = 'http://localhost:5173';
const OUT = new URL('../screenshots/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,950'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950, deviceScaleFactor: 1 });

const shots = [
  ['#/flow', 'flow', 5000],
  ['#/riders', 'riders', 1500],
  ['#/compare', 'compare', 3000],
  ['#/records', 'records', 3500],
  ['#/equipment', 'equipment', 1200],
  ['#/conditions', 'conditions', 1200],
];
for (const [hash, name, wait] of shots) {
  await page.goto(BASE + hash, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, wait));
  await page.screenshot({ path: `${OUT}${name}.png` });
  console.log(`saved ${name}.png`);
}
await browser.close();
