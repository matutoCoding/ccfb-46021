// 速度场 → WebGL2 3D 纹理。两张半浮点纹理:
//   fieldTex: rgb = 速度(u,v,w), a = 涡量
//   cpTex:    r = 压力系数 Cp
// 着色器中的三线性采样与 GridField.sample 数学定义一致, CPU/GPU 结果可互校
import type { VelocityFieldData } from '../core/types';
import type { Vec3 } from '../core/math/vec3';

export class FieldTexture {
  readonly fieldTex: WebGLTexture;
  readonly cpTex: WebGLTexture;
  readonly dims: [number, number, number];
  readonly bounds: VelocityFieldData['bounds'];

  constructor(
    private gl: WebGL2RenderingContext,
    data: VelocityFieldData,
  ) {
    this.dims = data.dims;
    this.bounds = data.bounds;
    const [nx, ny, nz] = data.dims;
    const n = nx * ny * nz;

    const rgba = new Uint16Array(n * 4); // 半浮点由 texImage2D 内部转换
    const cp = new Uint16Array(n);
    const f32 = new Float32Array(rgba.buffer);
    const cpF32 = new Float32Array(cp.buffer);
    for (let i = 0; i < n; i++) {
      f32[i * 4] = data.u[i]!;
      f32[i * 4 + 1] = data.v[i]!;
      f32[i * 4 + 2] = data.w[i]!;
      f32[i * 4 + 3] = data.vorticity[i]!;
      cpF32[i] = data.cp[i]!;
    }

    this.fieldTex = this.upload3D(rgba, nx, ny, nz, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
    this.cpTex = this.upload3D(cp, nx, ny, nz, gl.R16F, gl.RED, gl.HALF_FLOAT);
  }

  private upload3D(
    pixels: ArrayBufferView,
    nx: number,
    ny: number,
    nz: number,
    internal: number,
    format: number,
    type: number,
  ): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, internal, nx, ny, nz, 0, format, type, pixels);
    return tex;
  }

  bind(slot: number, cpSlot: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_3D, this.fieldTex);
    gl.activeTexture(gl.TEXTURE0 + cpSlot);
    gl.bindTexture(gl.TEXTURE_3D, this.cpTex);
  }

  destroy() {
    this.gl.deleteTexture(this.fieldTex);
    this.gl.deleteTexture(this.cpTex);
  }
}

/** GLSL 公共片段: 世界坐标 → 纹理坐标 + 三线性采样, 与 CPU GridField 对齐 */
export const FIELD_GLSL = /* glsl */ `
uniform highp sampler3D uFieldTex;
uniform highp sampler3D uCpTex;
uniform vec3 uGridMin;
uniform vec3 uGridInvSize;   // 1/(max-min)
uniform vec3 uGridDims;      // nx,ny,nz

vec3 worldToGrid(vec3 p) {
  return clamp((p - uGridMin) * uGridInvSize, vec3(0.0), vec3(1.0));
}

vec4 sampleField(vec3 p) {
  return texture(uFieldTex, worldToGrid(p));
}

float sampleCp(vec3 p) {
  return texture(uCpTex, worldToGrid(p)).r;
}

vec3 sampleVelocity(vec3 p) {
  return texture(uFieldTex, worldToGrid(p)).xyz;
}

float sampleSpeed(vec3 p) {
  return length(sampleVelocity(p));
}
`;

/** CPU 侧把世界坐标转网格归一化坐标 (调试/种子发射用) */
export function worldToUVW(p: Vec3, data: VelocityFieldData): Vec3 {
  const { min, max } = data.bounds;
  return [
    (p[0] - min[0]) / (max[0] - min[0]),
    (p[1] - min[1]) / (max[1] - min[1]),
    (p[2] - min[2]) / (max[2] - min[2]),
  ];
}
