// 简化稳态求解器: 来流 + 三维偶极子绕流(胶囊/椭球) + 高斯尾流亏损 + 反向涡对 + 地面边界层
// 定位: 工程估算级, 不替代 RANS/LES, 但保证流场物理结构完整(驻点/绕流/尾流/涡量)且全域连续
import type { Equipment, TunnelCondition, VelocityFieldData } from '../types';
import type { Skeleton, Capsule } from '../pose/skeleton';
import { distanceToBody } from '../pose/skeleton';
import { clamp, sub, scale, add, rotateY, type Vec3 } from '../math/vec3';

export interface SolverObstacle extends Capsule {
  /** 尾流强度系数 */
  wakeStrength: number;
}

export interface SolverInput {
  skeleton: Skeleton;
  condition: TunnelCondition;
  equipment: Equipment[];
  dims?: [number, number, number];
  bounds?: VelocityFieldData['bounds'];
  onProgress?: (p: number) => void;
}

interface BikeGeometry {
  wheelbase: number;
  frontWheel: Vec3;
  rearWheel: Vec3;
  wheelRadius: number;
  rimDepth: number;
}

/** 由骨架反推自行车几何, 并把装备(轮组深度等)并入障碍物 */
function buildObstacles(sk: Skeleton, equipment: Equipment[]): { obstacles: SolverObstacle[]; bike: BikeGeometry } {
  const bb = sk.bottomBracket;
  const wheelRadius = 0.335;
  const rearWheel: Vec3 = [bb[0] - 0.42, wheelRadius, 0];
  const frontWheel: Vec3 = [bb[0] + 0.58, wheelRadius, 0];

  const wheelset = equipment.find((e) => e.category === 'wheelset');
  const rimDepth = wheelset ? wheelset.featureLength : 0.03;
  // 刀圈等效为更厚的薄盘
  const wheelThick = 0.012 + rimDepth * 0.25;

  const obstacles: SolverObstacle[] = sk.capsules.map((c) => ({ ...c, wakeStrength: 0.32 }));
  for (const e of sk.ellipsoids) {
    const r = Math.min(e.radii[0], e.radii[1], e.radii[2]);
    obstacles.push({ a: e.center, b: add(e.center, [0.001, 0, 0]), radius: r, wakeStrength: 0.28 });
  }

  // 车轮: 沿轮圈周向布 8 段胶囊近似圆环
  for (const hub of [rearWheel, frontWheel]) {
    const N = 8;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2;
      const a1 = ((i + 1) / N) * Math.PI * 2;
      obstacles.push({
        a: [hub[0] + Math.cos(a0) * wheelRadius, hub[1] + Math.sin(a0) * wheelRadius, 0],
        b: [hub[0] + Math.cos(a1) * wheelRadius, hub[1] + Math.sin(a1) * wheelRadius, 0],
        radius: wheelThick,
        wakeStrength: 0.18,
      });
    }
  }
  // 车架: 上管/下管/座管/前叉
  const frameTubes: Array<[Vec3, Vec3]> = [
    [bb, sk.saddle],
    [bb, [sk.handlebarCenter[0] - 0.05, sk.handlebarCenter[1] - 0.08, 0]],
    [[bb[0] - 0.42, wheelRadius * 2, 0], sk.saddle],
    [[bb[0] + 0.58, wheelRadius * 2 - 0.02, 0], sk.handlebarCenter],
  ];
  for (const [a, b] of frameTubes) {
    obstacles.push({ a, b, radius: 0.022, wakeStrength: 0.15 });
  }

  return {
    obstacles,
    bike: { wheelbase: frontWheel[0] - rearWheel[0], frontWheel, rearWheel, wheelRadius, rimDepth },
  };
}

