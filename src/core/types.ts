// 领域模型 —— IndexedDB 持久化的实体都在这里
import type { Vec3 } from '../core/math/vec3';

export type ID = string;

/** 骑手关节角度(度), 姿势由这些参数驱动 */
export interface JointAngles {
  /** 躯干俯角: 0=直立, 90=水平趴低 */
  torsoLean: number;
  /** 髋关节折叠角(大腿与躯干夹角) */
  hipAngle: number;
  /** 膝关节弯曲角 */
  kneeAngle: number;
  /** 肘关节弯曲角 */
  elbowAngle: number;
  /** 肩关节前伸角(大臂与躯干夹角) */
  shoulderAngle: number;
  /** 颈部仰角(保持视线水平) */
  neckAngle: number;
  /** 手腕内收(握把宽度变化), 度 */
  wristTuck: number;
}

export interface Rider {
  id: ID;
  name: string;
  /** 身高 m */
  height: number;
  /** 体重 kg */
  weight: number;
  /** 大腿/小腿/上臂/前臂/躯干长度 m, 由身高默认推算, 可微调 */
  segmentLengths: {
    torso: number;
    upperArm: number;
    forearm: number;
    thigh: number;
    shank: number;
  };
  createdAt: number;
  notes?: string;
}

/** 可保存的姿势: 关节角 + 派生的阻力面积(由工况/求解器填充) */
export interface Pose {
  id: ID;
  riderId: ID;
  name: string;
  angles: JointAngles;
  /** 最近一次求解得到的 CdA (m^2), 未计算为 null */
  lastCdA: number | null;
  createdAt: number;
}

export type EquipmentCategory = 'helmet' | 'wheelset' | 'frame' | 'kit';

export interface Equipment {
  id: ID;
  category: EquipmentCategory;
  name: string;
  brand: string;
  /** 厂家标称阻力面积修正 (m^2), 相对基准 */
  cdaDelta: number;
  /** 质量 kg */
  mass: number;
  /** 头盔: 尾翼长度 m; 轮组: 轮圈深度 m; 其余为 0 */
  featureLength: number;
  notes?: string;
}

/** 风洞工况 */
export interface TunnelCondition {
  id: ID;
  name: string;
  /** 来流风速 m/s */
  windSpeed: number;
  /** 偏航角 度 (0=正迎风) */
  yawAngle: number;
  /** 地面效应强度 0..1 (0=关闭, 1=移动地板全模拟) */
  groundEffect: number;
  /** 空气密度 kg/m^3 (ISA 海平面 1.225) */
  airDensity: number;
  /** 空气动力粘度 Pa·s */
  viscosity: number;
}

/** 规则网格速度场 (CFD 导入或简化求解产出) */
export interface VelocityFieldData {
  /** 网格维度 nx*ny*nz */
  dims: [number, number, number];
  /** 网格包围盒 min/max, 米 */
  bounds: { min: Vec3; max: Vec3 };
  /** 速度分量, 长度 3*nx*ny*nz, 顺序 [u0,v0,w0, u1,...], 索引 i + j*nx + k*nx*ny */
  u: Float32Array;
  v: Float32Array;
  w: Float32Array;
  /** 标量压力系数 Cp, 长度 nx*ny*nz */
  cp: Float32Array;
  /** 涡量幅值 |curl V|, 1/s */
  vorticity: Float32Array;
  /** 来源标记 */
  source: 'solver' | 'cfd-import';
}

/** 一次试验记录 */
export interface ExperimentRecord {
  id: ID;
  riderId: ID;
  poseId: ID;
  equipmentIds: ID[];
  conditionId: ID;
  /** 试验时间戳 */
  timestamp: number;
  /** 阻力面积 m^2 */
  cda: number;
  /** 阻力 N */
  dragForce: number;
  /** 该风速下克服风阻功率 W */
  aeroPower: number;
  /** 分解: 压差阻力/摩擦阻力占比 */
  pressureDragShare: number;
  /** 系统生成的建议 */
  suggestions: string[];
  /** 速度场快照在 IndexedDB 中的 key */
  fieldKey: string;
  source: 'solver' | 'cfd-import';
  notes?: string;
}

/** 姿势对比结果 */
export interface PoseComparison {
  poseA: { poseId: ID; cda: number; power: number };
  poseB: { poseId: ID; cda: number; power: number };
  cdaDelta: number;
  powerDelta: number;
  /** 在 40km/h 下每 40km 节省的秒数 */
  timeSavingPer40km: number;
}
