// WebGL2 基础封装: shader 编译、program 链接、VAO/VBO 辅助
export class GLError extends Error {}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new GLError('无法创建 shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new GLError(`Shader 编译失败: ${log}\n${src}`);
  }
  return sh;
}

export interface Program {
  gl: WebGL2RenderingContext;
  handle: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation>;
  attribs: Map<string, number>;
  use(): void;
  u(name: string): WebGLUniformLocation | null;
}

export function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): Program {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const handle = gl.createProgram()!;
  gl.attachShader(handle, vs);
  gl.attachShader(handle, fs);
  // 粒子系统的约定 attribute location, 与 update program 对齐; 其他 program 无这些 attribute 时无副作用
  gl.bindAttribLocation(handle, 0, 'aPos');
  gl.bindAttribLocation(handle, 1, 'aAge');
  gl.bindAttribLocation(handle, 2, 'aLife');
  gl.bindAttribLocation(handle, 3, 'aSeed');
  gl.linkProgram(handle);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    throw new GLError(`Program 链接失败: ${gl.getProgramInfoLog(handle)}`);
  }
  const uniforms = new Map<string, WebGLUniformLocation>();
  const attribs = new Map<string, number>();
  const nu = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < nu; i++) {
    const info = gl.getActiveUniform(handle, i);
    if (info) uniforms.set(info.name, gl.getUniformLocation(handle, info.name)!);
  }
  const na = gl.getProgramParameter(handle, gl.ACTIVE_ATTRIBUTES) as number;
  for (let i = 0; i < na; i++) {
    const info = gl.getActiveAttrib(handle, i);
    if (info) attribs.set(info.name, gl.getAttribLocation(handle, info.name));
  }
  return {
    gl,
    handle,
    uniforms,
    attribs,
    use() {
      gl.useProgram(handle);
    },
    u(name: string) {
      return uniforms.get(name) ?? null;
    },
  };
}

export interface VBO {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number;
}

export function createVBO(
  gl: WebGL2RenderingContext,
  data: Float32Array,
  attribs: Array<{ location: number; size: number; stride: number; offset: number }>,
  usage = gl.STATIC_DRAW,
): VBO {
  const vao = gl.createVertexArray()!;
  const vbo = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  for (const a of attribs) {
    gl.enableVertexAttribArray(a.location);
    gl.vertexAttribPointer(a.location, a.size, gl.FLOAT, false, a.stride, a.offset);
  }
  gl.bindVertexArray(null);
  return { vao, vbo, count: data.length / (attribs[0]?.stride ? attribs[0].stride / 4 : 3) };
}

export function updateVBO(gl: WebGL2RenderingContext, vbo: WebGLBuffer, data: Float32Array, usage = gl.DYNAMIC_DRAW) {
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
}

export function createGL(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new GLError('当前浏览器/设备不支持 WebGL2');
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new GLError('缺少 EXT_color_buffer_float 扩展, 无法做浮点离屏计算');
  }
  gl.getExtension('OES_texture_float_linear');
  return gl;
}

/** 检查半浮点纹理的线性过滤支持 (GPU 三线性插值前提) */
export function halfFloatLinearSupported(gl: WebGL2RenderingContext): boolean {
  return !!gl.getExtension('OES_texture_half_float_linear');
}
