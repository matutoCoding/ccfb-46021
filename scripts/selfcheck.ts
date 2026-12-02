// 数值自检: 运动学几何合理性 + 求解器 CdA 量级 (node 直接跑)
import { buildSkeleton, defaultSegmentLengths } from '../src/core/pose/skeleton';
import { POSE_PRESETS } from '../src/core/pose/presets';
import { solveField, dragPower } from '../src/core/field/solver';
import { GridField, StreamlineIntegrator } from '../src/core/field/grid-field';
import { buildSeedData, SEED_EQUIPMENT } from '../src/core/storage/seed';
import type { Rider } from './core/types';

const seed = buildSeedData();
const cond = seed.conditions[0]!;
const kit = seed.equipment.find((e) => e.name.includes('连体'))!;
const helmet = seed.equipment.find((e) => e.name.includes('Aero-9'))!;
const wheels = seed.equipment.find((e) => e.name.includes('80mm'))!;

console.log('=== 1. 运动学校验 (12 姿势) ===');
for (const rider of seed.riders) {
  for (const preset of POSE_PRESETS) {
    const sk = buildSkeleton(rider, preset.angles);
    const j = sk.joints;
    const bbDist = Math.hypot(
      j.ankleR[0] - sk.bottomBracket[0],
      j.ankleR[1] - sk.bottomBracket[1],
    );
    const handReach = j.handR[0] - j.pelvis[0];
    const ok =
      Math.abs(bbDist - 0.1725) < 1e-3 &&
      j.kneeR[1] > sk.bottomBracket[1] &&
      handReach > 0 &&
      j.head[1] > j.pelvis[1] - 0.1;
    console.log(
      `${rider.name.padEnd(4)} ${preset.name.padEnd(6)} ` +
        `鞍高=${j.pelvis[1].toFixed(3)} 膝高=${j.kneeR[1].toFixed(3)} ` +
        `手前伸=${handReach.toFixed(3)} 曲柄约束=${bbDist.toFixed(4)} ${ok ? 'OK' : 'FAIL'}`,
    );
  }
}

console.log('\n=== 2. 求解器 CdA (标准巡航 10m/s) ===');
const cdaByPose = new Map<string, number>();
for (const preset of POSE_PRESETS) {
  const rider: Rider = {
    id: 't',
    name: '测试',
    height: 1.78,
    weight: 70,
    segmentLengths: defaultSegmentLengths(1.78, 70),
    createdAt: 0,
  };
  const sk = buildSkeleton(rider, preset.angles);
  const result = solveField({
    skeleton: sk,
    condition: cond,
    equipment: [kit, helmet, wheels],
    dims: [44, 30, 30],
  });
  cdaByPose.set(preset.key, result.cda);
  const { force, power } = dragPower(result.cda, cond);
  console.log(
    `${preset.name.padEnd(6)} CdA=${result.cda.toFixed(4)} m²  ` +
      `阻力=${force.toFixed(1)} N  功率=${power.toFixed(1)} W  ` +
      `Cp_min=${result.diagnostics.minSurfaceCp.toFixed(2)}  ` +
      `尾流峰值亏损=${(result.diagnostics.wakeDeficitPeak * 100).toFixed(0)}%`,
  );
}

console.log('\n=== 3. 场连续性与流线积分 ===');
const r0 = seed.riders[0]!;
const sk0 = buildSkeleton(r0, POSE_PRESETS[0]!.angles);
const res = solveField({ skeleton: sk0, condition: cond, equipment: [kit], dims: [44, 30, 30] });
const field = new GridField(res.field);
// 相邻采样点差值应有限且平滑
let maxJump = 0;
for (let i = 0; i < 1000; i++) {
  const p: [number, number, number] = [
    -1.5 + Math.random() * 5,
    0.1 + Math.random() * 2,
    -1 + Math.random() * 2,
  ];
  const a = field.sample(p);
  const b = field.sample([p[0] + 1e-5, p[1], p[2]]);
  maxJump = Math.max(maxJump, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
}
console.log(`微小位移最大速度跳变: ${maxJump.toExponential(2)} (应 ~1e-5 量级, 证明 C0 连续)`);

const integ = new StreamlineIntegrator(field);
const line = integ.trace([-1.5, 1.3, 0.3], 0.03, 300);
const speeds = line.map((p) => field.speed(p));
console.log(`流线点数=${line.length}, 速度范围 ${Math.min(...speeds).toFixed(2)}..${Math.max(...speeds).toFixed(2)} m/s`);
const monotoneX = line.every((p, i) => i === 0 || p[0] >= line[i - 1]![0] - 0.02);
console.log(`流线总体下行游方向: ${monotoneX ? 'OK' : 'CHECK'}`);

console.log('\n=== 4. 姿势差量级 ===');
const aero = cdaByPose.get('aero-bar')!;
const upright = cdaByPose.get('upright')!;
const p1 = dragPower(aero, cond).power;
const p2 = dragPower(upright, cond).power;
console.log(`气动 vs 直立: ΔCdA=${(upright - aero).toFixed(4)} m², ${(p2 - p1).toFixed(0)} W @36km/h`);
void SEED_EQUIPMENT;
