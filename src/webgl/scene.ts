// 风洞场景编排: 统一管理 GL 资源、渲染循环、显示开关与 FPS 统计
import type { GridField } from '../core/field/grid-field';
import type { Skeleton } from '../core/pose/skeleton';
import { createGL, createProgram, halfFloatLinearSupported, type Program } from './gl-core';
import { FieldTexture } from './field-texture';
import { ParticleSystem, type ParticleConfig } from './particle-system';
import { StreamlineRenderer, nozzleSeeds } from './streamline-renderer';
import { SliceRenderer } from './slice-renderer';
import { SkeletonRenderer } from './skeleton-renderer';
import { OrbitCamera } from './camera';

const GROUND_VS = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uViewProj;
in vec3 aPos;
void main() { gl_Position = uViewProj * vec4(aPos, 1.0); }
`;
const GROUND_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uColor;
out vec4 outColor;
void main() { outColor = vec4(uColor, 1.0); }
`;

export interface SceneOptions {
  particleCount: number;
  showParticles: boolean;
  showStreamlines: boolean;
  showSlice: boolean;
  showBody: boolean;
}

export class WindTunnelScene {
  readonly gl: WebGL2RenderingContext;
  readonly camera = new OrbitCamera();
  private fieldTex: FieldTexture | null = null;
  private particles: ParticleSystem | null = null;
  private streamlines = new Map<string, StreamlineRenderer>();
  private slices = new Map<string, SliceRenderer>();
  private body: SkeletonRenderer | null = null;
  private groundProg: Program;
  private groundVao: WebGLVertexArrayObject;
  private groundCount = 0;
  private raf = 0;
  private lastT = 0;
  private simTime = 0;
  private frameTimes: number[] = [];
  fps = 60;
  halfFloatLinear: boolean;
  options: SceneOptions = {
    particleCount: 100_000,
    showParticles: true,
    showStreamlines: true,
    showSlice: false,
    showBody: true,
  };
  windSpeed = 10;
  onFps?: (fps: number, count: number) => void;

  constructor(public canvas: HTMLCanvasElement) {
    const gl = createGL(canvas);
    this.gl = gl;
    this.halfFloatLinear = halfFloatLinearSupported(gl);
    this.body = new SkeletonRenderer(gl);
    this.camera.attach(canvas);
    this.groundProg = createProgram(gl, GROUND_VS, GROUND_FS);
    this.groundVao = this.buildGround(gl);
    gl.clearColor(0.055, 0.07, 0.095, 1);
    gl.enable(gl.DEPTH_TEST);
  }

  private buildGround(gl: WebGL2RenderingContext): WebGLVertexArrayObject {
    const lines: number[] = [];
    const x0 = -1.6;
    const x1 = 3.6;
    const z0 = -1.1;
    const z1 = 1.1;
    const step = 0.25;
    for (let x = x0; x <= x1 + 1e-6; x += step) {
      lines.push(x, 0.001, z0, x, 0.001, z1);
    }
    for (let z = z0; z <= z1 + 1e-6; z += step) {
      lines.push(x0, 0.001, z, x1, 0.001, z);
    }
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
    const loc = this.groundProg.attribs.get('aPos')!;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.groundCount = lines.length / 3;
    return vao;
  }

