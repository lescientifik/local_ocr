import { DET, recWidth, type DetOptions } from './ocr.ts';
import type { Box, Gray, RecLine, Word } from './types.ts';
import { splitWords } from './words.ts';

type Charset = (string | undefined)[];
export interface Assets { wasm: ArrayBuffer; det: ArrayBuffer; light: ArrayBuffer; lightChars: Charset; careful?: ArrayBuffer; carefulChars?: Charset }
export interface PageRead { words: Word[]; gray: Gray; ms: { prepare: number; detect: number; recognise: number } }
interface Analysis { page: Gray; boxes: Box[]; ms: { prepare: number; detect: number } }
interface Task { op: string; args: object; page?: { id: number; gray: Gray }; transfer: Transferable[]; ok: (v: never) => void; ko: (e: Error) => void }

/** Pages kept in each worker; a page is only sent to a worker that needs it. */
const KEPT_PAGES = 3;

/** Pool of single-threaded OCR workers (pages opened from disk cannot use shared-memory threads). */
export class Engine {
  private workers: { w: Worker; pages: number[]; task?: Task }[] = [];
  private queue: Task[] = [];
  private pageSeq = 0;
  options: DetOptions = { ...DET };

  static async start(url: string, assets: Assets, size: number): Promise<Engine> {
    const e = new Engine();
    for (let i = 0; i < size; i++) {
      const slot: (typeof e.workers)[number] = { w: new Worker(url), pages: [] };
      slot.w.onmessage = ({ data }) => {
        const t = slot.task!;
        slot.task = undefined;
        if (data.error) t.ko(new Error(data.error)); else t.ok(data.result as never);
        e.pump();
      };
      slot.w.onerror = ev => {
        const t = slot.task;
        slot.task = undefined;
        t?.ko(new Error(ev.message || "Le moteur de lecture s'est arrêté"));
      };
      e.workers.push(slot);
    }
    // One "init" per worker: the queue hands each task to a different idle worker.
    await Promise.all(e.workers.map(() => e.run('init', assets)));
    return e;
  }

  stop(): void { this.workers.forEach(s => s.w.terminate()); }
  get size(): number { return this.workers.length; }

  private run<T>(op: string, args: object, page?: Task['page'], transfer: Transferable[] = []): Promise<T> {
    return new Promise<T>((ok, ko) => { this.queue.push({ op, args, page, transfer, ok: ok as never, ko }); this.pump(); });
  }

  private pump(): void {
    while (this.queue.length) {
      const idle = this.workers.filter(s => !s.task);
      if (!idle.length) return;
      const task = this.queue.shift()!;
      const slot = idle.find(s => task.page && s.pages.includes(task.page.id)) ?? idle[0];
      slot.task = task;
      let page: object | undefined;
      if (task.page) {
        const { id, gray } = task.page;
        if (slot.pages.includes(id)) page = { id };
        else { slot.pages.push(id); page = { id, gray, evict: slot.pages.length > KEPT_PAGES ? slot.pages.shift() : undefined }; }
      }
      slot.w.postMessage({ op: task.op, args: task.args, page }, task.transfer);
    }
  }

  /** Read one page. Several pages may be read at once: they share the workers. */
  async read(rgba: Uint8ClampedArray, w: number, h: number): Promise<PageRead> {
    const options = this.options;
    let a = await this.run<Analysis>('analyse', { rgba, w, h, options }, undefined, [rgba.buffer]);
    const ms = { ...a.ms };
    const tall = a.boxes.filter(b => b.y1 - b.y0 > 1.5 * (b.x1 - b.x0)).length;
    if (a.boxes.length > 10 && tall > a.boxes.length * 0.6) a = await this.run<Analysis>('turn', { gray: a.page, turns: 1, options });
    const start = performance.now();
    let lines = await this.recogniseAll(a);
    if (a.boxes.length > 10 && confidence(lines) < 0.8) {
      // Perhaps upside down: keep whichever reading is the more confident.
      const flipped = await this.run<Analysis>('turn', { gray: a.page, turns: 2, options }), other = await this.recogniseAll(flipped);
      if (confidence(other) > confidence(lines)) { a = flipped; lines = other; }
    }
    return { words: a.boxes.flatMap((b, i) => splitWords(b, lines[i])), gray: a.page, ms: { ...ms, recognise: performance.now() - start } };
  }

  /** Read all boxes of a page, batching boxes of similar width together. */
  private async recogniseAll({ page: gray, boxes }: Analysis): Promise<RecLine[]> {
    const page = { id: ++this.pageSeq, gray }, out: RecLine[] = new Array(boxes.length), jobs: Promise<void>[] = [];
    const order = boxes.map((_, i) => i).sort((a, b) => recWidth(boxes[b]) - recWidth(boxes[a]));
    for (let i = 0; i < order.length;) {
      const job = order.slice(i, i + Math.max(1, Math.min(8, Math.floor(1600 / recWidth(boxes[order[i]])))));
      i += job.length;
      jobs.push(this.run<RecLine[]>('recognise', { boxes: job.map(k => boxes[k]) }, page).then(got => job.forEach((k, n) => { out[k] = got[n]; })));
    }
    await Promise.all(jobs);
    return out;
  }
}

function confidence(lines: RecLine[]): number {
  const all = lines.flatMap(l => l.confs);
  return all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
}
