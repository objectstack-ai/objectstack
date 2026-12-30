// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6] What one version of a document says and another does not, in
 * words: for a person who has to put two of them together.
 */

import { isOrderedMap, sameValue } from './documents.js';

type Path = ReadonlyArray<string | number>;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The most text of a value a line carries. */
const LONGEST = 60;

/**
 * A line for each value that `after` changes, adds, takes away or puts
 * elsewhere, by its place in the file. `whole` cuts no value and counts no
 * list, and says what a removed value was: for a reader who decides by the line.
 */
export function differencesOf(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined, { whole = false } = {}): string[] {
  const textOf = whole ? (value: unknown): string => JSON.stringify(value) ?? 'nothing' : shortTextOf;
  const out: string[] = [];
  walk(before ?? {}, after ?? {}, []);
  return out;

  function walk(was: unknown, is: unknown, path: Path): void {
    if (!isRecord(was) || !isRecord(is)) {
      if (Array.isArray(was) && Array.isArray(is) && was.length === is.length && [...was, ...is].every(isRecord)) was.forEach((el, i) => walk(el, is[i], [...path, i]));
      else if (!sameValue(was, is)) {
        const [from, to] = [textOf(was), textOf(is)];
        out.push(`${placeOf(path)}: ${from === to ? 'changed' : `${from}, now ${to}`}`);
      }
      return;
    }
    const kept = Object.keys(was).filter((key) => key in is);
    for (const key of kept) walk(was[key], is[key], [...path, key]);
    for (const key of Object.keys(was)) if (!(key in is)) out.push(`${placeOf([...path, key])}: removed${whole ? `, was ${textOf(was[key])}` : ''}`);
    for (const key of Object.keys(is)) if (!(key in was)) out.push(`${placeOf([...path, key])}: added, ${textOf(is[key])}`);
    if (isOrderedMap(path) && Object.keys(is).filter((key) => key in was).join('\n') !== kept.join('\n')) {
      out.push(`${placeOf(path)}: now in the order ${Object.keys(is).join(', ')}`);
    }
  }
}

const placeOf = (path: Path): string => `\`${path.join('.')}\``;

function shortTextOf(value: unknown): string {
  if (Array.isArray(value) && value.some(isRecord)) return `a list of ${value.length}`;
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
}