/** 胶囊最近点 */
function nearestOnCapsule(p: Vec3, o: SolverObstacle): { q: Vec3; d: number; axis: Vec3 } {
  const ab = sub(o.b, o.a);
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 > 1e-12 ? clamp(((p[0] - o.a[0]) * ab[0] + (p[1] - o.a[1]) * ab[1] + (p[2] - o.a[2]) * ab[2]) / l2, 0, 1) : 0;
  const q: Vec3 = [o.a[0] + ab[0] * t, o.a[1] + ab[1] * t, o.a[2] + ab[2] * t];
  const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const axis = l2 > 1e-12 ? scale(ab, 1 / Math.sqrt(l2)) : [1, 0, 0] as Vec3;
  return { q, d, axis };
}

export interface SolverResult {
  field: VelocityFieldData;
  cda: number;
  pressureDragShare: number;
  diagnostics: {
    frontalArea: number;
    minSurfaceCp: number;
    wakeDeficitPeak: number;
  };
}

export function solveField(input: SolverInput): SolverResult {
  const { skeleton: sk, condition } = input;
  const dims = input.dims ?? [44, 30, 30];
  const [nx, ny, nz] = dims;
  const bounds = input.bounds ?? {
    min: [-1.6, 0, -1.1] as Vec3,
    max: [3.6, 2.3, 1.1] as Vec3,
  };

  const yaw = (condition.yawAngle * Math.PI) / 180;
  const U = condition.windSpeed;
  // 风沿 +X; 偏航时来流方向绕 Y 旋转
  const windDir = rotateY([1, 0, 0], yaw);
  const freeStream: Vec3 = scale(windDir, U);
  const ge = condition.groundEffect;

  const { obstacles } = buildObstacles(sk, input.equipment);
  const helmet = input.equipment.find((e) => e.category === 'helmet');
  const helmetTail = helmet ? helmet.featureLength : 0;
  const kit = input.equipment.find((e) => e.category === 'kit');
  const kitSmoothing = kit ? 1.15 : 1.0; // 连体服延缓分离

  const n = nx * ny * nz;
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  const w = new Float32Array(n);
  const cp = new Float32Array(n);
  const vorticity = new Float32Array(n);

  const dx = (bounds.max[0] - bounds.min[0]) / (nx - 1);
  const dy = (bounds.max[1] - bounds.min[1]) / (ny - 1);
  const dz = (bounds.max[2] - bounds.min[2]) / (nz - 1);
  const blDelta = 0.35 * ge + 0.02; // 地面边界层厚度
  const wakeLength = 1.1 + helmetTail * 2.2;

  let wakePeak = 0;
  let minCp = 1;

  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = i + nx * (j + ny * k);
        const p: Vec3 = [
          bounds.min[0] + i * dx,
          bounds.min[1] + j * dy,
          bounds.min[2] + k * dz,
        ];

        let vel: Vec3 = [...freeStream];
        let nearestD = Infinity;
        let nearestQ: Vec3 = p;
        let nearestR = 0.05;
        let nearestWake = 0.3;

        // ---- 1. 障碍物绕流: 球体偶极子模型 + 胶囊轴向修正 ----
        for (const o of obstacles) {
          const { q, d, axis } = nearestOnCapsule(p, o);
          const radial = sub(p, q);
          const r = Math.max(d, o.radius * 0.4);
          if (r > o.radius * 4.5) continue;
          if (d < nearestD) {
            nearestD = d;
            nearestQ = q;
            nearestR = o.radius;
            nearestWake = o.wakeStrength;
          }
          const rl = Math.hypot(radial[0], radial[1], radial[2]) || 1e-6;
          const nHat = scale(radial, 1 / rl);
          // 球偶极子: 表面无穿透; r 用软核正则化, 避免近体奇异性导致速度爆炸
          const axial = Math.abs(radial[0] * axis[0] + radial[1] * axis[1] + radial[2] * axis[2]) / rl;
          const cylBlend = 1 - 0.45 * axial;
          const softR = Math.max(r, o.radius * 0.5);
          const strength = Math.min(1.2, (o.radius / softR) ** 3 * cylBlend);
          const uDotN = freeStream[0] * nHat[0] + freeStream[1] * nHat[1] + freeStream[2] * nHat[2];
          // 径向速度抵消(无穿透), 切向按伯努利侧吸
          const radialV = scale(nHat, uDotN * strength);
          const tangentV = scale(sub(freeStream, scale(nHat, uDotN)), strength * 0.45);
          vel = add(vel, add(scale(radialV, -1), tangentV));
        }

        // ---- 2. 尾流: 下游速度亏损高斯 + 稳态反向涡对 ----
        if (Number.isFinite(nearestD)) {
          const fromQ = sub(p, nearestQ);
          const s = fromQ[0] * windDir[0] + fromQ[1] * windDir[1] + fromQ[2] * windDir[2];
          if (s > 0) {
            const along = scale(windDir, s);
            const perp = sub(fromQ, along);
            const perpDist = Math.hypot(perp[0], perp[1], perp[2]);
            const sigma = nearestR * (1 + 0.55 * (s / nearestR));
            const decay = Math.exp(-s / wakeLength) * kitSmoothing;
            const gauss = Math.exp(-(perpDist * perpDist) / (2 * sigma * sigma));
            const deficit = U * nearestWake * decay * gauss;
            vel = add(vel, scale(windDir, -deficit));
            if (deficit > wakePeak) wakePeak = deficit;

            // 反向涡对 (CVP): 尾流截面内的周向诱导速度, 强度随下游衰减
            if (perpDist > 1e-4 && s < wakeLength * 3) {
              const swirl = nearestWake * U * 0.55 * decay * gauss;
              // 绕 windDir 的周向方向 (取 perp 在 YZ 平面的垂直向量)
              const circ: Vec3 = [
                0,
                -perp[2] / (perpDist || 1),
                perp[1] / (perpDist || 1),
              ];
              // 旋转回偏航坐标系: circ 沿风轴卷绕
              const rotated = rotateY(circ, yaw);
              vel = add(vel, scale(rotated, swirl));
            }
          }
          // 体内强制近零速(避免粒子穿模)
          if (nearestD < nearestR * 0.55) {
            vel = scale(vel, clamp(nearestD / (nearestR * 0.55), 0.02, 1));
          }
        }

        // ---- 3. 地面效应: 1/7 幂律边界层 + 法向速度抑制 ----
        if (p[1] < blDelta * 3) {
          const eta = clamp(p[1] / blDelta, 0, 1);
          const blFactor = ge > 0.01 ? eta ** (1 / 7) : 1;
          vel[0] *= 1 - ge * 0.25 * (1 - blFactor);
          vel[2] *= 1 - ge * 0.25 * (1 - blFactor);
          vel[1] *= 1 - ge * 0.9 * Math.exp(-p[1] / (blDelta * 0.5));
        }

        // ---- 4. 远场/入口回归来流 ----
        const inletDist = p[0] - bounds.min[0];
        const inletBlend = clamp(inletDist / (3 * dx), 0, 1);
        vel[0] = freeStream[0] + (vel[0] - freeStream[0]) * inletBlend;
        vel[2] = freeStream[2] + (vel[2] - freeStream[2]) * inletBlend;

        u[idx] = vel[0];
        v[idx] = vel[1];
        w[idx] = vel[2];

        const speed = Math.hypot(vel[0], vel[1], vel[2]);
        const c = clamp(1 - (speed / U) ** 2, -2.5, 1.2);
        cp[idx] = c;
        if (nearestD < nearestR * 2 && c < minCp) minCp = c;
      }
    }
    input.onProgress?.(0.85 * ((k + 1) / nz));
  }

  // ---- 5. 中心差分涡量 (节点场, 一阶精度但与三线性插值配合后视觉连续) ----
  const at = (i: number, j: number, k: number) => {
    const ci = clamp(i, 0, nx - 1);
    const cj = clamp(j, 0, ny - 1);
    const ck = clamp(k, 0, nz - 1);
    return ci + nx * (cj + ny * ck);
  };
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = i + nx * (j + ny * k);
        const dvzdy = (w[at(i, j + 1, k)] - w[at(i, j - 1, k)]) / (2 * dy);
        const dvydz = (v[at(i, j, k + 1)] - v[at(i, j, k - 1)]) / (2 * dz);
        const duxdz = (u[at(i, j, k + 1)] - u[at(i, j, k - 1)]) / (2 * dz);
        const dvzdx = (w[at(i + 1, j, k)] - w[at(i - 1, j, k)]) / (2 * dx);
        const duydx = (v[at(i + 1, j, k)] - v[at(i - 1, j, k)]) / (2 * dx);
        const duxdy = (u[at(i, j + 1, k)] - u[at(i, j - 1, k)]) / (2 * dy);
        const cxv = dvzdy - dvydz;
        const cyv = duxdz - dvzdx;
        const czv = duydx - duxdy;
        vorticity[idx] = Math.hypot(cxv, cyv, czv);
      }
    }
    input.onProgress?.(0.85 + 0.15 * ((k + 1) / nz));
  }

  // ---- 6. 阻力面积估算 ----
  const cda = estimateCdA(sk, obstacles, condition, input.equipment);
  const pressureShare = clamp(0.72 + (1 - kitSmoothing) * 0.1 + ge * 0.05, 0.6, 0.9);

  return {
    field: { dims, bounds, u, v, w, cp, vorticity, source: 'solver' },
    cda,
    pressureDragShare: pressureShare,
    diagnostics: {
      frontalArea: cda / 0.92,
      minSurfaceCp: minCp,
      wakeDeficitPeak: wakePeak / U,
    },
  };
}

