/** Typed access to the WebAssembly engine (engine/src/lib.rs). One instance per worker. */
import type { Box, Gray, RecLine } from '../types.ts';

export interface DetOptions { maxSide: number; thresh: number; boxThresh: number; unclip: number; /** 1 leaves the blank margins of the page out. */ crop: number }
/** Everything that can be tuned without rebuilding the engine. */
export interface Options extends DetOptions {
  /** Horizontal scale of the text given to each reader; 1 keeps the proportions. */
  squeezeLight: number;
  squeezeCareful: number;
  /** 1 pads every box of a batch to the widest, 0 pads each box on its own. */
  batchPad: number;
  /** White columns added after the text, at least. */
  margin: number;
  /** Part of the box height cut at both ends before reading: the detector leaves a white border. */
  trim: number;
  /** Boxes without digits go to the careful reader up to this length, or below this confidence. */
  shortLabel: number;
  sure: number;
  /** 1 spares the careful reader labels and units read exactly as known words, when read with this confidence at least. */
  lexicon: number;
  familiarSure: number;
}
export const DEFAULTS: Options = { maxSide: 1280, thresh: 0.25, boxThresh: 0.45, unclip: 1.5, crop: 1, squeezeLight: 1, squeezeCareful: 1, batchPad: 1, margin: 8, trim: 0, shortLabel: 12, sure: 0.97, lexicon: 1, familiarSure: 0.9 };

/** The light reader sees every box, the careful one gives the second opinion. */
export type Slot = 'light' | 'careful';
export interface Models { det: ArrayBuffer; light: ArrayBuffer; careful?: ArrayBuffer }
/** Characters of each reader, in the order of its classes; class 0 means "no character". */
export type Chars = Record<Slot, string[]>;

const SLOTS = { det: 0, light: 1, careful: 2 } as const;

interface Exports {
  memory: WebAssembly.Memory;
  reserve(bytes: number): number;
  release(p: number, bytes: number): void;
  load_model(slot: number, p: number, bytes: number): void;
  prepare(id: number, rgba: number, w: number, h: number): void;
  turn(id: number, from: number, turns: number): void;
  receive(id: number, w: number, h: number): number;
  forget(id: number): void;
  page_pixels(id: number): number;
  page_width(id: number): number;
  detect(id: number, maxSide: number, thresh: number, boxThresh: number, unclip: number, crop: number): number;
  boxes_ptr(): number;
  cut_ptr(): number;
  read(slot: number, id: number, x0: number, y0: number, x1: number, y1: number, text: number, total: number): number;
  classes_ptr(slot: number): number;
  confidences_ptr(slot: number): number;
}

/** A text box; `cut` when ink goes on next to it, outside of any box: a number read there may be truncated. */
export interface FoundBox extends Box { cut: boolean }

/** Height of a text line for the readers. */
const LINE = 48;
export const textWidth = (b: Box, squeeze = 1): number => Math.max(24, Math.round(((b.x1 - b.x0) * LINE * squeeze) / (b.y1 - b.y0)));

export class Wasm {
  private x: Exports;
  private chars: Chars;
  readonly hasCareful: boolean;

  private constructor(x: Exports, chars: Chars, hasCareful: boolean) { this.x = x; this.chars = chars; this.hasCareful = hasCareful; }

  static async create(code: WebAssembly.Module | ArrayBuffer, models: Models, chars: Chars, imports: WebAssembly.Imports = {}): Promise<Wasm> {
    const module = code instanceof WebAssembly.Module ? code : await WebAssembly.compile(code);
    const x = (await WebAssembly.instantiate(module, imports)).exports as unknown as Exports;
    for (const [name, data] of Object.entries(models) as [keyof Models, ArrayBuffer | undefined][]) {
      if (!data) continue;
      const p = x.reserve(data.byteLength);
      new Uint8Array(x.memory.buffer, p).set(new Uint8Array(data));
      x.load_model(SLOTS[name], p, data.byteLength);
      x.release(p, data.byteLength);
    }
    return new Wasm(x, chars, !!models.careful);
  }

  /** Clean a page (grey levels, skew) and keep it under `id`. */
  prepare(id: number, rgba: Uint8ClampedArray, w: number, h: number): void {
    const p = this.x.reserve(rgba.length);
    new Uint8Array(this.x.memory.buffer, p).set(rgba);
    this.x.prepare(id, p, w, h);
    this.x.release(p, rgba.length);
  }

  turn(id: number, from: number, turns: number): void { this.x.turn(id, from, turns); }
  forget(id: number): void { this.x.forget(id); }

  /** Copy of a clean page. */
  page(id: number, size: number): Gray {
    const w = this.x.page_width(id);
    return { data: new Uint8Array(this.x.memory.buffer, this.x.page_pixels(id), size).slice(), w, h: size / w };
  }

  receive(id: number, g: Gray): void {
    const p = this.x.receive(id, g.w, g.h);
    new Uint8Array(this.x.memory.buffer, p).set(g.data);
  }

  detect(id: number, o: DetOptions): FoundBox[] {
    const n = this.x.detect(id, o.maxSide, o.thresh, o.boxThresh, o.unclip, o.crop), cut = new Uint8Array(this.x.memory.buffer, this.x.cut_ptr(), n), d = new Float64Array(this.x.memory.buffer, this.x.boxes_ptr(), n * 4);
    return Array.from({ length: n }, (_, i) => ({ x0: d[4 * i], y0: d[4 * i + 1], x1: d[4 * i + 2], y1: d[4 * i + 3], cut: !!cut[i] }));
  }

  /** Read one box, scaled to `text` pixels; `total` is the width of the network input, padding included. */
  read(slot: Slot, id: number, b: Box, text: number, total: number): RecLine {
    const n = this.x.read(SLOTS[slot], id, b.x0, b.y0, b.x1, b.y1, text, total), chars = this.chars[slot];
    const cls = new Uint32Array(this.x.memory.buffer, this.x.classes_ptr(SLOTS[slot]), n), conf = new Float32Array(this.x.memory.buffer, this.x.confidences_ptr(SLOTS[slot]), n);
    const step = (total * (b.x1 - b.x0)) / text / n, line: RecLine = { chars: [], xs: [], confs: [], step };
    for (let i = 0, prev = 0; i < n; prev = cls[i++]) {
      if (!cls[i]) continue;
      if (cls[i] !== prev) { line.chars.push(chars[cls[i]]); line.confs.push(conf[i]); line.xs.push(b.x0 + (i + 0.5) * step); } else if (conf[i] > line.confs[line.confs.length - 1]) line.confs[line.confs.length - 1] = conf[i];
    }
    return line;
  }
}
