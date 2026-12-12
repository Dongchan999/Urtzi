// Types for the Urtzi engine (engine/urtzi-engine.js). The engine is plain JavaScript; these
// declarations describe the parts a host uses. Fields not listed here are internal and may
// change in any version before 1.0 (see docs/SCHEMA.md).

/** Width of `text` drawn in `font` (a CSS font shorthand such as "400 16px Malgun Gothic"), in px. */
export interface Measure {
  (font: string, text: string): number;
  /** Text elements a long word may be split into at the end of a line (grapheme clusters). */
  clusters?(text: string): string[];
  /** Whether one character is a letter (used around hyphens). */
  isLetter?(ch: string): boolean;
  /** Recorded in results: "approx", "font:<family>@<sha>", or the host's own name. */
  kind?: string;
}

export interface LoadOptions {
  /** Keep source offsets on every glyph and build `plainText` (needed for selection, queries, inspection). */
  selectable?: boolean;
  /** Chart tables (engine/urtzi-chart.js `tableView`). */
  tableView?: unknown;
}

export interface LayoutOptions {
  /** Evaluations for layout fields in this call; 0 lays out without solving them (call solveStep after). */
  budget?: number;
  /** Text column width for reading (760 in the app); 0 or undefined for the full width. */
  readingWidth?: number;
}

/** A box of the layout tree. Coordinates are relative to the parent box. */
export interface Box {
  id: number;
  kind: string;
  node?: { tag?: string; attrs?: Record<string, string> } | null;
  x: number; y: number; w: number; h: number;
  children: Box[];
  cs?: Record<string, unknown>;
  [internal: string]: unknown;
}

export interface UrtziDocument {
  rootBox: Box;
  /** The text in source order; every `offset` is a UTF-16 index into it (with `selectable`). */
  plainText?: string;
  width: number;
  height: number;
  warnings: unknown[];
  /** Picture id -> source (data: URLs stay data: URLs; nothing is fetched). */
  imageSources: Record<string, string>;
  [internal: string]: unknown;
}

/** One paint command. `t` says which fields are present. */
export type Command =
  | { t: 'clear'; color: string; w: number; h: number }
  | { t: 'text'; x: number; y: number; text: string; font: string; color: string; offset?: number; width?: number; lineHeight?: number; href?: string; baseline?: string; table?: number; range?: number; clipX?: number; clipW?: number }
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill?: string | null; stroke?: string | null; sw?: number; r?: number }
  | { t: 'line'; x1: number; x2: number; y: number; color: string }
  | { t: 'leader'; x1: number; x2: number; y: number; color: string; pattern?: string }
  | { t: 'image'; x: number; y: number; w: number; h: number; ref?: string; key?: string }
  | { t: 'link'; x: number; y: number; w: number; h: number; href: string }
  | { t: 'path'; d: (string | number)[][]; fill?: string | null; stroke?: string | null; sw?: number; cap?: string; join?: string; dash?: number[]; svgClip?: [number, number, number, number] }
  | { t: 'arc'; cx: number; cy: number; r: number; a0: number; a1: number; fill?: string | null; stroke?: string | null; sw?: number }
  | { t: 'tableBar'; x: number; y: number; w: number; h: number; table: number; range: number }
  | { t: string; [field: string]: unknown };

export interface SolveResult { changed: boolean; converged: boolean; [internal: string]: unknown }

/** Engine version (changes when layout results may change). */
export const version: string;
/** Parse HTML (no scripts run, nothing fetched) and build the box tree. */
export function loadDocument(html: string, opts?: LoadOptions): UrtziDocument;
/** Lay the document out at `width` px with `measure`. Same input, same result. */
export function layoutDocument(doc: UrtziDocument, width: number, measure: Measure, opts?: LayoutOptions): UrtziDocument;
/** Advance layout fields (`layout:field`) by an evaluation budget; deterministic when `timeMs` is not given. */
export function solveStep(doc: UrtziDocument, opts?: { budget?: number; timeMs?: number }): SolveResult;
/** The paint commands of a laid-out document; the first is always `clear`. */
export function paintDocument(doc: UrtziDocument, opts?: { selectable?: boolean; debug?: boolean }): Command[];
/** Every box, depth first. */
export function walkBoxes(root: Box): Iterable<Box>;
/** The link under a point, from paint commands (page coordinates). */
export function linkAt(commands: Command[], x: number, y: number): string | null;
/**
 * In-document links (`href="#id"`): the `plainText` offset of the first text inside the element
 * with that id (or `<a name>`), or of the first text after it when it is empty. Accepts a leading
 * `#`, percent-encoded ids and GitHub's `user-content-` ids; `''`, `#` and `top` give 0.
 * -1 when nothing has that id or the document was loaded without `{ selectable: true }`.
 */
export function anchorOffset(doc: UrtziDocument, id: string): number;
/** A command moved by dx, dy. */
export function translateCommand<C extends Command>(c: C, dx: number, dy: number): C;
/** Balance a subtitle into two lines of similar width. */
export function balanceSubtitle(text: string, width: number, measure: Measure, options?: Record<string, unknown>): unknown;
/** Lay out cards on a board (urtzi.board/1). */
export function layoutBoard(cards: unknown[], width: number, options?: Record<string, unknown>): unknown;
