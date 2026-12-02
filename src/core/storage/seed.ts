// 演示种子数据: 三个骑手 × 四种姿势, 装备库, 标准工况
import type {
  Equipment,
  Pose,
  Rider,
  TunnelCondition,
} from '../types';
import { defaultSegmentLengths } from '../pose/skeleton';
import { POSE_PRESETS } from '../pose/presets';
import { uid } from './db';

export const SEED_RIDERS: Array<Omit<Rider, 'id' | 'segmentLengths' | 'createdAt'>> = [
  { name: '林越', height: 1.72, weight: 64, notes: '职业公路车手, 柔韧度好, 习惯低趴气动位' },
  { name: '陈牧', height: 1.83, weight: 78, notes: '铁三年龄组选手, 肩宽, 关注头盔与轮组搭配' },
  { name: '周启航', height: 1.66, weight: 58, notes: '爬坡手, 轻体重, 常用上把休息位' },
];

export const SEED_EQUIPMENT: Array<Omit<Equipment, 'id'>> = [
  { category: 'helmet', name: '气动头盔 Aero-9', brand: 'Vortex', cdaDelta: -0.008, mass: 0.38, featureLength: 0.22, notes: '长尾盘, 计时赛取向' },
  { category: 'helmet', name: '公路通风头盔 RoadVent', brand: 'Vortex', cdaDelta: 0.002, mass: 0.26, featureLength: 0.08, notes: '散热优先' },
  { category: 'helmet', name: '铁三盔 TriShell', brand: 'NorthWave Lab', cdaDelta: -0.011, mass: 0.42, featureLength: 0.3, notes: '与背部衔接优化' },
  { category: 'wheelset', name: '80mm 碳刀', brand: 'SpinForge', cdaDelta: -0.006, mass: 1.62, featureLength: 0.08, notes: '高框, 侧风敏感' },
  { category: 'wheelset', name: '45mm 综合轮组', brand: 'SpinForge', cdaDelta: -0.002, mass: 1.48, featureLength: 0.045, notes: '全场景均衡' },
  { category: 'wheelset', name: '封闭碟轮', brand: 'NorthWave Lab', cdaDelta: -0.009, mass: 1.95, featureLength: 0.0, notes: '后轮专用, 室内场地' },
  { category: 'frame', name: '气动公路车架', brand: 'Kestrel', cdaDelta: -0.005, mass: 7.4, featureLength: 0, notes: '截翼管型, 内走线' },
  { category: 'frame', name: '轻量爬坡架', brand: 'Kestrel', cdaDelta: 0.001, mass: 6.8, featureLength: 0, notes: '圆管为主' },
  { category: 'kit', name: '连体气动服', brand: 'SkinLine', cdaDelta: -0.007, mass: 0.18, featureLength: 0, notes: '表面纹理延迟分离' },
  { category: 'kit', name: '宽松骑行服', brand: 'SkinLine', cdaDelta: 0.006, mass: 0.24, featureLength: 0, notes: '俱乐部款' },
];

export const SEED_CONDITIONS: Array<Omit<TunnelCondition, 'id'>> = [
  { name: '标准巡航 36km/h', windSpeed: 10, yawAngle: 0, groundEffect: 0.8, airDensity: 1.225, viscosity: 1.81e-5 },
  { name: '高速冲刺 54km/h', windSpeed: 15, yawAngle: 0, groundEffect: 0.8, airDensity: 1.225, viscosity: 1.81e-5 },
  { name: '侧风 10°', windSpeed: 10, yawAngle: 10, groundEffect: 0.8, airDensity: 1.225, viscosity: 1.81e-5 },
  { name: '无地面效应对照', windSpeed: 10, yawAngle: 0, groundEffect: 0, airDensity: 1.225, viscosity: 1.81e-5 },
];

export interface SeedBundle {
  riders: Rider[];
  poses: Pose[];
  equipment: Equipment[];
  conditions: TunnelCondition[];
}

export function buildSeedData(): SeedBundle {
  const now = Date.now();
  const riders: Rider[] = SEED_RIDERS.map((r, i) => ({
    ...r,
    id: uid('rider'),
    segmentLengths: defaultSegmentLengths(r.height),
    createdAt: now - (3 - i) * 86400_000,
  }));

  const poses: Pose[] = [];
  for (const rider of riders) {
    POSE_PRESETS.forEach((preset, i) => {
      poses.push({
        id: uid('pose'),
        riderId: rider.id,
        name: preset.name,
        angles: { ...preset.angles },
        lastCdA: null,
        createdAt: now - (4 - i) * 3600_000,
      });
    });
  }

  const equipment: Equipment[] = SEED_EQUIPMENT.map((e) => ({ ...e, id: uid('eq') }));
  const conditions: TunnelCondition[] = SEED_CONDITIONS.map((c) => ({ ...c, id: uid('cond') }));

  return { riders, poses, equipment, conditions };
}
