// 3D 视图单例: 跨页面复用同一个 canvas/WebGL 上下文, 切换页面只换数据不重建场景
import { WindTunnelScene } from '../webgl/scene';
import type { GridField } from '../core/field/grid-field';
import type { Skeleton } from '../core/pose/skeleton';
import { h } from './dom';

let scene: WindTunnelScene | null = null;
let currentField: GridField | null = null;
let fpsEl: HTMLElement | null = null;
let particleEl: HTMLElement | null = null;

/** 独立于场景实例的显示选项, 场景未挂载时页面也能安全读写; 挂载时同步进场景 */
export const sceneOptions = {
  particleCount: 100_000,
  showParticles: true,
  showStreamlines: true,
  showSlice: false,
  showBody: true,
};

export function getScene(): WindTunnelScene | null {
  return scene;
}

/** 必须在已挂载场景中调用的场景方法用这个断言版本 */
export function requireScene(): WindTunnelScene {
  if (!scene) throw new Error('场景尚未初始化, 请先 mountStage()');
  return scene;
}

export function currentGrid(): GridField | null {
  return currentField;
}

export function mountStage(container: HTMLElement): WindTunnelScene {
  if (scene && scene.canvas.parentElement === container) {
    scene.start();
    return scene;
  }
  // canvas 跟随容器移动, GL 上下文保留
  if (!scene) {
    const canvas = document.createElement('canvas');
    scene = new WindTunnelScene(canvas);
    scene.onFps = (fps, count) => {
      if (fpsEl) fpsEl.textContent = `${fps} FPS`;
      if (particleEl) particleEl.textContent = `${(count / 10000).toFixed(1)}万 粒子`;
    };
  }
  container.innerHTML = '';
  container.append(scene.canvas);

  // HUD
  const tl = h('div', { class: 'hud tl' });
  fpsEl = h('div', {}, '-- FPS');
  particleEl = h('div', {}, '');
  const linear = h('div', {}, scene.halfFloatLinear ? '硬件三线性插值 ✓' : '软件插值(兼容模式)');
  tl.append(fpsEl, particleEl, linear);

  const legend = h('div', { class: 'hud bl legend' },
    h('span', {}, '慢'),
    h('div', { class: 'bar' }),
    h('span', {}, '快 (速度色带)'),
  );
  const tr = h('div', { class: 'hud tr' }, '左键旋转 · 右键平移 · 滚轮缩放');
  container.append(tl, legend, tr);

  // 同步全局选项到场景
  scene.options.particleCount = sceneOptions.particleCount;
  scene.options.showParticles = sceneOptions.showParticles;
  scene.options.showStreamlines = sceneOptions.showStreamlines;
  scene.options.showSlice = sceneOptions.showSlice;
  scene.options.showBody = sceneOptions.showBody;

  scene.resize();
  scene.start();
  return scene;
}

export function unmountStage() {
  scene?.stop();
}

export function loadFieldToScene(field: GridField, particleCount?: number) {
  const s = requireScene();
  currentField = field;
  sceneOptions.particleCount = particleCount ?? sceneOptions.particleCount;
  s.setField(field, sceneOptions.particleCount);
}

export function loadSkeletonA(sk: Skeleton) {
  requireScene().setSkeleton('A', sk);
}

export function loadSkeletonB(sk: Skeleton | null) {
  const s = requireScene();
  s.bodyHasB = !!sk;
  if (sk) s.setSkeleton('B', sk);
}

export function destroyScene() {
  scene?.destroy();
  scene = null;
  currentField = null;
}
