// CFD 结果导入: JSON(结构化网格) / CSV(x,y,z,u,v,w[,cp], x 最快变化)
// 导入后校验有限性, 缺失的 Cp 用伯努利公式补, 缺失的涡量用中心差分补
import type { VelocityFieldData } from '../types';
import type { Vec3 } from '../math/vec3';

export interface ImportResult {
  field: VelocityFieldData;
  warnings: string[];
}

interface RawField {
  dims: [number, number, number];
  bounds: { min: Vec3; max: Vec3 };
  u: Float32Array;
  v: Float32Array;
  w: Float32Array;
  cp?: Float32Array;
  vorticity?: Float32Array;
}

function assertFinite(arr: Float32Array, name: string, warnings: string[]) {
  let bad = 0;
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) {
      arr[i] = 0;
      bad++;
    }
  }
  if (bad > 0) warnings.push(`${name} 中发现 ${bad} 个非有限值, 已置零`);
}

function finalize(raw: RawField, warnings: string[]): ImportResult {
  const [nx, ny, nz] = raw.dims;
  const n = nx * ny * nz;
  if (raw.u.length !== n || raw.v.length !== n || raw.w.length !== n) {
    throw new Error(`数据长度 ${raw.u.length} 与网格维度 ${nx}×${ny}×${nz}=${n} 不一致`);
  }
  for (const a of [raw.u, raw.v, raw.w]) assertFinite(a, '速度分量', warnings);

  // 入口平均速度作为伯努利参考
  let inletSum = 0;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++) {
      const idx = nx * (j + ny * k);
      inletSum += Math.hypot(raw.u[idx], raw.v[idx], raw.w[idx]);
    }
  const Uref = Math.max(inletSum / (ny * nz), 0.1);

  const cp = raw.cp ?? new Float32Array(n);
  if (!raw.cp) {
    warnings.push('未提供压力系数 Cp, 已按伯努利方程 Cp=1-(|V|/U∞)² 补算');
    for (let i = 0; i < n; i++) {
      const sp = Math.hypot(raw.u[i], raw.v[i], raw.w[i]);
      cp[i] = Math.max(-2.5, Math.min(1.2, 1 - (sp / Uref) ** 2));
    }
  }

  const vorticity = raw.vorticity ?? new Float32Array(n);
  if (!raw.vorticity) {
    warnings.push('未提供涡量, 已用中心差分补算');
    const dx = (raw.bounds.max[0] - raw.bounds.min[0]) / (nx - 1);
    const dy = (raw.bounds.max[1] - raw.bounds.min[1]) / (ny - 1);
    const dz = (raw.bounds.max[2] - raw.bounds.min[2]) / (nz - 1);
    const at = (i: number, j: number, k: number) => {
      const ci = Math.min(nx - 1, Math.max(0, i));
      const cj = Math.min(ny - 1, Math.max(0, j));
      const ck = Math.min(nz - 1, Math.max(0, k));
      return ci + nx * (cj + ny * ck);
    };
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const idx = i + nx * (j + ny * k);
          const dwdy = (raw.w[at(i, j + 1, k)] - raw.w[at(i, j - 1, k)]) / (2 * dy);
          const dvdz = (raw.v[at(i, j, k + 1)] - raw.v[at(i, j, k - 1)]) / (2 * dz);
          const dudz = (raw.u[at(i, j, k + 1)] - raw.u[at(i, j, k - 1)]) / (2 * dz);
          const dwdx = (raw.w[at(i + 1, j, k)] - raw.w[at(i - 1, j, k)]) / (2 * dx);
          const dvdx = (raw.v[at(i + 1, j, k)] - raw.v[at(i - 1, j, k)]) / (2 * dx);
          const dudy = (raw.u[at(i, j + 1, k)] - raw.u[at(i, j - 1, k)]) / (2 * dy);
          vorticity[idx] = Math.hypot(dwdy - dvdz, dudz - dwdx, dvdx - dudy);
        }
  }

  return {
    field: {
      dims: raw.dims,
      bounds: raw.bounds,
      u: raw.u,
      v: raw.v,
      w: raw.w,
      cp,
      vorticity,
      source: 'cfd-import',
    },
    warnings,
  };
}

