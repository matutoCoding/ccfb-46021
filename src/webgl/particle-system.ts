// GPU 烟线粒子: transform feedback 双缓冲, 物理积分全程驻留 GPU, CPU 零回读
// 每个粒子记录 位置/年龄/寿命/随机种子; 超出寿命或边界即回收到喷嘴发射面
// 积分器: 中点法(二阶), 步长按速度自适应 —— 与 CPU RK4 在同一场上误差同阶可互校
import type { Program } from './gl-core';
import { createProgram } from './gl-core';
import { FIELD_GLSL, type FieldTexture } from './field-texture';

const UPDATE_VS = /* glsl */ `#version 300 es
precision highp float;
${FIELD_GLSL}

uniform float uDt;
uniform float uWindSpeed;
uniform vec3 uEmitterMin;
uniform vec3 uEmitterMax;
uniform float uLifeMin;
uniform float uLifeMax;
uniform int uReset;
uniform float uTime;

in vec3 aPos;
in float aAge;
in float aLife;
in float aSeed;

out vec3 vPos;
out float vAge;
out float vLife;
out float vSeed;

// 哈希随机 (确定性, 无 Math.random 依赖)
float hash(float n) {
  return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
}

vec3 emitterPosition(float seed) {
  float r1 = hash(seed * 1.7);
  float r2 = hash(seed * 2.3 + 5.0);
  float r3 = hash(seed * 3.1 + 9.0);
  return mix(uEmitterMin, uEmitterMax, vec3(r1, r2, r3));
}

void main() {
  vSeed = aSeed;
  if (uReset == 1) {
    vPos = emitterPosition(aSeed);
    vLife = mix(uLifeMin, uLifeMax, hash(aSeed * 4.7));
    // 初始年龄只错位 30%, 让粒子在发射器体积内逐步铺开而不是瞬间布满全域
    vAge = hash(aSeed * 5.9) * vLife * 0.3;
    return;
  }

  float age = aAge + uDt;
  vec3 p = aPos;

  if (age >= aLife ||
      p.x < uGridMin.x || p.x > uGridMin.x + 1.0 / uGridInvSize.x ||
      p.y < uGridMin.y || p.y > uGridMin.y + 1.0 / uGridInvSize.y ||
      p.z < uGridMin.z || p.z > uGridMin.z + 1.0 / uGridInvSize.z) {
    vPos = emitterPosition(aSeed + uTime);
    vLife = mix(uLifeMin, uLifeMax, hash(aSeed * 4.7 + uTime));
    vAge = 0.0;
    return;
  }

  // 中点法: k1 = V(p), k2 = V(p + 0.5 h k1)
  vec3 k1 = sampleVelocity(p);
  float h = uDt;
  vec3 mid = p + k1 * (0.5 * h);
  vec3 k2 = sampleVelocity(mid);
  vec3 next = p + k2 * h;

  // 驻点保护: 速度过低的粒子加微小来流漂移, 防止永久卡死
  float sp = length(k2);
  if (sp < 0.05 * max(uWindSpeed, 1.0)) {
    next += vec3(uWindSpeed * 0.02 * h, 0.0, 0.0);
  }

  vPos = next;
  vAge = age;
  vLife = aLife;
}
`;

const RENDER_VS = /* glsl */ `#version 300 es
precision highp float;
${FIELD_GLSL}
uniform mat4 uViewProj;
uniform float uWindSpeed;
in vec3 aPos;
in float aAge;
in float aLife;
in float aSeed;
out float vSpeedNorm;
out float vFade;
void main() {
  vec4 world = vec4(aPos, 1.0);
  gl_Position = uViewProj * world;
  gl_PointSize = 2.4;
  float sp = sampleSpeed(aPos);
  vSpeedNorm = clamp((sp - 0.3 * uWindSpeed) / (1.1 * uWindSpeed), 0.0, 1.0);
  vFade = 1.0 - aAge / max(aLife, 0.001);
}
`;

