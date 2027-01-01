// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] An environment does not keep every body as it was sent.
 *
 * It keeps an action, on its own or in an object's `actions`, as its schema's
 * parse: each default filled in, `requiresFeature` turned into the `visible` it
 * stands for. It spells a filter's `operator` its own way in every type, and a
 * list view's other values too (`protocol-save.ts` of
 * `@objectstack/metadata-protocol`). It adds a `requires` to an HTML page, the
 * list of plugins that its code needs, worked out from the code at each save
 * (ADR-0080 §5). None of that is a change somebody made. So
 * two bodies are the same when the schema of their type reads the same out of
 * both, and what comes back is said in the words that the file has for it.
 */

import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import type { SyncedType } from './synced-types.js';

type Value = Record<string, unknown>;

const isRecord = (v: unknown): v is Value => v !== null && typeof v === 'object' && !Array.isArray(v);
const sortedKeys = (_key: string, v: unknown): unknown => (isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);

/** A value as text, which is the same for the same value, whatever order its keys are written in. */
export const valueText = (value: unknown): string | undefined => JSON.stringify(value, sortedKeys);

/** Whether two values are the same, whatever order their keys are written in. */
export const sameValue = (a: unknown, b: unknown): boolean => valueText(a) === valueText(b);

/** The maps whose order people see: an object's fields, and the list views of an object. */
export const ORDERED = new Set(['fields', 'listViews']);

const withoutRequires = ({ requires: _, ...page }: Value): Value => page;

/** What the schema of a type reads out of a body: the same for the body a file has and for what an environment makes of it. */
export function readAs(type: SyncedType, body: Value): Value {
  if (type === 'page' && 'requires' in body) return readAs(type, withoutRequires(body));
  // A language is an item whose file holds the value alone.
  const parsed = type === 'translation' ? undefined : getMetadataTypeSchema(type)?.safeParse(body);
  // What does not parse is for the check of the files, or for the server, to refuse.
  return parsed?.success ? JSON.parse(JSON.stringify(parsed.data)) as Value : body;
}

/**
 * A stored body in the words of the file that `written` is read from: what the
 * file says already stays as the file says it, and a default that the file
 * leaves out stays out. Always means the same as `stored`.
 */
export function inWordsOf(type: SyncedType, stored: Value, written: Value | undefined): Value {
  // A list in the file would stop the next push as soon as the page's code needs another plugin.
  if (type === 'page' && 'requires' in stored && !(written && 'requires' in written)) return inWordsOf(type, withoutRequires(stored), written);
  if (!written) return stored;
  const [here, there] = [readAs(type, written), readAs(type, stored)];
  // Sugar is a key that the schema consumes. It stays while what it stands for does.
  return [true, false].map((sugar) => said({ written, here, there, stored }, sugar, true) as Value)
    .find((value) => sameValue(readAs(type, value), there)) ?? stored;
}

/** The two sides of a place, each as it was given and as it was read. */
interface Place { written: unknown; here: unknown; there: unknown; stored: unknown }

/** `stored`, with each part that reads as in the file written the way the file has it. `whole` is a map whose order counts. */
function said({ written, here, there, stored }: Place, sugar: boolean, whole = false): unknown {
  const consumed = (key: string): boolean => !isRecord(here) || !(key in here);
  if (!whole && sameValue(here, there) && (sugar || !isRecord(written) || !Object.keys(written).some(consumed))) return written;
  if (Array.isArray(written) && Array.isArray(here) && Array.isArray(there) && Array.isArray(stored)) {
    return stored.map((el, i) => (i < written.length ? said({ written: written[i], here: here[i], there: there[i], stored: el }, sugar) : el));
  }
  if (!isRecord(written) || !isRecord(here) || !isRecord(there) || !isRecord(stored)) return stored;
  const same = (key: string): boolean => key in here && key in there && sameValue(here[key], there[key]);
  const out: Value = {};
  for (const [key, value] of Object.entries(stored)) {
    if (key in written && key in here && key in there) out[key] = said({ written: written[key], here: here[key], there: there[key], stored: value }, sugar, ORDERED.has(key));
    else if (key in written || !same(key)) out[key] = value;
  }
  for (const key of Object.keys(written)) if (!(key in stored) && (same(key) || (sugar && consumed(key)))) out[key] = written[key];
  return out;
}
