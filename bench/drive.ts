// In-page side of the engine benchmark, shared by every variant: pixels in, words out.
import type { Word } from '../src/types.ts';

export interface Readable { read(rgba: Uint8ClampedArray, w: number, h: number): Promise<{ words: Word[]; ms: Record<string, number>; lines?: unknown }> }
interface PageRef { file: string; w: number; h: number }
interface Read { words: Word[]; lines?: unknown; ms: Record<string, number>; latency: number }

const pixels = async (p: PageRef): Promise<Uint8ClampedArray> => {
  const grey = new Uint8Array(await (await fetch(`/pages/${p.file}`)).arrayBuffer()), rgba = new Uint8ClampedArray(grey.length * 4);
  for (let i = 0, j = 0; i < grey.length; i++, j += 4) { rgba[j] = rgba[j + 1] = rgba[j + 2] = grey[i]; rgba[j + 3] = 255; }
  return rgba;
};

export function drive(start: (workers: number, options: Record<string, unknown>) => Promise<Readable>): void {
  let engine: Readable;
  Object.assign(window, {
    /** Milliseconds to a ready engine, model files already in memory of the server. */
    async boot(workers: number, options: Record<string, unknown>) { const t = performance.now(); engine = await start(workers, options); return performance.now() - t; },
    /** Read pages with at most `flight` at once. Pixels are ready before the clock starts, unless there are too many to hold. */
    async readAll(pages: PageRef[], flight: number) {
      const held = pages.length <= 24 ? await Promise.all(pages.map(pixels)) : undefined, out: Read[] = new Array(pages.length);
      let next = 0;
      const lane = async () => {
        while (next < pages.length) {
          const i = next++, p = pages[i], rgba = held ? held[i] : await pixels(p), t = performance.now(), r = await engine.read(rgba, p.w, p.h);
          out[i] = { words: r.words, lines: r.lines, ms: r.ms, latency: performance.now() - t };
        }
      };
      const t = performance.now();
      await Promise.all(Array.from({ length: flight }, lane));
      return { total: performance.now() - t, pages: out };
    },
  });
}
