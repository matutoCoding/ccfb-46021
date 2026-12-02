# 骑行风洞流场可视化与姿势对比系统

浏览器内运行的骑行空气动力学工作台：骑手关节调姿、装备与工况管理、简化 CFD 求解、
WebGL2 十万级烟线粒子、压力/涡量云图、双姿势阻力对比，全部数据持久化在 IndexedDB。

纯 TypeScript + WebGL2，无三维框架、无 UI 框架，渲染与物理全部手写。

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5173
```

其他命令：

```bash
npm run build      # 类型检查 + 生产构建
npm run typecheck  # 仅 tsc --noEmit
npm run selfcheck  # Node 端数值自检 (运动学/CdA/流线)
npm run test:smoke # 无头浏览器 18 项冒烟测试 (需先 npm run dev)
npm run test:cfd   # CFD 导入与插值连续性验证
```

首次启动自动写入演示数据：3 名骑手 × 4 种标准姿势、10 件装备、4 种风洞工况。

## 六个页面

| 路由 | 页面 | 功能 |
|---|---|---|
| `#/riders` | 骑手 | 身高体重驱动节段长度，7 个关节角滑块实时调姿，4 种姿势预设 |
| `#/equipment` | 装备 | 头盔/轮组/车架/骑行服录入，CdA 修正量与特征尺寸 |
| `#/conditions` | 风洞工况 | 风速、偏航角、地面效应、空气密度/粘度，实时动压与雷诺数 |
| `#/flow` | 流场可视化 | 简化求解器/CFD 导入、GPU 烟线、RK4 流线、Cp 与涡量切片 |
| `#/compare` | 姿势对比 | 双骨架半透明叠加，ΔCdA/Δ功率/40km 用时差 |
| `#/records` | 试验记录 | 按骑手归档，指标表、规则引擎建议、场快照一键回放 |

## 核心算法

### 运动学 (`src/core/pose/skeleton.ts`)
- 五通位置固定，鞍座高度由**二分法**求解，使前膝命中目标膝内角（两骨 IK 反解）
- 曲柄约束精确：前脚掌始终落在 0.1725 m 曲柄圆周上（自检误差 < 1e-3 m）
- 身体包络为胶囊 + 椭球，半径随体重围度缩放，求解器与渲染器共用

### 速度场 (`src/core/field/`)
- **三线性插值**（`grid-field.ts`）：相邻网格单元共享角点值，数学上 C0 连续；
  另提供解析 Jacobian，`curl` 由解析梯度算出而非有限差分
- **RK4 流线积分器**：局部截断误差 O(h⁵)，驻点/出界自动终止
- **简化求解器**（`solver.ts`）：来流 + 软核正则化偶极子绕流 + 高斯尾流亏损 +
  反向涡对（CVP）+ 1/7 幂律地面边界层；CdA 经公开风洞数据标定
  （气动位 ≈0.22、直立位 ≈0.33 m²）
- **CFD 导入**（`cfd-import.ts`）：JSON / 规则网格 CSV，缺省 Cp 按伯努利补、
  缺省涡量按中心差分补，非有限值自动清洗

### GPU 粒子 (`src/webgl/particle-system.ts`)
- **Transform Feedback 双缓冲**：粒子物理全程驻留 GPU，CPU 零回读
- 每个粒子 6 个 float（位置/年龄/寿命/种子），中点法二阶积分，步长即帧时长
- 出界或寿命到期回收到喷嘴体积内重新发射，确定性哈希随机
- 速度场打包为 `RGBA16F` / `R16F` 3D 纹理，着色器内三线性采样与 CPU 同一数学定义
- 实测：无头 SwiftShader 软件渲染下 **10 万粒子稳定 60 FPS**，真机 GPU 余量更大

### 渲染 (`src/webgl/`)
- 手写 mat4/轨道相机/VAO 封装；胶囊=圆柱+端球，椭球=UV 球
- 切片在正交平面上对 3D 纹理采样，Cp 红蓝双色标、涡量紫橙色标（95 分位标定）
- 不支持 `OES_texture_half_float_linear` 的设备自动退化为最近邻兼容路径

## 目录结构

```
src/
  core/
    math/          vec3、mat4 (列主序)
    pose/          骨架运动学、四种姿势预设
    field/         网格场、RK4 积分、简化求解器、CFD 导入
    storage/       IndexedDB 封装、种子数据
    types.ts       领域模型
  webgl/           GL 封装、场纹理、粒子、流线、切片、骨架、场景编排
  ui/
    pages/         六个页面
    store.ts       发布订阅全局状态
    stage-view.ts  跨页面复用的 WebGL 场景单例
scripts/
  selfcheck.ts     数值自检
  smoke.mjs        无头浏览器冒烟测试
  test-cfd-import.mjs
```

## 数据与持久化

IndexedDB 六个对象仓：`riders / poses / equipment / conditions / records / fields`。
速度场体积大，单独存 `fields` 仓，试验记录只持有 `fieldKey` 引用，删除记录时级联清理。

## 已知边界

- 简化求解器是工程估算级（势流叠加模型），用于相对对比与教学演示，不替代 RANS/LES
- 半浮点纹理在不支持线性过滤的 GPU 上呈块状（功能不受影响）
- 粒子积分在 GPU 上用中点法（二阶），CPU 流线用 RK4（四阶），两者可互校
