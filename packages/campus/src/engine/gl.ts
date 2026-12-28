// The way to the graphics card. Everything on the screen is a rectangle that shows a piece of a picture.
// The card gets a list of them, 32 bytes each, and draws the whole list with one order ("instancing").
// That is why thousands of things cost no more here than a few.
import type { Atlas, Sprite } from './atlas.ts';

/** What the card does with a rectangle besides showing it. */
export const plain = 0, flows = 1, atNight = 2, shines = 3, landscape = 4, frost = 5;
export const bytes = 32;
const words = bytes / 4;
/** Not coloured, fully solid. */
export const clear = 0xffffffff;
export const tint = (rgb: number, alpha = 1) => ((Math.round(alpha * 255) << 24) | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;

/** A list of rectangles that is filled anew, or once and for all. It grows when it has to. */
export class Batch {
  n = 0;
  f: Float32Array;
  private s: Uint16Array;
  private i: Uint32Array;
  constructor(room = 1024) {
    this.f = new Float32Array(room * words);
    this.s = new Uint16Array(this.f.buffer);
    this.i = new Uint32Array(this.f.buffer);
  }
  private need(n: number) {
    if (n * words <= this.f.length) return;
    const more = new Float32Array(Math.max(n, this.n * 2) * words);
    more.set(this.f);
    this.f = more;
    this.s = new Uint16Array(more.buffer);
    this.i = new Uint32Array(more.buffer);
  }
  /**
   * `x`, `y`: the top left corner in pixels of the art. `lit`: 0 follows the time of day, 1 is as bright at night.
   * A colour multiplies that of the drawing.
   */
  rect(s: Sprite, x: number, y: number, w: number, h: number, colour = clear, lit = 0, mode = plain, mirrored = false) {
    this.need(this.n + 1);
    const o = this.n++ * words, { f, i } = this, u = o * 2;
    f[o] = x; f[o + 1] = y; f[o + 2] = w; f[o + 3] = h;
    this.s[u + 8] = s.u; this.s[u + 9] = s.v; this.s[u + 10] = s.w; this.s[u + 11] = s.h;
    i[o + 6] = colour;
    i[o + 7] = mode | (Math.round(lit * 255) << 8) | (mirrored ? 1 << 16 : 0);
  }
  /** At its own size, standing on a point. */
  stand(s: Sprite, x: number, y: number, colour = clear, lit = 0, mode = plain, mirrored = false) {
    this.rect(s, x - (mirrored ? s.w - s.ax : s.ax), y - s.ay, s.w, s.h, colour, lit, mode, mirrored);
  }
  /** Rectangles `from` to `to` of a list that is ready. With `alpha`, they become so transparent. */
  copy(b: Batch, from: number, to: number, alpha = 1) {
    if (to <= from) return;
    this.need(this.n + to - from);
    this.f.set(b.f.subarray(from * words, to * words), this.n * words);
    if (alpha < 1) for (let k = this.n; k < this.n + to - from; k++) this.i[k * words + 6] = ((this.i[k * words + 6]! & 0xffffff) | (Math.round((this.i[k * words + 6]! >>> 24) * alpha) << 24)) >>> 0;
    this.n += to - from;
  }
  view(from = 0, to = this.n): Float32Array { return this.f.subarray(from * words, to * words); }
}

const vertex = `#version 300 es
layout(location=0) in vec4 box; layout(location=1) in vec4 piece; layout(location=2) in vec4 colour; layout(location=3) in uvec4 how;
uniform vec4 cam; uniform float night; uniform float beat;
out vec2 at; out vec4 tone; flat out float dark; flat out float glow;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4((box.xy + box.zw * c) * cam.xy + cam.zw, 0., 1.);
  float side = how.z == 1u ? 1. - c.x : c.x;
  vec2 size = piece.zw, from = piece.xy;
  // Moving water: four pictures side by side, one after the other.
  if (how.x == 1u) { size.x *= .25; from.x += size.x * mod(beat, 4.); }
  at = from + size * vec2(side, c.y);
  tone = colour;
  // A landscape tint can brighten as well as darken. Its neutral value is half scale.
  if (how.x == 4u) tone.rgb *= 2.;
  if (how.x == 5u) tone.rgb *= vec3(2., 2., 2.4);
  bool lamp = how.x == 2u || how.x == 3u;
  if (lamp) tone.a *= night;
  dark = lamp ? 0. : night * (1. - float(how.y) / 255.);
  glow = how.x == 3u ? 1. : 0.;
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 at; in vec4 tone; flat in float dark; flat in float glow;
uniform sampler2D art; uniform vec2 size; uniform float veil;
out vec4 result;
void main() {
  // Large pixels with clean edges at any zoom, not only at whole numbers: inside a pixel of the art its own
  // colour, and only on the line between two a mix as wide as one pixel of the screen.
  vec2 dx = dFdx(at), dy = dFdy(at), wide = min(abs(dx) + abs(dy), vec2(1.));
  vec2 p = at - .5, whole = floor(p), part = clamp((p - whole - .5) / max(wide, vec2(1e-4)) + .5, 0., 1.);
  vec4 c = textureGrad(art, (whole + .5 + part) / size, dx / size, dy / size);
  c = vec4(c.rgb * tone.rgb, c.a) * tone.a;
  // Night: darker, bluer and with less colour, as eyes see it.
  float grey = dot(c.rgb, vec3(.3, .55, .15));
  c.rgb = mix(c.rgb, mix(vec3(grey), c.rgb, .84) * vec3(.36, .43, .72), dark);
  result = vec4(c.rgb * veil, c.a * (1. - glow));
}`;

export interface Fixed { buffer: WebGLBuffer; n: number }
export class Painter {
  readonly gl: WebGL2RenderingContext;
  private program!: WebGLProgram;
  private at: Record<string, WebGLUniformLocation | null> = {};
  private moving!: WebGLBuffer;
  private room = 0;
  private cam: [number, number, number, number] = [1, 1, 0, 0];
  private art!: WebGLTexture;
  private atlas: Atlas;
  /** Text, at the resolution of the display. */
  private text!: WebGLTexture;
  readonly textSize: { w: number; h: number };

  constructor(gl: WebGL2RenderingContext, atlas: Atlas, textSize: { w: number; h: number }) {
    this.gl = gl;
    this.atlas = atlas;
    this.textSize = textSize;
    this.begin();
  }
  /** Also after the card has lost everything, which can happen when a Mac sleeps. */
  begin() {
    const { gl, atlas } = this, part = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    this.program = gl.createProgram()!;
    const parts = [part(gl.VERTEX_SHADER, vertex), part(gl.FRAGMENT_SHADER, fragment)];
    for (const p of parts) gl.attachShader(this.program, p);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${gl.getProgramInfoLog(this.program)} ${parts.map((p) => gl.getShaderInfoLog(p)).join(' ')}`);
    for (const p of parts) gl.deleteShader(p);
    gl.useProgram(this.program);
    for (const u of ['cam', 'night', 'beat', 'size', 'veil', 'art']) this.at[u] = gl.getUniformLocation(this.program, u);
    gl.uniform1i(this.at.art!, 0);
    this.moving = gl.createBuffer()!;
    this.room = 0;
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.art = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.texStorage2D(gl.TEXTURE_2D, 3, gl.RGBA8, atlas.size, atlas.height);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, atlas.size, atlas.height, gl.RGBA, gl.UNSIGNED_BYTE, atlas.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.text = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.text);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.textSize.w, this.textSize.h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    for (const t of [this.art, this.text]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }
  /** Keeps a list on the card for good. */
  keep(b: Batch): Fixed {
    const { gl } = this, buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, b.view(), gl.STATIC_DRAW);
    return { buffer, n: b.n };
  }
  forget(f: Fixed) { this.gl.deleteBuffer(f.buffer); }
  /** `scale`: pixels of the screen for one of the art. `x`, `y`: where the corner of the world is on the screen. */
  frame(o: { w: number; h: number; scale: number; x: number; y: number; night: number; beat: number; veil: number; back: [number, number, number]; forest: number; light: number }) {
    const { gl, at } = this, n = o.night;
    gl.viewport(0, 0, o.w, o.h);
    const [red, green, blue] = o.back.map((v, i) => v * ((o.forest >> (16 - 8*i)) & 255) / 127.5) as [number, number, number];
    const grey = red * 0.3 + green * 0.55 + blue * 0.15, shade = n * (1-o.light);
    const tone = (v: number, by: number) => (v * (1 - shade) + (grey + (v - grey) * 0.84) * by * shade) * o.veil;
    gl.clearColor(tone(red, 0.36), tone(green, 0.43), tone(blue, 0.72), 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.cam = [(2 * o.scale) / o.w, (-2 * o.scale) / o.h, (2 * o.x) / o.w - 1, 1 - (2 * o.y) / o.h];
    gl.uniform4f(at.cam!, ...this.cam);
    gl.uniform1f(at.night!, n);
    gl.uniform1f(at.beat!, o.beat);
    gl.uniform1f(at.veil!, o.veil);
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.uniform2f(at.size!, this.atlas.size, this.atlas.height);
  }
  private point(from: number) {
    const { gl } = this, o = from * bytes;
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, bytes, o);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_SHORT, false, bytes, o + 16);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, bytes, o + 24);
    gl.vertexAttribIPointer(3, 4, gl.UNSIGNED_BYTE, bytes, o + 28);
  }
  /** Pieces of a list that is on the card already. */
  drawKept(f: Fixed, pieces: readonly (readonly [from: number, to: number])[]): number {
    const { gl } = this;
    let n = 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, f.buffer);
    for (const [from, to] of pieces) if (to > from) {
      this.point(from);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, to - from);
      n += to - from;
    }
    return n;
  }
  /** Sends a list and draws it. From `split` to `over` they are texts, placed in pixels of the screen. What comes after lies above them. */
  draw(b: Batch, split: number, over: number, w: number, h: number) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.moving);
    if (b.n > this.room) this.room = Math.ceil(b.n * 1.5);
    // Asking for new space instead of overwriting means that nobody waits until the last frame is done.
    gl.bufferData(gl.ARRAY_BUFFER, this.room * bytes, gl.STREAM_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.view());
    // Words may have been written since the ground was drawn, and then the other picture lies ready.
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    this.point(0);
    if (split) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, split);
    if (over > split) {
      gl.bindTexture(gl.TEXTURE_2D, this.text);
      gl.uniform2f(this.at.size!, this.textSize.w, this.textSize.h);
      gl.uniform4f(this.at.cam!, 2 / w, -2 / h, -1, 1);
      this.point(split);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, over - split);
    }
    if (b.n === over) return;
    gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.uniform2f(this.at.size!, this.atlas.size, this.atlas.height);
    gl.uniform4f(this.at.cam!, ...this.cam);
    this.point(over);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.n - over);
  }
  write(x: number, y: number, w: number, h: number, from: HTMLCanvasElement) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.text);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, from);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
  end() {
    const { gl } = this;
    gl.deleteTexture(this.art);
    gl.deleteTexture(this.text);
    gl.deleteBuffer(this.moving);
    gl.deleteProgram(this.program);
    // A page may only have a few of these at a time, so it is given back at once.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
