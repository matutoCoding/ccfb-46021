// 网格截面切片: 在用户选定的正交平面上对 3D 场纹理做三线性采样
// 模式: 压力系数 Cp 云图 / 涡量幅值图; 平面轴 X|Y|Z 可切换, 位置可滑动
import { createProgram, type Program } from './gl-core';
import { FIELD_GLSL, type FieldTexture } from './field-texture';

const VS = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uViewProj;
uniform int uAxis;        // 0=X 1=Y 2=Z
uniform float uSlicePos;
uniform vec3 uBoundsMin;
uniform vec3 uBoundsMax;
in vec2 aQuad;            // -1..1
out vec3 vWorld;
void main() {
  vec3 lo = uBoundsMin;
  vec3 hi = uBoundsMax;
  vec3 p;
  if (uAxis == 0) {
    p = vec3(uSlicePos, mix(lo.y, hi.y, aQuad.y * 0.5 + 0.5), mix(lo.z, hi.z, aQuad.x * 0.5 + 0.5));
  } else if (uAxis == 1) {
    p = vec3(mix(lo.x, hi.x, aQuad.x * 0.5 + 0.5), uSlicePos, mix(lo.z, hi.z, aQuad.y * 0.5 + 0.5));
  } else {
    p = vec3(mix(lo.x, hi.x, aQuad.x * 0.5 + 0.5), mix(lo.y, hi.y, aQuad.y * 0.5 + 0.5), uSlicePos);
  }
  vWorld = p;
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

const FS = /* glsl */ `#version 300 es
precision highp float;
${FIELD_GLSL}
in vec3 vWorld;
uniform int uMode; // 0=Cp, 1=vorticity
uniform float uVortScale;
out vec4 outColor;

vec3 cpRamp(float t) {
  // 红(正压/驻点) → 白(0) → 蓝(负压/吸力)
  t = clamp(t, -1.5, 1.0);
  if (t >= 0.0) return mix(vec3(0.95), vec3(0.9, 0.15, 0.1), t);
  return mix(vec3(0.95), vec3(0.1, 0.3, 0.95), clamp(-t / 1.5, 0.0, 1.0));
}

vec3 vortRamp(float t) {
  // 涡量: 透明底 → 紫 → 橙 → 白
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.05, 0.05, 0.12);
  vec3 c1 = vec3(0.55, 0.15, 0.75);
  vec3 c2 = vec3(1.0, 0.55, 0.1);
  vec3 c3 = vec3(1.0, 0.98, 0.9);
  if (t < 0.4) return mix(c0, c1, t / 0.4);
  if (t < 0.75) return mix(c1, c2, (t - 0.4) / 0.35);
  return mix(c2, c3, (t - 0.75) / 0.25);
}

void main() {
  vec4 f = sampleField(vWorld);
  if (uMode == 0) {
    float cp = sampleCp(vWorld);
    outColor = vec4(cpRamp(cp), 0.75);
  } else {
    float vort = f.a;
    float t = vort / max(uVortScale, 1.0);
    float a = smoothstep(0.02, 0.35, t) * 0.85;
    outColor = vec4(vortRamp(t), a);
  }
}
`;

export class SliceRenderer {
  private prog: Program;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  axis: 0 | 1 | 2 = 0;
  /** 归一化位置 0..1 */
  position = 0.55;
  mode: 'cp' | 'vorticity' = 'cp';
  /** 涡量归一化上限, 由场数据最大值标定 */
  private vortScale: number;

  constructor(private gl: WebGL2RenderingContext, private fieldTex: FieldTexture) {
    this.prog = createProgram(gl, VS, FS);
    this.vortScale = 60;
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = this.prog.attribs.get('aQuad')!;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** 从速度场数据计算涡量色标上限 (1/s) */
  calibrateVorticity(maxVort: number) {
    this.vortScale = Math.max(10, maxVort);
  }

  render(viewProj: Float32Array, windSpeed: number) {
    void windSpeed;
    const gl = this.gl;
    const b = this.fieldTex.bounds;
    const lo = b.min;
    const hi = b.max;
    const slicePos =
      this.axis === 0
        ? lo[0] + this.position * (hi[0] - lo[0])
        : this.axis === 1
          ? lo[1] + this.position * (hi[1] - lo[1])
          : lo[2] + this.position * (hi[2] - lo[2]);

    this.prog.use();
    this.fieldTex.bind(0, 1);
    gl.uniform1i(this.prog.u('uFieldTex'), 0);
    gl.uniform1i(this.prog.u('uCpTex'), 1);
    gl.uniform3f(this.prog.u('uGridMin'), lo[0], lo[1], lo[2]);
    gl.uniform3f(this.prog.u('uGridInvSize'), 1 / (hi[0] - lo[0]), 1 / (hi[1] - lo[1]), 1 / (hi[2] - lo[2]));
    gl.uniform3f(this.prog.u('uGridDims'), ...this.fieldTex.dims);
    gl.uniform3f(this.prog.u('uBoundsMin'), lo[0], lo[1], lo[2]);
    gl.uniform3f(this.prog.u('uBoundsMax'), hi[0], hi[1], hi[2]);
    gl.uniformMatrix4fv(this.prog.u('uViewProj'), false, viewProj);
    gl.uniform1i(this.prog.u('uAxis'), this.axis);
    gl.uniform1f(this.prog.u('uSlicePos'), slicePos);
    gl.uniform1i(this.prog.u('uMode'), this.mode === 'cp' ? 0 : 1);
    gl.uniform1f(this.prog.u('uVortScale'), this.vortScale);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  destroy() {
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteProgram(this.prog.handle);
  }
}
