// CFD 导入端到端验证: 生成一个规则网格 JSON, 在页面内走 parseCfdJson → GridField → 纹理
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'fs';

const browser = await puppeteer.launch({
  headless: true,
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 950 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// 造一个 12×8×8 的小 CFD 场 (含已知解析速度, 便于校验插值)
const nx = 12, ny = 8, nz = 8;
const n = nx * ny * nz;
const u = new Array(n).fill(0);
const v = new Array(n).fill(0);
const w = new Array(n).fill(0);
const cp = new Array(n).fill(0);
for (let k = 0; k < nz; k++)
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const idx = i + nx * (j + ny * k);
      u[idx] = 10 + 0.5 * Math.sin((i / nx) * Math.PI * 2);
      v[idx] = 0.2 * Math.cos((j / ny) * Math.PI * 2);
      w[idx] = 0;
      cp[idx] = 1 - (u[idx] / 10) ** 2;
    }
const cfd = {
  format: 'windtunnel-v1',
  dims: [nx, ny, nz],
  bounds: { min: [-1, 0, -1], max: [3, 2, 1] },
  u, v, w, cp,
};
writeFileSync('scripts/sample-cfd.json', JSON.stringify(cfd));

// 在浏览器里直接调用导入模块 (绕过文件选择器)
await page.goto('http://localhost:5173/#/flow', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 3500));

const result = await page.evaluate(async () => {
  const mod = await import('/src/core/field/cfd-import.ts');
  const { GridField } = await import('/src/core/field/grid-field.ts');
  const resp = await fetch('/scripts/sample-cfd.json');
  const text = await resp.text();
  const imported = mod.parseCfdJson(text);
  const field = new GridField(imported.field);
  const expectedN = 12 * 8 * 8;
  // 校验: 网格中心插值、Cp 补算(未给 vorticity 应自动补)、连续性
  const c = field.sample([1, 1, 0]);
  const c2 = field.sample([1.0001, 1, 0]);
  const jump = Math.hypot(c[0] - c2[0], c[1] - c2[1], c[2] - c2[2]);
  const curl = field.curl([1, 1, 0]);
  return {
    warnings: imported.warnings,
    source: imported.field.source,
    dims: imported.field.dims,
    hasVorticity: imported.field.vorticity.length === expectedN,
    centerSpeed: Math.hypot(c[0], c[1], c[2]),
    continuityJump: jump,
    curlMagnitude: Math.hypot(curl[0], curl[1], curl[2]),
  };
});

console.log(JSON.stringify(result, null, 2));
const ok =
  result.source === 'cfd-import' &&
  result.dims.join('x') === '12x8x8' &&
  result.hasVorticity &&
  result.warnings.some((x) => x.includes('涡量')) &&
  result.continuityJump < 0.01 &&
  result.centerSpeed > 5;
console.log(ok ? 'PASS  CFD 导入与插值验证通过' : 'FAIL  CFD 导入验证失败');
if (errors.length) console.log('页面错误:', errors);
await browser.close();
process.exit(ok ? 0 : 1);
