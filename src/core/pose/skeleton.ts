// 骑手骨架: 关节角度驱动的运动学 (矢状面 X-Y, 左右按肩/髋宽度展开)
// 几何约束: 五通(BB)固定, 鞍座高度由髋/膝角二分求解, 保证前脚掌始终落在曲柄梢圆周上
// 角度约定: 全部用度。躯干俯角 0=直立 90=水平; 关节角为相邻骨骼的内角
import type { JointAngles, Rider } from '../types';
import type { Vec3 } from '../math/vec3';
import { add, clamp, lerp, scale, sub } from '../math/vec3';

export type JointName =
  | 'pelvis'
  | 'neckBase'
  | 'head'
  | 'shoulderR' | 'shoulderL'
  | 'elbowR' | 'elbowL'
  | 'handR' | 'handL'
  | 'hipR' | 'hipL'
  | 'kneeR' | 'kneeL'
  | 'ankleR' | 'ankleL'
  | 'toeR' | 'toeL';

export interface Capsule {
  a: Vec3;
  b: Vec3;
  radius: number;
}

export interface Ellipsoid {
  center: Vec3;
  radii: Vec3;
}

export interface Skeleton {
  joints: Record<JointName, Vec3>;
  capsules: Capsule[];
  ellipsoids: Ellipsoid[];
  bottomBracket: Vec3;
  crankForward: Vec3;
  handlebarCenter: Vec3;
  saddle: Vec3;
}

const D2R = Math.PI / 180;
const CRANK_LENGTH = 0.1725;
const BB_Y = 0.335;
const SADDLE_SETBACK = 0.1;

/** 由身高推算默认节段长度 (人体测量比例, 单位 m) */
export function defaultSegmentLengths(height: number): Rider['segmentLengths'] {
  return {
    torso: height * 0.29,
    upperArm: height * 0.186,
    forearm: height * 0.146,
    thigh: height * 0.245,
    shank: height * 0.246,
  };
}

/** 两骨 IK: 已知根/目标/骨长, 返回关节位置, bendSign 控制弯曲方向 */
function twoBoneIK(root: Vec3, target: Vec3, l1: number, l2: number, bendSign: 1 | -1): Vec3 {
  const toTarget = sub(target, root);
  const d = Math.hypot(toTarget[0], toTarget[1], toTarget[2]);
  const clamped = clamp(d, Math.abs(l1 - l2) + 1e-6, l1 + l2 - 1e-6);
  const x = (l1 * l1 - l2 * l2 + clamped * clamped) / (2 * clamped);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const dir: Vec3 = d > 1e-9 ? scale(toTarget, 1 / d) : [1, 0, 0];
  const base = add(root, scale(dir, x));
  const perp: Vec3 = [-dir[1], dir[0], 0];
  const pl = Math.hypot(perp[0], perp[1]) || 1;
  return add(base, scale([perp[0] / pl, perp[1] / pl, 0], h * bendSign));
}

