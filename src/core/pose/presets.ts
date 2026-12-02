// 四种标准风洞姿势预设 —— 角度经过运动学校验, 适配 1.65~1.95m 身高
import type { JointAngles } from '../types';

export interface PosePreset {
  key: string;
  name: string;
  description: string;
  angles: JointAngles;
}

export const POSE_PRESETS: PosePreset[] = [
  {
    key: 'aero-bar',
    name: '气动把位',
    description: '躯干接近水平, 小臂收拢前伸, 计时赛/铁三姿势',
    angles: {
      torsoLean: 82,
      hipAngle: 68,
      kneeAngle: 74,
      elbowAngle: 95,
      shoulderAngle: 52,
      neckAngle: 55,
      wristTuck: 52,
    },
  },
  {
    key: 'hoods',
    name: '握把休息位',
    description: '手变头握持, 日常巡航最常见的公路姿势',
    angles: {
      torsoLean: 55,
      hipAngle: 95,
      kneeAngle: 76,
      elbowAngle: 140,
      shoulderAngle: 48,
      neckAngle: 38,
      wristTuck: 18,
    },
  },
  {
    key: 'drops',
    name: '下把位',
    description: '握下弯把, 重心前移, 冲刺与高速巡航',
    angles: {
      torsoLean: 68,
      hipAngle: 82,
      kneeAngle: 75,
      elbowAngle: 115,
      shoulderAngle: 58,
      neckAngle: 44,
      wristTuck: 30,
    },
  },
  {
    key: 'upright',
    name: '直立放松位',
    description: '躯干直立、宽握, 爬坡或休闲骑姿, 迎风面积最大',
    angles: {
      torsoLean: 22,
      hipAngle: 128,
      kneeAngle: 80,
      elbowAngle: 160,
      shoulderAngle: 30,
      neckAngle: 20,
      wristTuck: 5,
    },
  },
];

export const ANGLE_META: Array<{
  key: keyof JointAngles;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  hint: string;
}> = [
  { key: 'torsoLean', label: '躯干俯角', min: 10, max: 88, step: 1, unit: '°', hint: '0 直立 / 90 水平' },
  { key: 'hipAngle', label: '髋折叠角', min: 55, max: 135, step: 1, unit: '°', hint: '躯干与大腿内角' },
  { key: 'kneeAngle', label: '膝关节角', min: 65, max: 100, step: 1, unit: '°', hint: '踩踏上止点附近' },
  { key: 'elbowAngle', label: '肘关节角', min: 70, max: 170, step: 1, unit: '°', hint: '越小收得越紧' },
  { key: 'shoulderAngle', label: '肩关节角', min: 20, max: 75, step: 1, unit: '°', hint: '大臂前伸幅度' },
  { key: 'neckAngle', label: '颈部仰角', min: 0, max: 70, step: 1, unit: '°', hint: '保持视线水平' },
  { key: 'wristTuck', label: '手腕收拢', min: 0, max: 60, step: 1, unit: '°', hint: '影响握把宽度' },
];
