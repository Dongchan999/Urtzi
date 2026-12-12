// engine/inspect.js: the layout inspector (F12 in the app, `query --inspect x,y` on the command line).
import type { UrtziDocument } from './index';

export interface InspectedBox {
  tag: string;
  kind: 'block' | 'float' | 'flex' | 'picture' | 'table' | 'field';
  x: number; y: number; w: number; h: number;
  id?: string; class?: string; display: string | null;
  margin?: [number, number, number, number];
  marginAuto?: string;
  padding?: [number, number, number, number];
  border?: number;
  width?: number | string; minWidth?: number | string; maxWidth?: number | string; height?: number | string;
  float?: 'left' | 'right';
  clear?: 'left' | 'right' | 'both';
  /** As an item of a flex row, when it sets flex-grow, flex-shrink or flex-basis (basis null: auto). */
  flexItem?: { grow: number; shrink: number; basis: number | string | null };
  flex?: { wrap: boolean; gap: number; rowGap: number; justify: string | null; align: string | null };
  layout?: string;
  font: string; lineHeight: number; textAlign?: string; color?: string; background?: string;
  picture?: { w: number; h: number; alt: string | null };
  table?: { rows: number; cols: number; scroll: boolean };
}
export interface InspectedLine {
  start: number | null; end: number | null;
  x: number; y: number; w: number; h: number;
  /** Width of the text box the line is in. */
  room: number;
  text: string;
  /** 1-based, within its paragraph. */
  index: number;
  breaks:
    | { kind: 'newline'; note: string }
    | { kind: 'end'; note: string }
    | { kind: 'width'; note: string; next: string; room: number; used: number; free: number };
}
export interface Inspection {
  x: number; y: number;
  /** From the page down to the deepest box under the point. */
  boxes: InspectedBox[];
  line?: InspectedLine;
  error?: string;
}
export function at(doc: UrtziDocument, plain: string | undefined, x: number, y: number): Inspection;
export function frame(doc: UrtziDocument, top: number, height: number): {
  boxes: { x: number; y: number; w: number; h: number; kind: string; depth: number }[];
  lines: { x: number; y: number; w: number; h: number }[];
};
