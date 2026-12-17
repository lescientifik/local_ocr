import { readFile, setupPdf } from '../src/input.ts';

declare const PARTS: { pdfWorker: string; binaries: Record<string, string> };
setupPdf(URL.createObjectURL(new Blob([PARTS.pdfWorker], { type: 'text/javascript' })), Object.fromEntries(Object.entries(PARTS.binaries).map(([k, v]) => [k, Uint8Array.from(atob(v), c => c.charCodeAt(0))])));

Object.assign(window, {
  /** Render every page of a PDF and send its grey pixels back to the server; refuses coloured pages, which one byte could not represent. */
  async render(path: string, to: string): Promise<{ file: string; w: number; h: number }[]> {
    const pages: { file: string; w: number; h: number }[] = [];
    for await (const p of readFile(new File([await (await fetch(path)).arrayBuffer()], path))) {
      const grey = new Uint8Array(p.w * p.h), file = `${to}.${pages.length + 1}.gray`;
      for (let i = 0, j = 0; i < grey.length; i++, j += 4) {
        if (p.rgba[j] !== p.rgba[j + 1] || p.rgba[j] !== p.rgba[j + 2]) throw new Error(`${path} : page en couleur`);
        grey[i] = p.rgba[j];
      }
      await fetch(`/save/${encodeURIComponent(file)}`, { method: 'POST', body: grey });
      pages.push({ file, w: p.w, h: p.h });
    }
    return pages;
  },
});
