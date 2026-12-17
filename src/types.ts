/** Axis-aligned box in page pixels. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** One recognised word with its position and recognition confidence (0..1). */
export interface Word extends Box { text: string; conf: number }

/** Grey page, one byte per pixel. */
export interface Gray { data: Uint8Array; w: number; h: number }

/** A text line returned by the recogniser: characters with their x position. */
export interface RecLine { chars: string[]; xs: number[]; confs: number[]; step: number; second?: string }

export interface Prior { date: string; value: string; conf: number; box?: Box }

/** One extracted result. */
export interface Result {
  id: string;
  label: string;
  value: string;
  unit: string;
  lo: string;
  hi: string;
  priors: Prior[];
  page: number;
  section: string;
  conf: number;
  box: Box;
  flag: '' | 'H' | 'B';
  warnings: string[];
}
