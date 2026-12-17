/** Entry point of the fast engine: page pixels in, recognised words out. Same contract as the original src/engine.ts. */
import type { Box, Gray, RecLine, Word } from '../types.ts';
import { splitWords, unstick } from '../words.ts';
import { DEFAULTS, textWidth, type Chars, type FoundBox, type Models, type Options } from './wasm.ts';

export interface Assets { code: ArrayBuffer; models: Models; chars: Chars }
/** `ms` adds up the time spent in the workers on this page. */
export interface PageRead { words: Word[]; gray: Gray; lines: (RecLine & { box: Box })[]; ms: Record<string, number> }
interface Analysis { page: Gray; boxes: FoundBox[]; ms: Record<string, number> }
interface Task { op: string; args: object; page?: { id: number; gray: Gray }; makes?: number; transfer: Transferable[]; ok: (v: never) => void; ko: (e: Error) => void }
interface Slot { w: Worker; pages: number[]; task?: Task }

/** Pages kept in each worker; a page is only sent to a worker that needs it. */
const KEPT_PAGES = 4;

/** Pool of single-threaded workers (pages opened from disk cannot use shared-memory threads). */
export class Engine {
  private workers: Slot[] = [];
  private queue: Task[] = [];
  private pageSeq = 0;
  options: Options = { ...DEFAULTS };

  /** `url` is the address of the bundled src/fast/worker.ts, usually a blob. */
  static async start(url: string, assets: Assets, size: number): Promise<Engine> {
    const e = new Engine();
    for (let i = 0; i < size; i++) {
      const slot: Slot = { w: new Worker(url), pages: [] };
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

  /** `makes` is the page a task leaves in the memory of its worker. */
  private run<T>(op: string, args: object, about: { page?: Task['page']; makes?: number; transfer?: Transferable[] } = {}): Promise<T> {
    return new Promise<T>((ok, ko) => { this.queue.push({ op, args, transfer: [], ...about, ok: ok as never, ko }); this.pump(); });
  }

  private pump(): void {
    for (const slot of this.workers.filter(s => !s.task)) {
      if (!this.queue.length) return;
      // A worker goes on with a page it holds; otherwise it starts a new page, and only then helps with the oldest one.
      const mine = this.queue.findIndex(t => t.page && slot.pages.includes(t.page.id)), fresh = mine < 0 ? this.queue.findIndex(t => !t.page) : -1;
      const task = this.queue.splice(Math.max(0, mine, fresh), 1)[0];
      slot.task = task;
      const page = task.page && !slot.pages.includes(task.page.id) ? task.page : undefined, id = page?.id ?? task.makes;
      if (id !== undefined) slot.pages.push(id);
      slot.w.postMessage({ op: task.op, args: task.args, page, evict: slot.pages.splice(0, Math.max(0, slot.pages.length - KEPT_PAGES)) }, task.transfer);
    }
  }

  /** Read one page, whose pixels are handed over to the engine. Several pages may be read at once: they share the workers. */
  async read(rgba: Uint8ClampedArray, w: number, h: number): Promise<PageRead> {
    const options = this.options;
    let id = ++this.pageSeq, a = await this.run<Analysis>('analyse', { id, rgba, w, h, options }, { makes: id, transfer: [rgba.buffer] });
    const ms = { ...a.ms };
    const turned = async (turns: number) => {
      const next = ++this.pageSeq;
      return { id: next, a: await this.run<Analysis>('turn', { id: next, from: id, size: w * h, turns, options }, { page: { id, gray: a.page }, makes: next }) };
    };
    const tall = a.boxes.filter(b => b.y1 - b.y0 > 1.5 * (b.x1 - b.x0)).length;
    if (a.boxes.length > 10 && tall > a.boxes.length * 0.6) ({ id, a } = await turned(1));
    let lines = await this.recogniseAll(id, a, ms);
    if (a.boxes.length > 10 && confidence(lines) < 0.8) {
      // Perhaps upside down: keep whichever reading is the more confident.
      const flipped = await turned(2), other = await this.recogniseAll(flipped.id, flipped.a, ms);
      if (confidence(other) > confidence(lines)) { a = flipped.a; lines = other; }
    }
    const heights = a.boxes.map(b => b.y1 - b.y0).sort((x, y) => x - y), usual = heights[heights.length >> 1], fragment = (b: FoundBox) => b.cut || b.y1 - b.y0 < 0.55 * usual;
    return { words: a.boxes.flatMap((b, i) => (fragment(b) ? doubtful : identity)(unstick(splitWords(b, lines[i])))), gray: a.page, lines: lines.map((l, i) => ({ ...l, box: a.boxes[i] })), ms };
  }

  /** Read all boxes of a page, batching boxes of similar width together. */
  private async recogniseAll(id: number, { page: gray, boxes }: Analysis, ms: Record<string, number>): Promise<RecLine[]> {
    const out: RecLine[] = new Array(boxes.length), jobs: Promise<void>[] = [];
    const order = boxes.map((_, i) => i).sort((a, b) => textWidth(boxes[b]) - textWidth(boxes[a]));
    for (let i = 0; i < order.length;) {
      const job = order.slice(i, i + Math.max(1, Math.min(8, Math.floor(1600 / textWidth(boxes[order[i]])))));
      i += job.length;
      jobs.push(this.run<{ lines: RecLine[]; ms: Record<string, number> }>('recognise', { id, boxes: job.map(k => boxes[k]), options: this.options }, { page: { id, gray } }).then(got => {
        job.forEach((k, n) => { out[k] = got.lines[n]; });
        for (const [k, v] of Object.entries(got.ms)) ms[k] = (ms[k] ?? 0) + v;
      }));
    }
    await Promise.all(jobs);
    return out;
  }
}

const identity = (w: Word[]) => w;
/** Both readers see the same box: when it seems to hold only a piece of a line, their agreement proves nothing about a number. */
const doubtful = (words: Word[]) => words.map(w => (/\d/.test(w.text) ? { ...w, conf: Math.min(w.conf, 0.4) } : w));

function confidence(lines: RecLine[]): number {
  const all = lines.flatMap(l => l.confs);
  return all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
}
