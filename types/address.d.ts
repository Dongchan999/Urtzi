// engine/text-address.js — character addresses (docs/ADDRESS.md). require('urtzi/address').

/** A parsed address. file is what stood before "#urtzi://" in a link, or null. */
export interface ParsedAddress { doc: string; start: number; end: number; check: string | null; file: string | null; address: string }
export type ResolveStatus = 'exact' | 'same-text' | 'relocated' | 'unverified' | 'ambiguous' | 'changed' | 'mismatch' | 'out-of-range';
export interface Resolved {
  sameDocument: boolean;
  status: ResolveStatus;
  start?: number; end?: number; text?: string; address?: string;
  candidates?: { start: number; end: number; address: string }[];
}

export const ADDRESS: RegExp;
export const RELOCATE_BUDGET: number;
/** A bare address or a link (<file>#urtzi://…); null when it is neither. */
export function parse(text: string): ParsedAddress | null;
/** Why parse refused (an English sentence for errors). */
export function problem(text: string): string;
/** docHash: the file's SHA-256 in hex (the first 16 are kept). plain: the engine's reading text. */
export function make(docHash: string, plain: string, start: number, end: number): string;
export function link(file: string | null, address: string): string;
/** First 8 hex of the SHA-256 of plain.slice(start, end) as UTF-8. */
export function check(plain: string, start: number, end: number): string;
/** null when the address cannot be read. */
export function resolve(plain: string, docHash: string, address: string | ParsedAddress, options?: { quote?: string; budget?: number }): Resolved | null;
/** True for the statuses whose start/end name text in this document. */
export function found(status: ResolveStatus): boolean;
export function sha256(text: string): string;
export function sha256Pure(text: string): string;
/** The JSON bridge Urtzi.exe calls: parse, make, resolve. */
export function call(name: 'parse' | 'make' | 'resolve', argsJson: string): string;
