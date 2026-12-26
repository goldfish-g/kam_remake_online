// The "gl" imports of the game module over WebGL2 (Docs/WebPort/DESIGN.md 3.3 and 5; work package
// P5.2): the back end of the GL compatibility layer, the browser counterpart of the OpenGL 3.3 core
// calls in src/web/gl/KM_GLES.pas. WebGL objects are JavaScript objects, so the module sees small
// integer handles from the tables below; 0 stands for none. Uniform locations are handles too, with
// -1 for none. Text and data cross as a pointer and a length into the module's memory.

class Table<T> {
  private items: (T | null)[] = [null];
  private free: number[] = [];
  add(item: T | null): number {
    if (item === null) return 0;
    const handle = this.free.pop() ?? this.items.length;
    this.items[handle] = item;
    return handle;
  }
  get(handle: number): T | null {
    return handle > 0 ? this.items[handle] ?? null : null;
  }
  remove(handle: number): T | null {
    const item = this.get(handle);
    if (item !== null) {
      this.items[handle] = null;
      this.free.push(handle);
    }
    return item;
  }
}

export class GLBackend {
  dense = 1; // pixels of the canvas to one of the game's
  gl: WebGL2RenderingContext;
  memory: WebAssembly.Memory | undefined;
  private shaders = new Table<WebGLShader>();
  private programs = new Table<WebGLProgram>();
  private locations = new Table<WebGLUniformLocation>();
  private buffers = new Table<WebGLBuffer>();
  private arrays = new Table<WebGLVertexArrayObject>();
  private textures = new Table<WebGLTexture>();
  private framebuffers = new Table<WebGLFramebuffer>();
  private renderbuffers = new Table<WebGLRenderbuffer>();
  private decoder = new TextDecoder('utf-8');
  private encoder = new TextEncoder();
  /** Draw calls made, for the counters (DESIGN.md 5.7) */
  calls = 0;
  /** Draw calls are counted but not made: a speed test of the game's own work, without a graphics card */
  dry = false;
  /** With `dry`: the whole picture in one colour, which is a number, so that a check can tell each. */
  mark(n: number): void {
    const gl = this.gl;
    const was = gl.getParameter(gl.COLOR_CLEAR_VALUE), scissor = gl.isEnabled(gl.SCISSOR_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor((n & 255) / 255, ((n >> 8) & 255) / 255, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.clearColor(was[0], was[1], was[2], was[3]);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
  }
  /** What the textures take, at four bytes a pixel */
  textureBytes = 0;
  private textureSizes = new Map<number, number>();
  private unit = 0;
  private bound = new Map<number, number>(); // texture unit -> handle

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  /** The graphics card, as far as the browser tells. */
  renderer(): string {
    const info = this.gl.getExtension('WEBGL_debug_renderer_info');
    return String(this.gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : this.gl.RENDERER));
  }

  private setTextureSize(handle: number, bytes: number): void {
    this.textureBytes += bytes - (this.textureSizes.get(handle) ?? 0);
    if (bytes > 0) this.textureSizes.set(handle, bytes);
    else this.textureSizes.delete(handle);
  }

  bind(memory: WebAssembly.Memory): void {
    this.memory = memory;
  }

  // Views are made on every use: the module's memory may have grown and replaced its buffer
  private bytes(ptr: number, len: number): Uint8Array {
    return new Uint8Array(this.memory!.buffer, ptr >>> 0, len);
  }

  private text(ptr: number, len: number): string {
    return this.decoder.decode(this.bytes(ptr, len));
  }

  // Writes text into the caller's buffer; returns the bytes written
  private putText(text: string, ptr: number, size: number): number {
    const data = this.encoder.encode(text);
    const n = Math.min(data.length, size);
    this.bytes(ptr, n).set(data.subarray(0, n));
    return n;
  }

  imports(): Record<string, (...a: any[]) => any> {
    const gl = this.gl;
    return {
      getError: () => gl.getError(),
      getInteger: (name: number, index: number) => {
        const v = gl.getParameter(name);
        if (typeof v === 'number') return v;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (v && typeof v.length === 'number') return v[index] ?? 0;
        return 0;
      },
      getString: (name: number, ptr: number, size: number) => this.putText(String(gl.getParameter(name) ?? ''), ptr, size),

      createShader: (type: number) => this.shaders.add(gl.createShader(type)),
      deleteShader: (h: number) => gl.deleteShader(this.shaders.remove(h)),
      shaderSource: (h: number, ptr: number, len: number) => gl.shaderSource(this.shaders.get(h)!, this.text(ptr, len)),
      compileShader: (h: number) => gl.compileShader(this.shaders.get(h)!),
      getShaderParameter: (h: number, name: number) => Number(gl.getShaderParameter(this.shaders.get(h)!, name)),
      getShaderInfoLog: (h: number, ptr: number, size: number) => this.putText(gl.getShaderInfoLog(this.shaders.get(h)!) ?? '', ptr, size),
      createProgram: () => this.programs.add(gl.createProgram()),
      attachShader: (p: number, s: number) => gl.attachShader(this.programs.get(p)!, this.shaders.get(s)!),
      linkProgram: (p: number) => gl.linkProgram(this.programs.get(p)!),
      getProgramParameter: (p: number, name: number) => Number(gl.getProgramParameter(this.programs.get(p)!, name)),
      getProgramInfoLog: (p: number, ptr: number, size: number) => this.putText(gl.getProgramInfoLog(this.programs.get(p)!) ?? '', ptr, size),
      useProgram: (p: number) => gl.useProgram(this.programs.get(p)),
      getUniformLocation: (p: number, ptr: number, len: number) => {
        const loc = gl.getUniformLocation(this.programs.get(p)!, this.text(ptr, len));
        return loc === null ? -1 : this.locations.add(loc);
      },
      uniform1i: (loc: number, v: number) => gl.uniform1i(this.locations.get(loc), v),
      uniform1iv: (loc: number, count: number, ptr: number) =>
        gl.uniform1iv(this.locations.get(loc), new Int32Array(this.memory!.buffer, ptr >>> 0, count)),
      uniform1f: (loc: number, v: number) => gl.uniform1f(this.locations.get(loc), v),
      uniform4f: (loc: number, x: number, y: number, z: number, w: number) => gl.uniform4f(this.locations.get(loc), x, y, z, w),
      uniformMatrix4fv: (loc: number, ptr: number) =>
        gl.uniformMatrix4fv(this.locations.get(loc), false, new Float32Array(this.memory!.buffer, ptr >>> 0, 16)),

      createBuffer: () => this.buffers.add(gl.createBuffer()),
      deleteBuffer: (h: number) => gl.deleteBuffer(this.buffers.remove(h)),
      bindBuffer: (target: number, h: number) => gl.bindBuffer(target, this.buffers.get(h)),
      bufferData: (target: number, size: number, ptr: number, usage: number) => {
        if (ptr === 0) gl.bufferData(target, size, usage);
        else gl.bufferData(target, this.bytes(ptr, size), usage);
      },
      createVertexArray: () => this.arrays.add(gl.createVertexArray()),
      bindVertexArray: (h: number) => gl.bindVertexArray(this.arrays.get(h)),
      enableVertexAttribArray: (i: number) => gl.enableVertexAttribArray(i),
      disableVertexAttribArray: (i: number) => gl.disableVertexAttribArray(i),
      vertexAttribPointer: (i: number, size: number, type: number, normalized: number, stride: number, offset: number) =>
        gl.vertexAttribPointer(i, size, type, normalized !== 0, stride, offset),

      createTexture: () => this.textures.add(gl.createTexture()),
      deleteTexture: (h: number) => {
        this.setTextureSize(h, 0);
        gl.deleteTexture(this.textures.remove(h));
      },
      activeTexture: (unit: number) => {
        this.unit = unit;
        gl.activeTexture(unit);
      },
      bindTexture: (target: number, h: number) => {
        this.bound.set(this.unit, h);
        gl.bindTexture(target, this.textures.get(h));
      },
      texImage2D: (target: number, level: number, internalFormat: number, width: number, height: number,
        format: number, type: number, ptr: number, len: number) => {
        this.setTextureSize(this.bound.get(this.unit) ?? 0, width * height * 4);
        gl.texImage2D(target, level, internalFormat, width, height, 0, format, type, ptr === 0 ? null : this.bytes(ptr, len));
      },
      texParameteri: (target: number, name: number, value: number) => gl.texParameteri(target, name, value),
      pixelStorei: (name: number, value: number) => gl.pixelStorei(name, value),

      drawArrays: (mode: number, first: number, count: number) => { this.calls++; if (!this.dry) gl.drawArrays(mode, first, count); },
      drawElements: (mode: number, count: number, type: number, offset: number) => { this.calls++; if (!this.dry) gl.drawElements(mode, count, type, offset); },

      enable: (cap: number) => gl.enable(cap),
      disable: (cap: number) => gl.disable(cap),
      blendFunc: (src: number, dst: number) => gl.blendFunc(src, dst),
      depthFunc: (func: number) => gl.depthFunc(func),
      stencilFunc: (func: number, ref: number, mask: number) => gl.stencilFunc(func, ref, mask),
      stencilOp: (fail: number, zfail: number, zpass: number) => gl.stencilOp(fail, zfail, zpass),
      colorMask: (r: number, g: number, b: number, a: number) => gl.colorMask(r !== 0, g !== 0, b !== 0, a !== 0),
      cullFace: (mode: number) => gl.cullFace(mode),
      scissor: (x: number, y: number, w: number, h: number) => gl.scissor(x * this.dense, y * this.dense, w * this.dense, h * this.dense),
      viewport: (x: number, y: number, w: number, h: number) => gl.viewport(x * this.dense, y * this.dense, w * this.dense, h * this.dense),
      clearColor: (r: number, g: number, b: number, a: number) => gl.clearColor(r, g, b, a),
      clearStencil: (s: number) => gl.clearStencil(s),
      clear: (mask: number) => gl.clear(mask),

      createFramebuffer: () => this.framebuffers.add(gl.createFramebuffer()),
      deleteFramebuffer: (h: number) => gl.deleteFramebuffer(this.framebuffers.remove(h)),
      bindFramebuffer: (target: number, h: number) => gl.bindFramebuffer(target, this.framebuffers.get(h)),
      createRenderbuffer: () => this.renderbuffers.add(gl.createRenderbuffer()),
      deleteRenderbuffer: (h: number) => gl.deleteRenderbuffer(this.renderbuffers.remove(h)),
      bindRenderbuffer: (target: number, h: number) => gl.bindRenderbuffer(target, this.renderbuffers.get(h)),
      renderbufferStorage: (target: number, format: number, w: number, h: number) => gl.renderbufferStorage(target, format, w, h),
      framebufferRenderbuffer: (target: number, attachment: number, rbTarget: number, h: number) =>
        gl.framebufferRenderbuffer(target, attachment, rbTarget, this.renderbuffers.get(h)),
      readBuffer: (mode: number) => gl.readBuffer(mode),
      readPixels: (x: number, y: number, w: number, h: number, format: number, type: number, ptr: number, len: number) =>
        gl.readPixels(x, y, w, h, format, type, this.bytes(ptr, len)),
      finish: () => gl.finish(),
      flush: () => gl.flush(),
    };
  }
}
