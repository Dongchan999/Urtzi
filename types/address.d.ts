// engine/text-address.js — character addresses (docs/ADDRESS.md). require('urtzi/address').

/** A parsed address. file is what stood before "#urtzi://" in a link, or null. */
export interface ParsedAddress { doc: string; start: number; end: number; check: string | null; file: string | null; address: string }
export type ResolveStatus = 'exact' | 'same-text' | 'relocated' | 'unverified' | 'ambiguous' | 'changed' | 'mismatch' | 'out-of-range' | 'approximate' | 'lost';
export interface Resolved {
  sameDocument: boolean;
  status: ResolveStatus;
  start?: number; end?: number; text?: string; address?: string;
  candidates?: { start: number; end: number; address: string; score?: number }[];
  /** When following: how the range was found, and how alike it is (1 = the same). */
  by?: 'quote' | 'context' | 'diff'; score?: number;
  /** lost: the best weak guess, if any. */
  closest?: { start: number; end: number; score: number; text: string };
}
/** The text around a range (32 characters each side by default). */
export interface Context { before: string; after: string }
/** What to follow: a range of the old text, with its quote and context when known. */
export interface FollowTarget { start?: number; end?: number; quote?: string; before?: string; after?: string }
export interface Followed {
  status: 'exact' | 'relocated' | 'ambiguous' | 'approximate' | 'lost';
  start?: number; end?: number; score?: number; by?: 'quote' | 'context' | 'diff';
  candidates?: { start: number; end: number; score: number }[];
  closest?: { start: number; end: number; score: number };
}
export interface ResolveOptions {
  quote?: string; budget?: number;
  /** Follow an edited document: rank copies by context, place edited text (approximate) or say lost. */
  follow?: boolean; before?: string; after?: string;
  /** The old reading text the address was made from. */
  oldPlain?: string;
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
export function resolve(plain: string, docHash: string, address: string | ParsedAddress, options?: ResolveOptions): Resolved | null;
/** True for the statuses whose start/end name text in this document. */
export function found(status: ResolveStatus): boolean;
export function sha256(text: string): string;
export function sha256Pure(text: string): string;
export function context(plain: string, start: number, end: number, n?: number): Context;
/** Find a range in the new text after edits (docs/ADDRESS.md, follow). */
export function follow(plain: string, target: FollowTarget, options?: { oldPlain?: string }): Followed;
/** Map old offsets to new ones; exact is false inside edited text. */
export function diffMap(oldPlain: string, newPlain: string): (offset: number, side?: 'start' | 'end') => { offset: number; exact: boolean };
/** 0..1: edit distance for short texts, bigram overlap for long ones. */
export function similarity(a: string, b: string): number;
/** The JSON bridge Urtzi.exe calls: parse, make, resolve, follow, context. */
export function call(name: 'parse' | 'make' | 'resolve' | 'follow' | 'context', argsJson: string): string;