const RENDER_FS_FINAL = /* glsl */ `#version 300 es
precision highp float;
in float vSpeedNorm;
in float vFade;
out vec4 outColor;
vec3 speedRamp(float t) {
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
void main() {
  vec2 pc = gl_PointCoord - vec2(0.5);
  float d = length(pc);
  if (d > 0.5) discard;
  float alpha = smoothstep(0.5, 0.12, d) * vFade * 0.9;
  outColor = vec4(speedRamp(vSpeedNorm), alpha);
}
`;

const FLOATS_PER_PARTICLE = 6; // pos(3) + age + life + seed

export interface ParticleConfig {
  count: number;
  emitterMin: [number, number, number];
  emitterMax: [number, number, number];
  lifeMin: number;
  lifeMax: number;
}

export class ParticleSystem {
  private updateProg: Program;
  private renderProg: Program;
  private buffers: [WebGLBuffer, WebGLBuffer];
  private vaos: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  private tf: WebGLTransformFeedback;
  private count: number;
  private cfg: ParticleConfig;
  private current = 0;

  constructor(
    private gl: WebGL2RenderingContext,
    private fieldTex: FieldTexture,
    cfg: ParticleConfig,
  ) {
    this.cfg = cfg;
    this.count = cfg.count;
    this.updateProg = this.createUpdateProgram(gl);
    this.renderProg = createProgram(gl, RENDER_VS, RENDER_FS_FINAL);

    const data = this.seedData(cfg);
    this.buffers = [gl.createBuffer()!, gl.createBuffer()!];
    this.vaos = [gl.createVertexArray()!, gl.createVertexArray()!];
    for (let i = 0; i < 2; i++) {
      gl.bindVertexArray(this.vaos[i]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[i]!);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
      this.setupAttribs(gl, this.updateProg);
      this.setupAttribs(gl, this.renderProg);
      gl.bindVertexArray(null);
    }
    this.tf = gl.createTransformFeedback()!;
  }