export function parseCfdJson(text: string): ImportResult {
  const warnings: string[] = [];
  const json = JSON.parse(text) as Record<string, unknown>;
  const dims = json.dims as [number, number, number];
  const bounds = json.bounds as RawField['bounds'];
  const toF32 = (key: string): Float32Array => {
    const a = json[key];
    if (!Array.isArray(a)) throw new Error(`JSON 缺少数组字段 ${key}`);
    return Float32Array.from(a as number[]);
  };
  const raw: RawField = {
    dims,
    bounds,
    u: toF32('u'),
    v: toF32('v'),
    w: toF32('w'),
    cp: json.cp ? toF32('cp') : undefined,
    vorticity: json.vorticity ? toF32('vorticity') : undefined,
  };
  return finalize(raw, warnings);
}

/** CSV: 表头 x,y,z,u,v,w[,cp], 数据按 x 最快、z 最慢排序的完整规则网格 */
export function parseCfdCsv(text: string): ImportResult {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('CSV 内容为空');
  const header = lines[0].split(',').map((s) => s.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const ci = { x: col('x'), y: col('y'), z: col('z'), u: col('u'), v: col('v'), w: col('w'), cp: col('cp') };
  if ([ci.x, ci.y, ci.z, ci.u, ci.v, ci.w].some((c) => c < 0)) {
    throw new Error('CSV 表头必须包含 x,y,z,u,v,w 列');
  }
  const rows = lines.length - 1;
  const xs = new Set<number>();
  const ys = new Set<number>();
  const zs = new Set<number>();
  const parsed: Array<{ x: number; y: number; z: number; u: number; v: number; w: number; cp: number }> = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = lines[r].split(',');
    const get = (c: number) => (c >= 0 ? parseFloat(cells[c] ?? '') : NaN);
    const row = { x: get(ci.x), y: get(ci.y), z: get(ci.z), u: get(ci.u), v: get(ci.v), w: get(ci.w), cp: get(ci.cp) };
    if ([row.x, row.y, row.z, row.u, row.v, row.w].some((q) => !Number.isFinite(q))) {
      throw new Error(`第 ${r + 1} 行存在无法解析的数值`);
    }
    xs.add(row.x);
    ys.add(row.y);
    zs.add(row.z);
    parsed.push(row);
  }
  const nx = xs.size;
  const ny = ys.size;
  const nz = zs.size;
  if (nx * ny * nz !== rows) {
    throw new Error(`坐标去重后 ${nx}×${ny}×${nz}=${nx * ny * nz} 与行数 ${rows} 不符, 需为完整规则网格`);
  }
  const xa = [...xs].sort((a, b) => a - b);
  const ya = [...ys].sort((a, b) => a - b);
  const za = [...zs].sort((a, b) => a - b);
  const xIndex = new Map(xa.map((x, i) => [x, i]));
  const yIndex = new Map(ya.map((y, i) => [y, i]));
  const zIndex = new Map(za.map((z, i) => [z, i]));

  const u = new Float32Array(rows);
  const v = new Float32Array(rows);
  const w = new Float32Array(rows);
  const cp = ci.cp >= 0 ? new Float32Array(rows) : undefined;
  for (const row of parsed) {
    const idx = (xIndex.get(row.x)!) + nx * (yIndex.get(row.y)! + ny * zIndex.get(row.z)!);
    u[idx] = row.u;
    v[idx] = row.v;
    w[idx] = row.w;
    if (cp) cp[idx] = row.cp;
  }
  warnings.push(`CSV 推断网格 ${nx}×${ny}×${nz}, 共 ${rows} 节点`);
  return finalize(
    {
      dims: [nx, ny, nz],
      bounds: {
        min: [xa[0], ya[0], za[0]],
        max: [xa[nx - 1], ya[ny - 1], za[nz - 1]],
      },
      u,
      v,
      w,
      cp,
    },
    warnings,
  );
}

export async function importCfdFile(file: File): Promise<ImportResult> {
  const text = await file.text();
  if (file.name.toLowerCase().endsWith('.json') || text.trimStart().startsWith('{')) {
    return parseCfdJson(text);
  }
  return parseCfdCsv(text);
}

/** 生成一份可下载的 JSON 模板, 帮助用户对齐导入格式 */
export function fieldToJson(field: VelocityFieldData): string {
  return JSON.stringify(
    {
      format: 'windtunnel-v1',
      dims: field.dims,
      bounds: field.bounds,
      u: Array.from(field.u),
      v: Array.from(field.v),
      w: Array.from(field.w),
      cp: Array.from(field.cp),
      vorticity: Array.from(field.vorticity),
    },
    null,
    0,
  );
}