  /** 装载新场: 重建纹理/粒子/切片; 保留相机 */
  setField(field: GridField, particleCount?: number) {
    const gl = this.gl;
    this.fieldTex?.destroy();
    this.particles?.destroy();
    this.slices.forEach((s) => s.destroy());
    this.slices.clear();
    this.fieldTex = new FieldTexture(gl, field.data);
    const count = particleCount ?? this.options.particleCount;
    this.options.particleCount = count;
    const b = field.bounds;
    const cfg: ParticleConfig = {
      count,
      // 发射器覆盖入口段整个纵深 (0.8m 体积), 回收粒子在此体积内均匀重生,
      // 既消除窄平面"竖帘", 又保证骑手前方始终有连续烟线
      emitterMin: [b.min[0] + 0.05, 0.15, b.min[2] + 0.08],
      emitterMax: [b.min[0] + 0.85, b.max[1] - 0.15, b.max[2] - 0.08],
      // 寿命 = 穿越风洞时间的 1.0~1.8 倍, 出界即回收, 不在体内堆积
      lifeMin: ((b.max[0] - b.min[0]) / Math.max(this.windSpeed, 1)) * 1.0,
      lifeMax: ((b.max[0] - b.min[0]) / Math.max(this.windSpeed, 1)) * 1.8,
    };
    this.particles = new ParticleSystem(gl, this.fieldTex, cfg);
    this.particles.setWindSpeed(this.windSpeed);
    const slice = new SliceRenderer(gl, this.fieldTex);
    // 用涡量场 95 分位标定色标, 避免极值压扁色阶
    const vort = field.data.vorticity;
    const sorted = Float32Array.from(vort).sort();
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 60;
    slice.calibrateVorticity(Math.max(10, p95));
    this.slices.set('main', slice);
    this.rebuildStreamlines(field);
  }

  rebuildStreamlines(field: GridField) {
    const b = field.bounds;
    const key = 'main';
    let r = this.streamlines.get(key);
    if (!r) {
      r = new StreamlineRenderer(this.gl);
      this.streamlines.set(key, r);
    }
    const seeds = nozzleSeeds(b.min[0] + 0.08, [0.2, b.max[1] - 0.2], [b.min[2] + 0.1, b.max[2] - 0.1], 5, 5);
    r.rebuild(field, { seeds, step: 0.035, maxSteps: 220, windSpeed: this.windSpeed });
  }

  setSkeleton(key: string, sk: Skeleton) {
    this.body?.rebuild(key, sk);
  }

  removeSkeleton(key: string) {
    // SkeletonRenderer 内部按 key 缓存, 这里标记不渲染即可; 重建时会覆盖
    void key;
  }

  getSlice(): SliceRenderer | undefined {
    return this.slices.get('main');
  }

  setWindSpeed(v: number) {
    this.windSpeed = v;
    this.particles?.setWindSpeed(v);
  }

  resetParticles() {
    this.particles?.reset();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.camera.setAspect(w, h);
      this.gl.viewport(0, 0, w, h);
    }
  }

  start() {
    if (this.raf) return;
    this.lastT = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.05, (t - this.lastT) / 1000);
      this.lastT = t;
      this.frameTimes.push(dt * 1000);
      if (this.frameTimes.length > 60) this.frameTimes.shift();
      if (this.frameTimes.length >= 10) {
        const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
        this.fps = Math.round(1000 / avg);
      }
      this.simTime += dt;
      this.resize();
      this.render(dt);
      this.onFps?.(this.fps, this.options.particleCount);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private render(dt: number) {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = this.camera.viewProj();

    // 地面网格
    this.groundProg.use();
    gl.uniformMatrix4fv(this.groundProg.u('uViewProj'), false, vp);
    gl.uniform3f(this.groundProg.u('uColor'), 0.18, 0.22, 0.28);
    gl.bindVertexArray(this.groundVao);
    gl.drawArrays(gl.LINES, 0, this.groundCount);
    gl.bindVertexArray(null);

    if (this.options.showSlice) this.slices.get('main')?.render(vp, this.windSpeed);
    if (this.options.showStreamlines) this.streamlines.get('main')?.render(vp);
    if (this.options.showBody && this.body) {
      this.body.render('A', vp, [0.82, 0.85, 0.9]);
      this.body.renderWire(vp, [0.55, 0.6, 0.68]);
      if (this.bodyHasB) {
        this.body.render('B', vp, [1.0, 0.45, 0.25], 0.45);
      }
    }
    if (this.options.showParticles && this.particles) {
      this.particles.update(dt, this.simTime);
      this.particles.render(vp);
    }
  }

  bodyHasB = false;

  destroy() {
    this.stop();
    this.camera.detach(this.canvas);
    this.particles?.destroy();
    this.streamlines.forEach((r) => r.destroy());
    this.slices.forEach((s) => s.destroy());
    this.body?.destroy();
    this.fieldTex?.destroy();
    this.gl.deleteProgram(this.groundProg.handle);
    this.gl.deleteVertexArray(this.groundVao);
  }
}
