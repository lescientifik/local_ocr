export function parts(): Promise<{ worker: string; pdfWorker: string; binaries: Record<string, string> }>;
export function bundle(entry: string, options?: object): Promise<string>;
export function endBundling(): Promise<void>;