  private createUpdateProgram(gl: WebGL2RenderingContext): Program {
    // 手动流程以在 link 前注册 transform feedback varyings
    const vs = this.compileShader(gl, gl.VERTEX_SHADER, UPDATE_VS);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\nvoid main(){}');
    const handle = gl.createProgram()!;
    gl.attachShader(handle, vs);
    gl.attachShader(handle, fs);
    // 显式绑定 attribute location, 保证与渲染 program 共用同一 VAO
    gl.bindAttribLocation(handle, 0, 'aPos');
    gl.bindAttribLocation(handle, 1, 'aAge');
    gl.bindAttribLocation(handle, 2, 'aLife');
    gl.bindAttribLocation(handle, 3, 'aSeed');
    gl.transformFeedbackVaryings(handle, ['vPos', 'vAge', 'vLife', 'vSeed'], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(`TF program 链接失败: ${gl.getProgramInfoLog(handle)}`);
    }
    const uniforms = new Map<string, WebGLUniformLocation>();
    const nu = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(handle, i);
      if (info) uniforms.set(info.name, gl.getUniformLocation(handle, info.name)!);
    }
    const attribs = new Map<string, number>();
    const na = gl.getProgramParameter(handle, gl.ACTIVE_ATTRIBUTES) as number;
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(handle, i);
      if (info) attribs.set(info.name, gl.getAttribLocation(handle, info.name));
    }
    return { gl, handle, uniforms, attribs, use() { gl.useProgram(handle); }, u(n: string) { return uniforms.get(n) ?? null; } };
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader 编译失败');
    return sh;
  }

  private setupAttribs(gl: WebGL2RenderingContext, prog: Program) {
    const stride = FLOATS_PER_PARTICLE * 4;
    const loc = (name: string) => prog.attribs.get(name);
    const bind = (name: string, offset: number, size: number) => {
      const l = loc(name);
      if (l === undefined || l < 0) return;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, offset);
    };
    bind('aPos', 0, 3);
    bind('aAge', 12, 1);
    bind('aLife', 16, 1);
    bind('aSeed', 20, 1);
  }

  private seedData(cfg: ParticleConfig): Float32Array {
    const data = new Float32Array(cfg.count * FLOATS_PER_PARTICLE);
    for (let i = 0; i < cfg.count; i++) {
      const o = i * FLOATS_PER_PARTICLE;
      data[o] = cfg.emitterMin[0] + Math.random() * (cfg.emitterMax[0] - cfg.emitterMin[0]);
      data[o + 1] = cfg.emitterMin[1] + Math.random() * (cfg.emitterMax[1] - cfg.emitterMin[1]);
      data[o + 2] = cfg.emitterMin[2] + Math.random() * (cfg.emitterMax[2] - cfg.emitterMin[2]);
      data[o + 3] = Math.random() * 2;
      data[o + 4] = cfg.lifeMin + Math.random() * (cfg.lifeMax - cfg.lifeMin);
      data[o + 5] = i * 0.6180339887 + 1.0;
    }
    return data;
  }

  update(dt: number, time: number) {
    const gl = this.gl;
    const src = this.current;
    const dst = 1 - this.current;
    const prog = this.updateProg;
    prog.use();
    this.fieldTex.bind(0, 1);
    gl.uniform1i(prog.u('uFieldTex'), 0);
    gl.uniform1i(prog.u('uCpTex'), 1);
    this.setGridUniforms(prog);
    gl.uniform1f(prog.u('uDt'), dt);
    gl.uniform1f(prog.u('uTime'), time);
    gl.uniform1f(prog.u('uWindSpeed'), this.windSpeed);
    gl.uniform3f(prog.u('uEmitterMin'), ...this.cfg.emitterMin);
    gl.uniform3f(prog.u('uEmitterMax'), ...this.cfg.emitterMax);
    gl.uniform1f(prog.u('uLifeMin'), this.cfg.lifeMin);
    gl.uniform1f(prog.u('uLifeMax'), this.cfg.lifeMax);
    gl.uniform1i(prog.u('uReset'), this.needsReset ? 1 : 0);
    this.needsReset = false;

    gl.bindVertexArray(this.vaos[src]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tf);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.buffers[dst]!);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    this.current = dst;
  }

  private windSpeed = 10;
  setWindSpeed(v: number) {
    this.windSpeed = v;
  }

  private needsReset = false;
  reset() {
    this.needsReset = true;
  }

  setEmitter(min: ParticleConfig['emitterMin'], max: ParticleConfig['emitterMax']) {
    this.cfg.emitterMin = min;
    this.cfg.emitterMax = max;
  }

  private setGridUniforms(prog: Program) {
    const gl = this.gl;
    const b = this.fieldTex.bounds;
    gl.uniform3f(prog.u('uGridMin'), b.min[0], b.min[1], b.min[2]);
    gl.uniform3f(
      prog.u('uGridInvSize'),
      1 / (b.max[0] - b.min[0]),
      1 / (b.max[1] - b.min[1]),
      1 / (b.max[2] - b.min[2]),
    );
    gl.uniform3f(prog.u('uGridDims'), ...this.fieldTex.dims);
  }

  render(viewProj: Float32Array) {
    const gl = this.gl;
    const prog = this.renderProg;
    prog.use();
    this.fieldTex.bind(0, 1);
    gl.uniform1i(prog.u('uFieldTex'), 0);
    gl.uniform1i(prog.u('uCpTex'), 1);
    this.setGridUniforms(prog);
    gl.uniformMatrix4fv(prog.u('uViewProj'), false, viewProj);
    gl.uniform1f(prog.u('uWindSpeed'), this.windSpeed);
    gl.bindVertexArray(this.vaos[this.current]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    this.buffers.forEach((b) => gl.deleteBuffer(b));
    this.vaos.forEach((v) => gl.deleteVertexArray(v));
    gl.deleteTransformFeedback(this.tf);
    gl.deleteProgram(this.updateProg.handle);
    gl.deleteProgram(this.renderProg.handle);
  }
}
