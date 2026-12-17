// The original engine (git tag `baseline`), driven by the common benchmark. Built by: node bench/variant.mjs baseline
import { Engine } from '../.variants/baseline/src/engine.ts';
import { drive } from './drive.ts';

declare const WORKER: string;
declare const CHARS: Record<'light' | 'careful', (string | null)[]>;
const get = async (p: string) => (await fetch(`/files/${p}`)).arrayBuffer(), chars = (c: (string | null)[]) => c.map(x => x ?? undefined);
drive(async (workers, options) => {
  const careful = options.single ? {} : { careful: await get('careful.onnx'), carefulChars: chars(CHARS.careful) };
  const engine = await Engine.start(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), { wasm: await get('ort.wasm'), det: await get('det.onnx'), light: await get('light.onnx'), lightChars: chars(CHARS.light), ...careful }, workers);
  if (options.maxSide) engine.options.maxSide = options.maxSide as number;
  return engine;
});
