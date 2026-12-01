// cli/urtzi.js, cli/snapshot.js, cli/svg.js — the command line as functions.
import type { Command } from './index';

export interface Line { x: number; y: number; w: number; h: number; start: number; end: number; text: string; font: string; table?: number }
export type Overflow =
  | { kind: 'line'; start: number; end: number; x: number; w: number; by: number }
  | { kind: 'tableScroll'; table: number; hidden: number };

/** urtzi.layout/1 (schema/urtzi.layout-1.schema.json). */
export interface LayoutResult {
  schema: 'urtzi.layout/1';
  engine: string; cli: string;
  source: { name: string; type: string; bytes: number; sha256: string; kind?: string; skipped?: unknown[] };
  provenance: { origin: string; trust: 'data'; [k: string]: unknown };
  viewport: { width: number; readingWidth: number | null };
  measure: { kind: string; exact: boolean; font?: Record<string, unknown>; missing?: { count: number; sample: string } };
  solve: { rounds: number; converged: boolean };
  height: number;
  text: string;
  lines: Line[];
  overflow: Overflow[];
  warnings: unknown[];
  stats: { commands: number; lines: number; characters: number };
  commands?: Command[];
}

/** urtzi.snapshot/1 (docs/SNAPSHOT.md). Lines are [start, end, x, y, w, h, text]. */
export interface SnapshotFile {
  schema: 'urtzi.snapshot/1';
  engine: string; cli: string;
  options: { widths: number[]; readingWidth: number; font: string | null };
  entries: {
    file: string; width: number; layout: string; source: string; height: number;
    lines: [number, number, number, number, number, number, string][];
    overflow: (string | number)[][];
    converged: boolean; measure: string;
  }[];
}
export interface ShownLine { start: number; end: number; x: number; y: number; w: number; h: number; text: string }
/** urtzi.check/1. */
export interface CheckResult {
  schema: 'urtzi.check/1';
  snapshot: string; ok: boolean; checked: number; changed: number; updated?: boolean;
  engine: { was: string; now: string };
  results: {
    file: string; width: number; status: 'same' | 'changed' | 'missing'; layout?: string; was?: string;
    sourceChanged?: boolean;
    measure?: { was: string; now: string };
    height?: { was: number; now: number };
    lineCount?: { was: number; now: number };
    diff?: { firstLine: number; from: number | null; changedBefore: number; changedAfter: number; kind: 'moved' | 'rewrapped';
      lines: { line: number; before: ShownLine | null; after: ShownLine | null }[] };
    overflowAdded?: unknown[]; overflowGone?: unknown[];
  }[];
}

export function main(argv: string[]): { json?: unknown; text?: string; pretty?: boolean; exit?: number } | Promise<{ json?: unknown; text?: string; pretty?: boolean }>;
export function snapshot(inputs: string[], options: { widths: number[]; readingWidth: number; font?: string; out?: string }): { written: string; files: number; entries: number };
export function check(snapshotFile?: string, options?: { update?: boolean }): CheckResult;
export function toSvg(commands: Command[], options?: { width?: number; height?: number; images?: Record<string, string>; title?: string }): string;
export const SCHEMA: 'urtzi.layout/1';
export const CLI_VERSION: string;