/**
 * CdA 模型: 障碍物迎风投影面积 × 形状系数, 叠加装备修正与工况修正。
 * 校准目标: 公路车直立 ~0.36, 气动姿势 ~0.24, 与公开风洞数据同量级。
 */
function estimateCdA(
  sk: Skeleton,
  obstacles: SolverObstacle[],
  cond: TunnelCondition,
  equipment: Equipment[],
): number {
  const yaw = (cond.yawAngle * Math.PI) / 180;
  const wind: Vec3 = [Math.cos(yaw), 0, -Math.sin(yaw)];
  let area = 0;

  for (const o of obstacles) {
    const axis = sub(o.b, o.a);
    const al = Math.hypot(axis[0], axis[1], axis[2]) || 1e-6;
    const aHat = scale(axis, 1 / al);
    const cosA = aHat[0] * wind[0] + aHat[1] * wind[1] + aHat[2] * wind[2];
    // 圆柱斜置迎风投影: 2r L |sin θ| + 端面 πr²
    area += 2 * o.radius * al * Math.sqrt(Math.max(0, 1 - cosA * cosA)) + Math.PI * o.radius * o.radius;
  }
  // 投影重叠扣减(人体部件互相遮挡), 经验系数
  // 公开风洞数据标定: 直立 CdA≈0.36, 气动位≈0.22-0.26
  let cda = area * 0.42;

  // 躯干越平, 压差阻力越低
  const lean = sk.joints.neckBase[1] - sk.joints.pelvis[1];
  const torsoLen = Math.hypot(
    sk.joints.neckBase[0] - sk.joints.pelvis[0],
    lean,
    sk.joints.neckBase[2] - sk.joints.pelvis[2],
  ) || 1;
  const flatness = 1 - Math.abs(lean) / torsoLen; // 1 = 完全水平
  cda *= 1 - 0.22 * flatness;

  // 装备标称修正直接叠加
  for (const e of equipment) cda += e.cdaDelta;

  // 偏航: 小偏航通常因对齐效应略降, 大偏航上升
  cda *= 1 - 0.05 * Math.cos(yaw * 2) + 0.12 * Math.abs(Math.sin(yaw)) ** 2;
  // 地面效应: 移动地板消除地面边界层, 略降
  cda *= 1 - 0.03 * cond.groundEffect;

  return clamp(cda, 0.15, 0.5);
}

export function dragPower(cda: number, cond: TunnelCondition): { force: number; power: number } {
  const force = 0.5 * cond.airDensity * cond.windSpeed ** 2 * cda;
  return { force, power: force * cond.windSpeed };
}

/** 距离场辅助: 供渲染器判断身体表面点 */
export function bodySurfaceInfo(p: Vec3, sk: Skeleton) {
  return distanceToBody(p, sk);
}
