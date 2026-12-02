// 骑手骨架与自行车的网格渲染: 胶囊=圆柱+端球, 椭球用低细分 UV 球近似
// 双姿势对比时实例化两份, B 用半透明描边色
import type { Skeleton } from '../core/pose/skeleton';
import type { Vec3 } from '../core/math/vec3';
import { createProgram, type Program } from './gl-core';

const VS = /* glsl */ `#version 300 es
precision highp float;
uniform mat4 uViewProj;
in vec3 aPos;
in vec3 aNormal;
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vWorld;
uniform vec3 uColor;
uniform float uAlpha;
uniform vec3 uLightDir;
out vec4 outColor;
void main() {
  float diff = max(dot(normalize(vNormal), normalize(uLightDir)), 0.0);
  float ambient = 0.35;
  vec3 col = uColor * (ambient + 0.75 * diff);
  // 地面高度雾, 把远的身体压暗一点突出流场
  outColor = vec4(col, uAlpha);
}
`;

interface MeshData {
  vao: WebGLVertexArrayObject;
  count: number;
}

export class SkeletonRenderer {
  private prog: Program;
  private meshes = new Map<string, MeshData>();
  private wireVao: WebGLVertexArrayObject | null = null;
  private wireBuf: WebGLBuffer | null = null;
  private wireCount = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, VS, FS);
  }

  private upload(positions: number[], normals: number[]): MeshData {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const pBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.DYNAMIC_DRAW);
    const locP = this.prog.attribs.get('aPos')!;
    gl.enableVertexAttribArray(locP);
    gl.vertexAttribPointer(locP, 3, gl.FLOAT, false, 0, 0);
    const nBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, nBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normals), gl.DYNAMIC_DRAW);
    const locN = this.prog.attribs.get('aNormal')!;
    gl.enableVertexAttribArray(locN);
    gl.vertexAttribPointer(locN, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, count: positions.length / 3 };
  }

  /** 由骨架生成/刷新网格, key 用于双姿势各自缓存 */
  rebuild(key: string, sk: Skeleton) {
    const positions: number[] = [];
    const normals: number[] = [];
    for (const cap of sk.capsules) {
      this.appendCapsule(positions, normals, cap.a, cap.b, cap.radius, 10);
    }
    for (const e of sk.ellipsoids) {
      this.appendSphere(positions, normals, e.center, e.radii, 12);
    }
    const old = this.meshes.get(key);
    if (old) {
      this.gl.deleteVertexArray(old.vao);
    }
    this.meshes.set(key, this.upload(positions, normals));
    this.rebuildWireframe(sk);
  }

  private rebuildWireframe(sk: Skeleton) {
    const gl = this.gl;
    const lines: number[] = [];
    const edge = (a: Vec3, b: Vec3) => lines.push(...a, ...b);
    // 自行车: 两轮圆环 + 车架管
    const bb = sk.bottomBracket;
    for (const hubX of [bb[0] - 0.42, bb[0] + 0.58]) {
      const hub: Vec3 = [hubX, 0.335, 0];
      const N = 24;
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * Math.PI * 2;
        const a1 = ((i + 1) / N) * Math.PI * 2;
        edge(
          [hub[0] + Math.cos(a0) * 0.335, hub[1] + Math.sin(a0) * 0.335, 0],
          [hub[0] + Math.cos(a1) * 0.335, hub[1] + Math.sin(a1) * 0.335, 0],
        );
      }
    }
    edge(bb, sk.saddle);
    edge(bb, [sk.handlebarCenter[0] - 0.05, sk.handlebarCenter[1] - 0.08, 0]);
    edge([bb[0] - 0.42, 0.67, 0], sk.saddle);
    edge([bb[0] + 0.58, 0.65, 0], sk.handlebarCenter);
    // 车把横管
    edge(
      [sk.handlebarCenter[0], sk.handlebarCenter[1], -0.22],
      [sk.handlebarCenter[0], sk.handlebarCenter[1], 0.22],
    );
    if (!this.wireVao) {
      this.wireVao = gl.createVertexArray();
      this.wireBuf = gl.createBuffer();
      gl.bindVertexArray(this.wireVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wireBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.DYNAMIC_DRAW);
      const loc = this.prog.attribs.get('aPos')!;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      const locN = this.prog.attribs.get('aNormal');
      if (locN !== undefined && locN >= 0) gl.disableVertexAttribArray(locN);
    } else {
      gl.bindVertexArray(this.wireVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wireBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.DYNAMIC_DRAW);
      const loc = this.prog.attribs.get('aPos')!;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
    }
    gl.bindVertexArray(null);
    this.wireCount = lines.length / 3;
  }

  private appendCapsule(pos: number[], nrm: number[], a: Vec3, b: Vec3, r: number, seg: number) {
    const axis: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(axis[0], axis[1], axis[2]) || 1e-6;
    const u: Vec3 = [axis[0] / l, axis[1] / l, axis[2] / l];
    const tmp: Vec3 = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const n1: Vec3 = [
      tmp[1] * u[2] - tmp[2] * u[1],
      tmp[2] * u[0] - tmp[0] * u[2],
      tmp[0] * u[1] - tmp[1] * u[0],
    ];
    const nl = Math.hypot(n1[0], n1[1], n1[2]);
    n1[0] /= nl; n1[1] /= nl; n1[2] /= nl;
    const n2: Vec3 = [
      u[1] * n1[2] - u[2] * n1[1],
      u[2] * n1[0] - u[0] * n1[2],
      u[0] * n1[1] - u[1] * n1[0],
    ];
    // 侧面: 每个角度一条四边形(两个三角形)
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2;
      const t1 = ((i + 1) / seg) * Math.PI * 2;
      const d0: Vec3 = [
        n1[0] * Math.cos(t0) + n2[0] * Math.sin(t0),
        n1[1] * Math.cos(t0) + n2[1] * Math.sin(t0),
        n1[2] * Math.cos(t0) + n2[2] * Math.sin(t0),
      ];
      const d1: Vec3 = [
        n1[0] * Math.cos(t1) + n2[0] * Math.sin(t1),
        n1[1] * Math.cos(t1) + n2[1] * Math.sin(t1),
        n1[2] * Math.cos(t1) + n2[2] * Math.sin(t1),
      ];
      const p0: Vec3 = [a[0] + d0[0] * r, a[1] + d0[1] * r, a[2] + d0[2] * r];
      const p1: Vec3 = [a[0] + d1[0] * r, a[1] + d1[1] * r, a[2] + d1[2] * r];
      const p2: Vec3 = [b[0] + d0[0] * r, b[1] + d0[1] * r, b[2] + d0[2] * r];
      const p3: Vec3 = [b[0] + d1[0] * r, b[1] + d1[1] * r, b[2] + d1[2] * r];
      this.tri(pos, nrm, p0, d0, p1, d1, p2, d0);
      this.tri(pos, nrm, p1, d1, p3, d1, p2, d0);
    }
    // 端球盖
    this.appendSphere(pos, nrm, a, [r, r, r], Math.max(6, seg / 2));
    this.appendSphere(pos, nrm, b, [r, r, r], Math.max(6, seg / 2));
  }

  private appendSphere(pos: number[], nrm: number[], center: Vec3, radii: Vec3, seg: number) {
    const rings = Math.max(4, Math.floor(seg / 2));
    const point = (phi: number, theta: number): { p: Vec3; n: Vec3 } => {
      const sp = Math.sin(phi);
      const n: Vec3 = [sp * Math.cos(theta), Math.cos(phi), sp * Math.sin(theta)];
      return {
        p: [center[0] + n[0] * radii[0], center[1] + n[1] * radii[1], center[2] + n[2] * radii[2]],
        n,
      };
    };
    for (let i = 0; i < rings; i++) {
      const p0 = (i / rings) * Math.PI;
      const p1 = ((i + 1) / rings) * Math.PI;
      for (let j = 0; j < seg; j++) {
        const t0 = (j / seg) * Math.PI * 2;
        const t1 = ((j + 1) / seg) * Math.PI * 2;
        const a = point(p0, t0);
        const b = point(p0, t1);
        const c = point(p1, t0);
        const d = point(p1, t1);
        this.tri(pos, nrm, a.p, a.n, c.p, c.n, b.p, b.n);
        this.tri(pos, nrm, b.p, b.n, c.p, c.n, d.p, d.n);
      }
    }
  }

  private tri(pos: number[], nrm: number[], p0: Vec3, n0: Vec3, p1: Vec3, n1: Vec3, p2: Vec3, n2: Vec3) {
    pos.push(...p0, ...p1, ...p2);
    nrm.push(...n0, ...n1, ...n2);
  }

  render(key: string, viewProj: Float32Array, color: Vec3, alpha = 1) {
    const mesh = this.meshes.get(key);
    if (!mesh) return;
    const gl = this.gl;
    this.prog.use();
    gl.uniformMatrix4fv(this.prog.u('uViewProj'), false, viewProj);
    gl.uniform3f(this.prog.u('uColor'), color[0], color[1], color[2]);
    gl.uniform1f(this.prog.u('uAlpha'), alpha);
    gl.uniform3f(this.prog.u('uLightDir'), 0.5, 0.8, 0.35);
    if (alpha < 1) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    }
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  renderWire(viewProj: Float32Array, color: Vec3) {
    if (!this.wireVao) return;
    const gl = this.gl;
    this.prog.use();
    gl.uniformMatrix4fv(this.prog.u('uViewProj'), false, viewProj);
    gl.uniform3f(this.prog.u('uColor'), color[0], color[1], color[2]);
    gl.uniform1f(this.prog.u('uAlpha'), 0.9);
    const locN = this.prog.attribs.get('aNormal');
    if (locN !== undefined && locN >= 0) gl.vertexAttrib3f(locN, 0, 1, 0);
    gl.bindVertexArray(this.wireVao);
    gl.drawArrays(gl.LINES, 0, this.wireCount);
    gl.bindVertexArray(null);
  }

  destroy() {
    this.meshes.forEach((m) => this.gl.deleteVertexArray(m.vao));
    if (this.wireVao) this.gl.deleteVertexArray(this.wireVao);
    this.gl.deleteProgram(this.prog.handle);
  }
}
