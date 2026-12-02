// 风洞引擎服务: 编排 骨架 → 求解 → 场缓存 → 试验记录 → 建议生成
import type {
  Equipment,
  ExperimentRecord,
  Pose,
  Rider,
  TunnelCondition,
  VelocityFieldData,
} from '../core/types';
import { buildSkeleton } from '../core/pose/skeleton';
import { dragPower, solveField, type SolverResult } from '../core/field/solver';
import { GridField } from '../core/field/grid-field';
import { db, uid } from '../core/storage/db';

export interface RunInput {
  rider: Rider;
  pose: Pose;
  condition: TunnelCondition;
  equipment: Equipment[];
  dims?: [number, number, number];
  onProgress?: (p: number) => void;
}

export interface RunOutput {
  field: GridField;
  raw: VelocityFieldData;
  cda: number;
  dragForce: number;
  power: number;
  pressureDragShare: number;
  record: ExperimentRecord;
}

/** 场缓存: 同会话内避免重复求解 (key = 实体 id 组合) */
const fieldCache = new Map<string, GridField>();

export function fieldCacheKey(poseId: string, conditionId: string, equipmentIds: string[]): string {
  return `${poseId}|${conditionId}|${[...equipmentIds].sort().join(',')}`;
}

export function getCachedField(key: string): GridField | undefined {
  return fieldCache.get(key);
}

export function clearFieldCache() {
  fieldCache.clear();
}

/** 运行简化求解器并落库一条试验记录 */
export async function runTunnel(input: RunInput): Promise<RunOutput> {
  const sk = buildSkeleton(input.rider, input.pose.angles);
  // 让出主线程, 便于 UI 进度条渲染
  await new Promise((r) => setTimeout(r, 16));
  const result: SolverResult = solveField({
    skeleton: sk,
    condition: input.condition,
    equipment: input.equipment,
    dims: input.dims,
    onProgress: input.onProgress,
  });
  const { force, power } = dragPower(result.cda, input.condition);
  const field = new GridField(result.field);
  const key = fieldCacheKey(input.pose.id, input.condition.id, input.equipment.map((e) => e.id));
  fieldCache.set(key, field);

  const fieldKey = uid('field');
  await db.fields.put(fieldKey, result.field);

  const suggestions = buildSuggestions(input, result, sk);
  const record: ExperimentRecord = {
    id: uid('rec'),
    riderId: input.rider.id,
    poseId: input.pose.id,
    equipmentIds: input.equipment.map((e) => e.id),
    conditionId: input.condition.id,
    timestamp: Date.now(),
    cda: result.cda,
    dragForce: force,
    aeroPower: power,
    pressureDragShare: result.pressureDragShare,
    suggestions,
    fieldKey,
    source: 'solver',
  };
  await db.records.put(record);
  // 回写姿势的最近 CdA
  const pose = await db.poses.get(input.pose.id);
  if (pose) {
    pose.lastCdA = result.cda;
    await db.poses.put(pose);
  }

  return {
    field,
    raw: result.field,
    cda: result.cda,
    dragForce: force,
    power,
    pressureDragShare: result.pressureDragShare,
    record,
  };
}

/** 基于试验结果生成可执行建议 (规则引擎) */
function buildSuggestions(input: RunInput, result: SolverResult, sk: ReturnType<typeof buildSkeleton>): string[] {
  const tips: string[] = [];
  const a = input.pose.angles;
  const eqNames = new Set(input.equipment.map((e) => e.name));

  if (a.torsoLean < 60) {
    tips.push(`躯干俯角仅 ${a.torsoLean}°, 每降低 10° 躯干俯角通常可减少 4-6% CdA; 建议在柔韧度允许范围内向 75-85° 靠拢`);
  } else {
    tips.push(`躯干俯角 ${a.torsoLean}° 已处于低阻区间, 注意保持核心稳定避免头部抬起破坏背部流线`);
  }
  if (a.elbowAngle > 130) {
    tips.push(`肘关节 ${a.elbowAngle}° 偏直, 大臂外展增加迎风面积; 建议收拢到 90-110° 并内收手肘`);
  }
  if (a.wristTuck < 25) {
    tips.push('握把偏宽, 可尝试气动把/休息把让双手内收, 肩部正面投影可减小约 8%');
  }
  if (result.diagnostics.wakeDeficitPeak > 0.3) {
    tips.push(`尾流峰值速度亏损 ${(result.diagnostics.wakeDeficitPeak * 100).toFixed(0)}%, 提示气流分离较强; 连体气动服与长尾头盔可延缓分离`);
  }
  if (![...eqNames].some((n) => n.includes('气动') || n.includes('连体'))) {
    tips.push('当前未使用气动装备组合, 连体服 + 气动头盔 + 高框轮组的典型收益合计约 0.02-0.03 m² CdA');
  }
  if (input.condition.yawAngle >= 8) {
    tips.push(`偏航角 ${input.condition.yawAngle}° 下侧风显著, 高框轮组的操纵裕度下降, 训练中注意控车权重`);
  }
  const headRise = sk.joints.head[1] - sk.joints.neckBase[1];
  if (headRise > 0.12) {
    tips.push('头部相对颈部上抬明显, 头盔与背部之间出现台阶; 收下颔让头盔尾翼贴近背部可进一步降阻');
  }
  tips.push(`本次压差阻力占比 ${(result.pressureDragShare * 100).toFixed(0)}%, 形状优化(降压差)比表面打磨(降摩擦)收益更大`);
  return tips;
}

/** 姿势对比: 同工况同装备下两次试验的差值 */
export function comparePoses(
  a: { cda: number },
  b: { cda: number },
  condition: TunnelCondition,
) {
  const cdaDelta = b.cda - a.cda;
  const powerA = dragPower(a.cda, condition).power;
  const powerB = dragPower(b.cda, condition).power;
  // 40km/h = 11.111 m/s, 该速度下功率差换算 40km 用时差
  const vRef = 40 / 3.6;
  const pA = 0.5 * condition.airDensity * vRef ** 3 * a.cda;
  const pB = 0.5 * condition.airDensity * vRef ** 3 * b.cda;
  const avgPower = (pA + pB) / 2;
  const time40km = 40000 / vRef;
  const timeSaving = avgPower > 0 ? ((pB - pA) / avgPower) * time40km : 0;
  return {
    cdaDelta,
    powerDelta: powerB - powerA,
    timeSavingPer40km: timeSaving,
  };
}