export function buildSkeleton(rider: Rider, angles: JointAngles): Skeleton {
  const L = rider.segmentLengths;
  const girth = Math.sqrt(clamp(rider.weight, 40, 120) / 70);
  const lean = angles.torsoLean * D2R;
  const torsoAbs = Math.PI / 2 - lean; // 躯干方向相对 +X 的夹角

  const bottomBracket: Vec3 = [0, BB_Y, 0];

  // ---- 腿部: 两骨 IK 反解。膝角滑块控制弯曲度, 鞍座高度二分求解使前膝命中目标角 ----
  // 髋角滑块改为驱动鞍座后移量(折叠越多座垫越靠后), 几何上始终可解
  const hipW = 0.075 * rider.height * girth;
  const setback = SADDLE_SETBACK + (clamp(angles.hipAngle, 55, 135) - 90) * 0.0016;
  const pelvisX = bottomBracket[0] - setback;
  // 前曲柄水平向前, 踏板高度在 BB 稍下
  const frontPedal: Vec3 = [bottomBracket[0] + CRANK_LENGTH, bottomBracket[1] - 0.015, hipW];
  const rearPedal: Vec3 = [bottomBracket[0] - CRANK_LENGTH, bottomBracket[1] + 0.015, -hipW];

  /** 给定鞍座高度, 用 IK 解前膝, 返回实际膝内角(度) */
  const kneeAtSaddle = (pelvisY: number): { knee: Vec3; ankle: Vec3; angleDeg: number } => {
    const hip: Vec3 = [pelvisX, pelvisY - 0.03, hipW];
    const knee = twoBoneIK(hip, frontPedal, L.thigh, L.shank, 1);
    const v1 = sub(hip, knee);
    const v2 = sub(frontPedal, knee);
    const cosA = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(v1[0], v1[1]) * Math.hypot(v2[0], v2[1]) || 1);
    return { knee, ankle: frontPedal, angleDeg: (Math.acos(clamp(cosA, -1, 1)) * 180) / Math.PI };
  };
  // 鞍座越高腿越直(膝角越大), 单调; 二分匹配目标膝角
  const targetKnee = clamp(angles.kneeAngle, 65, 100);
  let lo = 0.5;
  let hi = 1.2;
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    if (kneeAtSaddle(mid).angleDeg > targetKnee) hi = mid;
    else lo = mid;
  }
  const pelvisY = (lo + hi) / 2;
  const pelvis: Vec3 = [pelvisX, pelvisY, 0];

  const torsoDir: Vec3 = [Math.cos(torsoAbs), Math.sin(torsoAbs), 0];
  const neckBase = add(pelvis, scale(torsoDir, L.torso));
  const headAbs = torsoAbs + angles.neckAngle * D2R * 0.6;
  const head = add(neckBase, scale([Math.cos(headAbs), Math.sin(headAbs), 0], 0.11 * rider.height / 1.75));

  const shoulderW = 0.105 * rider.height * girth;
  const tuck = clamp(angles.wristTuck, 0, 60) / 60;
  const handZ = shoulderW * (1 - 0.55 * tuck);

  // 大臂/前臂: 内角公式 foreAbs = upperAbs + (180 - elbow)
  const upperArmAbs = torsoAbs - angles.shoulderAngle * D2R;
  const foreArmAbs = upperArmAbs + (Math.PI - angles.elbowAngle * D2R);
  const upperArmDir: Vec3 = [Math.cos(upperArmAbs), Math.sin(upperArmAbs), 0];
  const foreArmDir: Vec3 = [Math.cos(foreArmAbs), Math.sin(foreArmAbs), 0];

  const joints = {} as Record<JointName, Vec3>;
  joints.pelvis = pelvis;
  joints.neckBase = neckBase;
  joints.head = head;

  for (const side of ['R', 'L'] as const) {
    const sz = side === 'R' ? 1 : -1;
    const shoulder: Vec3 = [neckBase[0], neckBase[1] - 0.02, sz * shoulderW];
    const elbow = add(shoulder, scale(upperArmDir, L.upperArm));
    elbow[2] = sz * shoulderW * (1 - 0.25 * tuck);
    const hand = add(elbow, scale(foreArmDir, L.forearm));
    hand[2] = sz * handZ;
    joints[`shoulder${side}`] = shoulder;
    joints[`elbow${side}`] = elbow;
    joints[`hand${side}`] = hand;
  }

  const hipR: Vec3 = [pelvisX, pelvisY - 0.03, hipW];
  const hipL: Vec3 = [pelvisX, pelvisY - 0.03, -hipW];
  joints.hipR = hipR;
  joints.hipL = hipL;

  const frontLeg = kneeAtSaddle(pelvisY);
  const kneeR = frontLeg.knee;
  const ankleR = frontLeg.ankle;
  const toeR = add(ankleR, [0.16 * rider.height / 1.75, -0.015, 0]);
  joints.kneeR = kneeR;
  joints.ankleR = ankleR;
  joints.toeR = toeR;

  const crankForward: Vec3 = [ankleR[0] - bottomBracket[0], ankleR[1] - bottomBracket[1], 0];
  // 后踏板: 曲柄对侧, 两骨 IK
  const kneeL = twoBoneIK(hipL, rearPedal, L.thigh, L.shank, 1);
  joints.kneeL = kneeL;
  joints.ankleL = rearPedal;
  joints.toeL = add(rearPedal, [0.14 * rider.height / 1.75, 0, 0]);

  const handlebarCenter: Vec3 = [
    (joints.handR[0] + joints.handL[0]) / 2,
    (joints.handR[1] + joints.handL[1]) / 2,
    0,
  ];
  const saddle: Vec3 = [pelvis[0] - 0.02, pelvis[1] - 0.06, 0];

  const g = girth;
  const capsules: Capsule[] = [
    { a: pelvis, b: neckBase, radius: 0.135 * g },
    { a: joints.shoulderR, b: joints.elbowR, radius: 0.045 * g },
    { a: joints.shoulderL, b: joints.elbowL, radius: 0.045 * g },
    { a: joints.elbowR, b: joints.handR, radius: 0.04 * g },
    { a: joints.elbowL, b: joints.handL, radius: 0.04 * g },
    { a: hipR, b: kneeR, radius: 0.075 * g },
    { a: hipL, b: kneeL, radius: 0.075 * g },
    { a: kneeR, b: ankleR, radius: 0.055 * g },
    { a: kneeL, b: joints.ankleL, radius: 0.055 * g },
  ];
  const ellipsoids: Ellipsoid[] = [
    { center: head, radii: [0.115, 0.125, 0.105].map((r) => r * g) as Vec3 },
    { center: lerp(pelvis, neckBase, 0.35), radii: [0.16 * g, 0.13 * g, 0.15 * g] },
    { center: pelvis, radii: [0.14 * g, 0.11 * g, 0.13 * g] },
  ];

  return { joints, capsules, ellipsoids, bottomBracket, crankForward, handlebarCenter, saddle };
}

