// 规则网格速度场: 三线性插值 (C0 连续), 解析梯度, CPU 流线积分与 GPU 采样共用同一数学定义
import type { VelocityFieldData } from '../types';
import { clamp } from '../math/vec3';
import type { Vec3 } from '../math/vec3';

export class GridField {
  readonly data: VelocityFieldData;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;

  constructor(data: VelocityFieldData) {
    this.data = data;
    [this.nx, this.ny, this.nz] = data.dims;
    const { min, max } = data.bounds;
    this.dx = (max[0] - min[0]) / (this.nx - 1);
    this.dy = (max[1] - min[1]) / (this.ny - 1);
    this.dz = (max[2] - min[2]) / (this.nz - 1);
  }

  get bounds() {
    return this.data.bounds;
  }

  private idx(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  /** 网格点分数坐标 + clamp 到边界 (边界外按边界值延伸, 保证全域有定义) */
  private cell(p: Vec3): { i0: number; j0: number; k0: number; fx: number; fy: number; fz: number; inside: boolean } {
    const { min } = this.data.bounds;
    const fx0 = (p[0] - min[0]) / this.dx;
    const fy0 = (p[1] - min[1]) / this.dy;
    const fz0 = (p[2] - min[2]) / this.dz;
    const i0 = Math.floor(fx0);
    const j0 = Math.floor(fy0);
    const k0 = Math.floor(fz0);
    const inside = i0 >= 0 && j0 >= 0 && k0 >= 0 && i0 < this.nx - 1 && j0 < this.ny - 1 && k0 < this.nz - 1;
    return {
      i0: clamp(i0, 0, this.nx - 2),
      j0: clamp(j0, 0, this.ny - 2),
      k0: clamp(k0, 0, this.nz - 2),
      fx: clamp(fx0 - i0, 0, 1),
      fy: clamp(fy0 - j0, 0, 1),
      fz: clamp(fz0 - k0, 0, 1),
      inside,
    };
  }

  /** 三线性插值速度 —— 连续可采样, 相邻网格单元共享角点值所以 C0 连续 */
  sample(p: Vec3): Vec3 {
    const { i0, j0, k0, fx, fy, fz } = this.cell(p);
    const { u, v, w } = this.data;
    let out: Vec3 = [0, 0, 0];
    for (let dz = 0; dz <= 1; dz++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const n = this.idx(i0 + dx, j0 + dy, k0 + dz);
          const wgt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
          out[0] += u[n] * wgt;
          out[1] += v[n] * wgt;
          out[2] += w[n] * wgt;
        }
      }
    }
    return out;
  }

  /** 三线性插值的解析梯度 (每个分量 3x3 Jacobian), 单元内为常量 */
  gradient(p: Vec3): number[] {
    const { i0, j0, k0, fx, fy, fz } = this.cell(p);
    const { u, v, w } = this.data;
    // 角点值 c[dx][dy][dz]
    const c = new Float32Array(24); // 8 角点 × 3 分量
    for (let dz = 0; dz <= 1; dz++)
      for (let dy = 0; dy <= 1; dy++)
        for (let dx = 0; dx <= 1; dx++) {
          const n = this.idx(i0 + dx, j0 + dy, k0 + dz);
          const m = (dx * 4 + dy * 2 + dz) * 3;
          c[m] = u[n];
          c[m + 1] = v[n];
          c[m + 2] = w[n];
        }
    const g = new Array(9).fill(0); // J[row=分量][col=方向]
    const at = (dx: number, dy: number, dz: number, comp: number) =>
      c[(dx * 4 + dy * 2 + dz) * 3 + comp];
    for (let comp = 0; comp < 3; comp++) {
      // d/dx
      let gx = 0;
      for (let dy = 0; dy <= 1; dy++)
        for (let dz = 0; dz <= 1; dz++) {
          const wgt = (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
          gx += (at(1, dy, dz, comp) - at(0, dy, dz, comp)) * wgt;
        }
      let gy = 0;
      for (let dx = 0; dx <= 1; dx++)
        for (let dz = 0; dz <= 1; dz++) {
          const wgt = (dx ? fx : 1 - fx) * (dz ? fz : 1 - fz);
          gy += (at(dx, 1, dz, comp) - at(dx, 0, dz, comp)) * wgt;
        }
      let gz = 0;
      for (let dx = 0; dx <= 1; dx++)
        for (let dy = 0; dy <= 1; dy++) {
          const wgt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
          gz += (at(dx, dy, 1, comp) - at(dx, dy, 0, comp)) * wgt;
        }
      g[comp * 3] = gx / this.dx;
      g[comp * 3 + 1] = gy / this.dy;
      g[comp * 3 + 2] = gz / this.dz;
    }
    return g;
  }

  /** 由插值速度的解析 Jacobian 计算 curl —— 比有限差分更平滑 */
  curl(p: Vec3): Vec3 {
    const J = this.gradient(p);
    return [
      J[2 * 3 + 1] - J[1 * 3 + 2], // dw/dy - dv/dz
      J[0 * 3 + 2] - J[2 * 3 + 0], // du/dz - dw/dx
      J[1 * 3 + 0] - J[0 * 3 + 1], // dv/dx - du/dy
    ];
  }

  sampleCp(p: Vec3): number {
    return this.sampleScalar(this.data.cp, p);
  }

  sampleVorticity(p: Vec3): number {
    return this.sampleScalar(this.data.vorticity, p);
  }

  private sampleScalar(arr: Float32Array, p: Vec3): number {
    const { i0, j0, k0, fx, fy, fz } = this.cell(p);
    let out = 0;
    for (let dz = 0; dz <= 1; dz++)
      for (let dy = 0; dy <= 1; dy++)
        for (let dx = 0; dx <= 1; dx++) {
          const wgt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
          out += arr[this.idx(i0 + dx, j0 + dy, k0 + dz)] * wgt;
        }
    return out;
  }

  /** 空间某点的速度模, 供烟线着色 */
  speed(p: Vec3): number {
    const vel = this.sample(p);
    return Math.hypot(vel[0], vel[1], vel[2]);
  }
}

