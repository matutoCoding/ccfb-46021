// 切片云图截图: 打开 Cp 云图和涡量图各截一张
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });

await page.goto('http://localhost:5173/#/flow', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 4500));

// 勾选"截面云图", 选 Cp
await page.evaluate(() => {
  const cbs = [...document.querySelectorAll('.checkbox-row input')];
  const sliceCb = cbs.find((_, i) => document.querySelectorAll('.checkbox-row span')[i]?.textContent?.includes('截面'));
  sliceCb?.click();
});
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: 'screenshots/slice-cp.png' });
console.log('saved slice-cp.png');

// 切到涡量
await page.evaluate(() => {
  const sels = [...document.querySelectorAll('select')];
  const modeSel = sels.find((s) => [...s.options].some((o) => o.text.includes('涡量')));
  if (modeSel) {
    modeSel.value = 'vorticity';
    modeSel.dispatchEvent(new Event('change'));
  }
  // 诊断: 确认所有 select 当前值
  return sels.map((s) => s.value);
}).then((vals) => console.log('select values:', vals));
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: 'screenshots/slice-vort.png' });
console.log('saved slice-vort.png');

await browser.close();
