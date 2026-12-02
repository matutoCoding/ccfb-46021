// 流线渲染: CPU 侧 RK4 积分(与 StreamlineIntegrator 同一数学定义), 结果上传 GPU 画 GL_LINES
// 用途: 少量高保真流线(几十条), 与十万级 GPU 烟线互补; 颜色同样按速度色带映射
import type { GridField } from '../core/field/grid-field';
import { StreamlineIntegrator } from '../core/field/grid-field';
import type { Vec3 } from '../core/math/vec3';
import { createProgram, type Program } from './gl-core';

const VS = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uViewProj;
in vec3 aPos;
in float aSpeedNorm;
out float vT;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vT = aSpeedNorm;
}
`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in float vT;
out vec4 outColor;
vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.10, 0.25, 0.85);
  vec3 c1 = vec3(0.05, 0.75, 0.90);
  vec3 c2 = vec3(0.20, 0.85, 0.35);
  vec3 c3 = vec3(0.98, 0.82, 0.15);
  vec3 c4 = vec3(0.95, 0.18, 0.12);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
  return mix(c3, c4, (t - 0.75) / 0.25);
}
void main() { outColor = vec4(ramp(vT), 0.95); }
`;

export interface StreamlineOptions {
  seeds: Vec3[];
  step: number;
  maxSteps: number;
  windSpeed: number;
}

export class StreamlineRenderer {
  private prog: Program;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private vertexCount = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, VS, FS);
  }

  /** 在 CPU 上用 RK4 重新积分(场变化时调用) */
  rebuild(field: GridField, opts: StreamlineOptions) {
    const gl = this.gl;
    const integ = new StreamlineIntegrator(field);
    const verts: number[] = [];
    for (const seed of opts.seeds) {
      const line = integ.trace(seed, opts.step, opts.maxSteps);
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i]!;
        const b = line[i + 1]!;
        const ta = this.norm(field.speed(a), opts.windSpeed);
        const tb = this.norm(field.speed(b), opts.windSpeed);
        verts.push(a[0], a[1], a[2], ta, b[0], b[1], b[2], tb);
      }
    }
    const data = new Float32Array(verts);
    if (!this.vao) {
      this.vao = gl.createVertexArray();
      this.vbo = gl.createBuffer();
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const stride = 4 * 4;
    const locPos = this.prog.attribs.get('aPos')!;
    const locT = this.prog.attribs.get('aSpeedNorm')!;
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locT);
    gl.vertexAttribPointer(locT, 1, gl.FLOAT, false, stride, 12);
    gl.bindVertexArray(null);
    this.vertexCount = data.length / 4;
  }

  private norm(sp: number, wind: number) {
    return Math.max(0, Math.min(1, (sp - 0.3 * wind) / (1.1 * wind)));
  }

  render(viewProj: Float32Array) {
    if (!this.vao || this.vertexCount < 2) return;
    const gl = this.gl;
    this.prog.use();
    gl.uniformMatrix4fv(this.prog.u('uViewProj'), false, viewProj);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.LINES, 0, this.vertexCount);
    gl.bindVertexArray(null);
  }

  destroy() {
    if (this.vao) this.gl.deleteVertexArray(this.vao);
    if (this.vbo) this.gl.deleteBuffer(this.vbo);
    this.gl.deleteProgram(this.prog.handle);
  }
}

/** 生成喷嘴截面规则种子阵列 */
export function nozzleSeeds(
  x: number,
  yRange: [number, number],
  zRange: [number, number],
  ny: number,
  nz: number,
): Vec3[] {
  const seeds: Vec3[] = [];
  for (let j = 0; j < ny; j++) {
    for (let k = 0; k < nz; k++) {
      seeds.push([
        x,
        yRange[0] + ((j + 0.5) / ny) * (yRange[1] - yRange[0]),
        zRange[0] + ((k + 0.5) / nz) * (zRange[1] - zRange[0]),
      ]);
    }
  }
  return seeds;
}