/**
 * 四阶 Runge–Kutta 流线积分器。
 * 经典 RK4 局部截断误差 O(h^5), 是烟线/流线"积分准确"的保证;
 * GPU 粒子受带宽限制用中点法 (O(h^3)), 但步长取半并在 CPU 侧用 RK4 校验。
 */
export class StreamlineIntegrator {
  constructor(private field: GridField) {}

  rk4Step(p: Vec3, h: number): Vec3 {
    const f = this.field;
    const k1 = f.sample(p);
    const k2 = f.sample([p[0] + k1[0] * h * 0.5, p[1] + k1[1] * h * 0.5, p[2] + k1[2] * h * 0.5]);
    const k3 = f.sample([p[0] + k2[0] * h * 0.5, p[1] + k2[1] * h * 0.5, p[2] + k2[2] * h * 0.5]);
    const k4 = f.sample([p[0] + k3[0] * h, p[1] + k3[1] * h, p[2] + k3[2] * h]);
    return [
      p[0] + (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
      p[1] + (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
      p[2] + (h / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
    ];
  }

  /**
   * 从种子点积分一条流线。
   * @param maxSteps 最大步数
   * @param h 物理步长 (m)
   * @param stagnation 速度模低于此值终止 (驻点)
   * @returns 折线点序列
   */
  trace(seed: Vec3, h: number, maxSteps: number, stagnation = 0.05): Vec3[] {
    const pts: Vec3[] = [seed];
    let p = seed;
    const b = this.field.bounds;
    for (let s = 0; s < maxSteps; s++) {
      const vel = this.field.sample(p);
      const sp = Math.hypot(vel[0], vel[1], vel[2]);
      if (sp < stagnation) break;
      const next = this.rk4Step(p, h);
      // 出界即停 (留 2% 容差, 边界 clamp 会制造假流线)
      if (
        next[0] < b.min[0] - 0.02 || next[0] > b.max[0] + 0.02 ||
        next[1] < b.min[1] - 0.02 || next[1] > b.max[1] + 0.02 ||
        next[2] < b.min[2] - 0.02 || next[2] > b.max[2] + 0.02
      ) {
        pts.push(next);
        break;
      }
      pts.push(next);
      p = next;
    }
    return pts;
  }
}