/** 点到骨架的最近距离与法线(求解器障碍项用) */
export function distanceToBody(p: Vec3, sk: Skeleton): { dist: number; normal: Vec3 } {
  let best = Infinity;
  let bestPoint: Vec3 = p;

  for (const cap of sk.capsules) {
    const ab = sub(cap.b, cap.a);
    const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = l2 > 1e-12 ? clamp(((p[0] - cap.a[0]) * ab[0] + (p[1] - cap.a[1]) * ab[1] + (p[2] - cap.a[2]) * ab[2]) / l2, 0, 1) : 0;
    const q: Vec3 = [cap.a[0] + ab[0] * t, cap.a[1] + ab[1] * t, cap.a[2] * ab[2] * t];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - cap.radius;
    if (d < best) {
      best = d;
      bestPoint = q;
    }
  }
  for (const e of sk.ellipsoids) {
    const rel: Vec3 = [
      (p[0] - e.center[0]) / e.radii[0],
      (p[1] - e.center[1]) / e.radii[1],
      (p[2] - e.center[2]) / e.radii[2],
    ];
    const n = Math.hypot(rel[0], rel[1], rel[2]);
    const surface: Vec3 = [
      e.center[0] + (rel[0] / (n || 1)) * e.radii[0],
      e.center[1] + (rel[1] / (n || 1)) * e.radii[1],
      e.center[2] + (rel[2] / (n || 1)) * e.radii[2],
    ];
    const d = (n - 1) * Math.min(e.radii[0], e.radii[1], e.radii[2]);
    if (d < best) {
      best = d;
      bestPoint = surface;
    }
  }

  const diff = sub(p, bestPoint);
  const dl = Math.hypot(diff[0], diff[1], diff[2]);
  const normal: Vec3 = dl > 1e-9 ? [diff[0] / dl, diff[1] / dl, diff[2] / dl] : [1, 0, 0];
  return { dist: best, normal };
}
