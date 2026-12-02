// 轨道相机: 鼠标拖拽旋转、滚轮缩放、右键平移; 输出 view-projection 矩阵
import { identity, invert, lookAt, multiply, perspective, transformPoint, type Mat4 } from '../core/math/mat4';
import type { Vec3 } from '../core/math/vec3';
import { add, scale, sub } from '../core/math/vec3';

export class OrbitCamera {
  azimuth = -0.7;
  elevation = 0.32;
  distance = 5.2;
  target: Vec3 = [0.9, 0.9, 0];
  fov = 50 * (Math.PI / 180);
  near = 0.05;
  far = 60;
  aspect = 1;

  private dragging: 'rotate' | 'pan' | null = null;
  private lastX = 0;
  private lastY = 0;

  attach(canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContext);
  }

  detach(canvas: HTMLCanvasElement) {
    canvas.removeEventListener('pointerdown', this.onDown);
    canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('contextmenu', this.onContext);
  }

  setAspect(w: number, h: number) {
    this.aspect = w / h;
  }

  private onContext = (e: Event) => e.preventDefault();

  private onDown = (e: PointerEvent) => {
    this.dragging = e.button === 2 ? 'pan' : 'rotate';
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (this.dragging === 'rotate') {
      this.azimuth -= dx * 0.008;
      this.elevation = Math.max(-1.2, Math.min(1.45, this.elevation + dy * 0.008));
    } else {
      const panScale = this.distance * 0.0012;
      const right: Vec3 = [Math.cos(this.azimuth), 0, -Math.sin(this.azimuth)];
      const up: Vec3 = [0, 1, 0];
      this.target = add(this.target, add(scale(right, -dx * panScale), scale(up, dy * panScale)));
    }
  };

  private onUp = () => {
    this.dragging = null;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.distance = Math.max(1.2, Math.min(16, this.distance * (1 + Math.sign(e.deltaY) * 0.08)));
  };

  eye(): Vec3 {
    const ce = Math.cos(this.elevation);
    return [
      this.target[0] + this.distance * ce * Math.cos(this.azimuth),
      this.target[1] + this.distance * Math.sin(this.elevation),
      this.target[2] + this.distance * ce * Math.sin(this.azimuth),
    ];
  }

  viewProj(): Mat4 {
    const proj = perspective(this.fov, this.aspect, this.near, this.far);
    const view = lookAt(this.eye(), this.target, [0, 1, 0]);
    return multiply(proj, view);
  }

  /** 屏幕 NDC 射线, 供拾取/发射流线种子 */
  screenRay(ndcX: number, ndcY: number): { origin: Vec3; dir: Vec3 } {
    const vp = this.viewProj();
    const inv = invert(vp);
    const near = transformPoint(inv, [ndcX, ndcY, -1]);
    const far = transformPoint(inv, [ndcX, ndcY, 1]);
    const dir = sub(far, near);
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    return { origin: near, dir: [dir[0] / l, dir[1] / l, dir[2] / l] };
  }

  reset() {
    this.azimuth = -0.7;
    this.elevation = 0.32;
    this.distance = 5.2;
    this.target = [0.9, 0.9, 0];
  }

  identity(): Mat4 {
    return identity();
  }
}
