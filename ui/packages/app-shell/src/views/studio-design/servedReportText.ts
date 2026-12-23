// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The served (current-language) text of a report's name and description, and
 * of those of a joined report's blocks,
 * paired with the published layer it was translated from — the report's half
 * of `servedDashboardText.ts`, read by the report inspector's Name box
 * (`servedLabel.ts`).
 *
 * The runtime report page and the Studio both edit a report through its
 * authored buffer, which the server does not translate; the `/meta` report
 * list the console's metadata store holds is translated for this session's
 * language (`translateReport`). A host that holds both provides them through
 * {@link ServedReportTextContext}; outside a provider the inspector reads the
 * buffer alone, as it always has. Internal to app-shell.
 */

import * as React from 'react';
import { shownLabel, writtenLabel, type ServedLabelPair } from '../metadata-admin/inspectors/servedLabel.js';
import { isLabel } from './servedNavText.js';

/** The served text of one report's translatable slots. */
export interface ServedReportText {
  label?: ServedLabelPair;
  description?: ServedLabelPair;
  /** The same two of each block of a joined report, by block `name`; absent with no block served. */
  blocks?: ReadonlyMap<string, ServedTexts>;
}

/** A name and a description, each paired with its served text. */
export interface ServedTexts {
  label?: ServedLabelPair;
  description?: ServedLabelPair;
}

const SLOTS = ['label', 'description'] as const;
type TextSlot = (typeof SLOTS)[number];

function pairedTexts(authored: Record<string, unknown>, served: Record<string, unknown>, routed: boolean): ServedTexts {
  const out: ServedTexts = {};
  for (const slot of SLOTS) {
    const s = served[slot];
    const a = authored[slot];
    if (isLabel(s)) out[slot] = { authored: isLabel(a) ? a : undefined, served: s, ...(routed ? { routed } : {}) };
  }
  return out;
}

/** The blocks of a joined report by `name`, the first of a repeated one. */
function blocksByName(report: Record<string, unknown>): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(report.blocks)) return out;
  for (const block of report.blocks as Array<Record<string, unknown> | null>) {
    if (block && typeof block.name === 'string' && !out.has(block.name)) out.set(block.name, block);
  }
  return out;
}

/**
 * Pair the served report (`served`, a row of the `/meta` report list) with the
 * published layer it was translated from (`published`). `null` when either is
 * missing or the two are not the same report. `routed`: the Save writes an
 * edit as a translation ({@link ServedLabelPair.routed}).
 */
export function servedReportTextOf(
  published: Record<string, unknown> | null | undefined,
  served: Record<string, unknown> | null | undefined,
  { routed = false }: { routed?: boolean } = {},
): ServedReportText | null {
  if (!published || !served) return null;
  if (typeof published.name !== 'string' || published.name !== served.name) return null;
  const authored = blocksByName(published);
  const blocks = new Map<string, ServedTexts>();
  for (const [name, block] of blocksByName(served)) {
    const was = authored.get(name);
    if (was) blocks.set(name, pairedTexts(was, block, routed));
  }
  return { ...pairedTexts(published, served, routed), ...(blocks.size > 0 ? { blocks } : {}) };
}

/** `node` with its texts as the readers of `language` see them. */
function shownTexts(node: Record<string, unknown>, texts: ServedTexts | undefined, language: string, slots: readonly TextSlot[] = SLOTS) {
  const next = { ...node };
  for (const slot of slots) if (slot in node || texts?.[slot]) next[slot] = shownLabel(node[slot], texts?.[slot], language);
  return next;
}

/**
 * `row`, the form's answer to `stored` as {@link shownTexts} showed it, with a
 * text left as it was shown put back to the stored one and an edited one
 * written in `language`.
 */
function writtenTexts(
  row: Record<string, unknown>,
  stored: Record<string, unknown>,
  texts: ServedTexts | undefined,
  language: string,
  slots: readonly TextSlot[] = SLOTS,
) {
  const shown = shownTexts(stored, texts, language, slots);
  const next = { ...row };
  for (const slot of slots) {
    const typed = typeof row[slot] === 'string' ? row[slot] : '';
    const value = typed === (shown[slot] ?? '') ? stored[slot] : writtenLabel(stored[slot], texts?.[slot], language, typed, undefined);
    if (value === undefined) delete next[slot];
    else next[slot] = value;
  }
  return next;
}

const isBlock = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const nameOf = (block: unknown): unknown => (isBlock(block) ? block.name : undefined);

/**
 * The report a form that draws its texts as they are is handed: the
 * description, and the name and description of each block of a joined report,
 * in the text the readers of `language` see. For a report whose Save writes an
 * edit as a translation; {@link writtenReportTexts} takes the form's patch back.
 */
export function shownReportTexts(report: Record<string, unknown>, served: ServedReportText | null, language: string): Record<string, unknown> {
  const shown = shownTexts(report, served ?? undefined, language, ['description']);
  if (!Array.isArray(report.blocks)) return shown;
  const blocks = report.blocks.map((block: unknown) =>
    isBlock(block) ? shownTexts(block, served?.blocks?.get(block.name as string), language) : block,
  );
  return { ...shown, blocks };
}

/**
 * `patch`, edited on what {@link shownReportTexts} made of `report`, as it is
 * to be staged. A block is paired with the one it was shown from by `name`, or
 * by its place where only that name changed; one the form added has none and is
 * kept as typed.
 */
export function writtenReportTexts(
  report: Record<string, unknown>,
  patch: Record<string, unknown>,
  served: ServedReportText | null,
  language: string,
): Record<string, unknown> {
  let out = patch;
  if ('description' in patch) {
    // Kept as a key even when removed: a patch drops a property by naming it.
    out = { ...patch, description: writtenTexts(patch, report, served ?? undefined, language, ['description']).description };
  }
  const { blocks } = patch;
  if (!Array.isArray(blocks) || !Array.isArray(report.blocks)) return out;
  const stored: readonly unknown[] = report.blocks;
  const rows = blocks.map((row: unknown, at) => {
    if (!isBlock(row)) return row;
    const renamed = blocks.length === stored.length && !blocks.some((other) => nameOf(other) === nameOf(stored[at]));
    const from = stored.find((block) => typeof row.name === 'string' && nameOf(block) === row.name) ?? (renamed ? stored[at] : undefined);
    return isBlock(from) ? writtenTexts(row, from, served?.blocks?.get(from.name as string), language) : row;
  });
  return { ...out, blocks: rows };
}

/** `null` (the default) is "no served text": the inspector reads the buffer alone. */
export const ServedReportTextContext = React.createContext<ServedReportText | null>(null);

/** The served report text the nearest host provides, or `null`. */
export function useServedReportText(): ServedReportText | null {
  return React.useContext(ServedReportTextContext);
}
