// The fast engine (src/fast), driven by the common benchmark. Built by: node bench/variant.mjs <name>
import { Engine } from '../src/fast/engine.ts';
import type { Chars } from '../src/fast/wasm.ts';
import { drive } from './drive.ts';

declare const WORKER: string;
declare const CHARS: Chars;
const get = async (p: string) => (await fetch(`/files/${p}`)).arrayBuffer();
drive(async (workers, options) => {
  const models = { det: await get('det.bin'), light: await get('light.bin'), ...(options.single ? {} : { careful: await get('careful.bin') }) };
  const engine = await Engine.start(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), { code: await get('engine.wasm'), models, chars: CHARS }, workers);
  Object.assign(engine.options, options);
  return engine;
});
