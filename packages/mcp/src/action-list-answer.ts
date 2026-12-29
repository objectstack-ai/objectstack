// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What MCP `list_actions` answers: one short row per action when it is asked
 * with no arguments, and the full rows of the actions a call names.
 *
 * An agent reads the whole list once, to choose. It then reads one row whole,
 * to call it. A client holds only so much of one tool answer in the
 * conversation, and moves or cuts the rest, so the list stays small and nothing
 * is dropped from it: every action the caller may see has its row, and every
 * member left off a short row is on the full one.
 *
 * Which rows a caller sees is decided before this file (the bridge's listing
 * and the tool's `sys_*` filter). Nothing here hides or adds one.
 */

import type { McpActionSummary } from './mcp-http-tools.js';

/** One action as `list_actions` lists it when it is asked for no action by name. */
export interface McpActionShortRow {
  name: string;
  objectName?: string;
  namespace?: string;
  /** Only on a row whose name another row has too: what to pass as `actionName` then. */
  face?: string;
  /** The author's text; on a platform (`sys_*`) row a long one is cut and ends in {@link CUT_MARK}. */
  description?: string;
  /** Present only when true. */
  requiresRecord?: true;
  /** Present only when true. */
  requiresConfirmation?: true;
  /** The names alone; the full row says what each one takes. */
  params?: string[];
  /** The code alone; the full row says why. */
  unavailable?: { code: string };
}

/** Ends a description that goes on in the full row. */
export const CUT_MARK = ' …';

/**
 * The most characters a platform action's description keeps on a short row. An
 * app author's description is never cut. The platform's are in every app's
 * list, most of its bytes, and what they say past the first sentences is what
 * to know before calling, which is read on the full row.
 */
const PLATFORM_DESCRIPTION_CHARS = 200;

/** Said on every short list: how to read it, and how to get the rest. */
export const SHORT_LIST_NOTE =
  'Short rows. requiresRecord and requiresConfirmation are listed only when true. Before run_action, call '
  + 'list_actions with the row\'s name as actionName (and its objectName) for the full row: param types, '
  + 'displayOnlyConditions, unavailable.reason, and the rest of a description that ends in …';

function isPlatformRow(row: McpActionSummary): boolean {
  return row.objectName !== undefined && /^sys_/i.test(row.objectName);
}

/** The app's own actions first, then the platform's, each in the order they came. */
export function appActionsFirst(rows: readonly McpActionSummary[]): McpActionSummary[] {
  return [...rows.filter((r) => !isPlatformRow(r)), ...rows.filter(isPlatformRow)];
}

/** `text` whole when it is short enough, else up to its last whole sentence (or word) within the limit, marked. */
function cutDescription(text: string): string {
  const chars = [...text];
  if (chars.length <= PLATFORM_DESCRIPTION_CHARS) return text;
  const head = chars.slice(0, PLATFORM_DESCRIPTION_CHARS).join('');
  const kept = /^.*(?:[.!?](?=\s+\p{Lu})|[。！？])/su.exec(head)?.[0] ?? /^.*(?=\s)/su.exec(head)?.[0] ?? head;
  return kept.trimEnd() + CUT_MARK;
}

/** One short row per full row, in order. `rows` carry no face that two of them derive. */
export function shortActionRows(rows: readonly McpActionSummary[]): McpActionShortRow[] {
  const holders = new Map<string, number>();
  for (const row of rows) holders.set(row.name, (holders.get(row.name) ?? 0) + 1);
  return rows.map((row) => ({
    name: row.name,
    ...(row.objectName !== undefined ? { objectName: row.objectName } : {}),
    ...(row.namespace !== undefined ? { namespace: row.namespace } : {}),
    ...(row.face !== undefined && holders.get(row.name)! > 1 ? { face: row.face } : {}),
    ...(row.description !== undefined || row.label !== undefined
      ? { description: isPlatformRow(row) ? cutDescription(row.description ?? row.label!) : row.description ?? row.label }
      : {}),
    ...(row.requiresRecord ? { requiresRecord: true as const } : {}),
    ...(row.requiresConfirmation ? { requiresConfirmation: true as const } : {}),
    ...(row.params && row.params.length > 0 ? { params: row.params.map((p) => p.name) } : {}),
    ...(row.unavailable ? { unavailable: { code: row.unavailable.code } } : {}),
  }));
}

/** The address of a request for full rows: any of the three names `run_action` takes. */
export interface ActionRowRequest {
  name?: string;
  objectName?: string;
  namespace?: string;
}

/** The object-less key a listed row carries as its `objectName` (and its `*` spelling). */
function isObjectLess(row: McpActionSummary): boolean {
  return row.objectName === undefined || row.objectName === 'global' || row.objectName === '*';
}

/**
 * The indexes of the rows a request names. Inside a namespace an `objectName`
 * no row of it carries falls back to the namespace's object-less action of that
 * name, because `run_action` runs that one for the same address.
 */
export function rowsNamed(rows: readonly McpActionSummary[], ask: ActionRowRequest): number[] {
  const all = rows.map((_, i) => i).filter((i) =>
    (ask.name === undefined || rows[i].name === ask.name)
    && (ask.namespace === undefined || rows[i].namespace === ask.namespace));
  if (ask.objectName === undefined) return all;
  const bound = all.filter((i) => rows[i].objectName === ask.objectName);
  if (bound.length > 0 || ask.name === undefined || ask.namespace === undefined) return bound;
  return all.filter((i) => isObjectLess(rows[i]));
}
