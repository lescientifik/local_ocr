// One measurement at a time on this machine, with nothing else of ours running. Every benchmark goes through `guard`.
// The lock is a named pipe owned by the process: Windows frees it when the process ends, even after a crash, so it cannot go stale.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { cpus } from 'node:os';

const PIPE = '\\\\.\\pipe\\local-ocr-mesure', HELD = 'LOCAL_OCR_LOCK';
const LIST = `Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine | Where-Object { $_.Name -match '^(cargo|rustc|rust-lld|wasm-opt|wasm-ld|esbuild|tsc|tsgo|clippy-driver|node|chrome|uv|python|ruff|npm)(\\.exe)?$' } | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress`;

/** Builds, conversions and leftover benchmark browsers; the demo server and the user's own programs are not our business. */
function intruders() {
  const all = JSON.parse(execFileSync('pwsh', ['-NoProfile', '-Command', LIST], { encoding: 'utf8' })), mine = new Set([process.pid]);
  for (let p = all.find(x => x.ProcessId === process.pid); p; p = all.find(x => x.ProcessId === p.ParentProcessId)) { if (mine.has(p.ParentProcessId)) break; mine.add(p.ProcessId); mine.add(p.ParentProcessId); }
  return all.filter(({ ProcessId, Name, CommandLine }) => {
    if (mine.has(ProcessId)) return false;
    const line = CommandLine ?? '';
    if (/^chrome/.test(Name)) return /playwright_chromiumdev_profile|--remote-debugging-pipe/.test(line) && !/--type=/.test(line);
    if (/^(node|python|uv|npm)/.test(Name)) return /\b(bench|synth)[\\/]|tools[\\/](?!demo)|build\.mjs|[\\/]tsc\b|--test\b/.test(line);
    return true;
  });
}

/** Refuse to start (exit code 3) when another measurement, build or benchmark browser is alive. */
export async function guard(what) {
  if (process.env[HELD] !== String(process.ppid)) {
    const lock = createServer(s => s.end(`${what}, processus ${process.pid}\n`));
    try { await new Promise((ok, ko) => lock.once('error', ko).listen(PIPE, ok)); } catch { console.log(`REFUS : une autre mesure est en cours (${what} non lancé).`); process.exit(3); }
    lock.unref();
    process.env[HELD] = String(process.pid);
  }
  const found = intruders();
  if (found.length) {
    console.log(`REFUS : d'autres travaux tournent (${what} non lancé) :`);
    for (const p of found) console.log(`  ${p.ProcessId} ${p.Name} ${(p.CommandLine ?? '').slice(0, 140)}`);
    process.exit(3);
  }
}

/** Sets of four logical processors: three pairs of performance cores, one cluster of efficiency cores (see bench/topology.ps1). */
export const MASKS = { P: 0x3c00, P2: 0x3c000, P3: 0xc0003, E: 0x3c };
export const EVERY = 2 ** 22 - 1;
/** Busy seconds so far of the logical processors of a mask. */
export const busy = mask => cpus().reduce((s, c, i) => s + ((mask >> i) & 1 ? (c.times.user + c.times.sys + c.times.irq) / 1000 : 0), 0);
export const clock = () => new Date().toLocaleString('sv-SE');
