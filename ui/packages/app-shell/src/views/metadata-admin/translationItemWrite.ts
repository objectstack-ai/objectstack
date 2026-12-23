// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one write of a `translation` item that holds the text of one thing in
 * one language: a base field's labels (`inspectors/fieldDisplayTranslation.tsx`,
 * objectstack#39470) and the names of a dashboard or a report
 * (`../itemTextTranslation.ts`, objectstack#43802). It is the rule the design
 * mode's menu set (`layout/designModeMenuSave.ts`, objectstack#36504): the
 * first-write pin, so a draft somebody left pending is refused and said; the
 * publish pinned to the row read; a refused publish discards the draft this
 * write made. The item's other keys are kept.
 *
 * @module
 */

import { stripReadDecorations } from '@objectstack/spec/browser-safe';
import { holdsStoredApp, publishPinAt, type AppMenuSaveDoors } from '../../layout/designModeMenuSave.js';
import { draftReceiptVersion, isDraftVersionConflict, loadDraftPinSchemas } from './draftVersionGuard.js';

/** Whether `value` is a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `text` in the item-name grammar: lower case, `_` for everything else. */
function snake(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
}

/**
 * The `translation` item the text of `owner` in `locale` is written to: one
 * per thing and language, `OWNER_KIND_LOCALE` in the item-name grammar
 * (`crm_opportunity_fields_zh_cn`, `aging_dashboard_zh_cn`), so a save reads
 * and writes the text of one thing in one language and nothing else. A name
 * that would not start with a letter takes `prefix`.
 */
export function translationItemName(owner: string, kind: string, locale: string, prefix: string = kind): string {
  const name = `${snake(owner)}_${kind}_${snake(locale)}`;
  return /^[a-z]/.test(name) ? name : `${prefix}_${name}`;
}

/** A translation item as stored: its effective layer, less what a read adds and what belongs to its package. */
function storedItem(layers: unknown): Record<string, unknown> {
  const read = (layers ?? {}) as { effective?: unknown; code?: unknown };
  const body = stripReadDecorations((read.effective ?? read.code ?? {}) as Record<string, unknown>) as Record<string, unknown>;
  const doc: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) if (!key.startsWith('_')) doc[key] = value;
  return doc;
}

/** The sentences a refused write is said with. */
export interface TranslationItemTexts {
  /** A draft of the item is already pending. */
  readonly pendingDraft: string;
}

/**
 * Write the translation item `name` for `locale` in the package `target` and
 * publish it: `apply` is given the item as stored (`{}` when none is) and
 * answers its next body, or `null` when there is nothing to change, and then
 * nothing is written.
 */
export async function writeTranslationItem(
  write: {
    readonly name: string;
    readonly locale: string;
    readonly apply: (stored: Record<string, unknown>) => Record<string, unknown> | null;
  },
  target: string,
  texts: TranslationItemTexts,
  doors: Pick<AppMenuSaveDoors, 'client'>,
): Promise<void> {
  const { name, locale } = write;
  const layers = await doors.client.layered('translation', name, { packageId: target });
  const next = write.apply(holdsStoredApp(layers) ? storedItem(layers) : {});
  if (next === null) return;
  const body = { ...next, name, locale };
  const pin = publishPinAt(await loadDraftPinSchemas(), layers);
  let draftVersion: string | undefined;
  try {
    draftVersion = draftReceiptVersion(
      await doors.client.save('translation', name, body, { mode: 'draft', packageId: target, ifNoneMatch: '*' }),
    );
  } catch (err) {
    if (isDraftVersionConflict(err)) throw Object.assign(new Error(texts.pendingDraft), { cause: err });
    throw err;
  }
  try {
    await doors.client.publish('translation', name, {
      packageId: target,
      ...(pin ?? {}),
      ...(draftVersion ? { draftVersion } : {}),
    });
  } catch (err) {
    try {
      await doors.client.reset('translation', name, {
        state: 'draft',
        packageId: target,
        ...(draftVersion ? { ifMatch: draftVersion } : {}),
      });
    } catch (discardErr) {
      if (draftVersion && isDraftVersionConflict(discardErr)) {
        throw Object.assign(new Error(texts.pendingDraft), { cause: err });
      }
      console.error('[translation] a refused publish left the translation draft pending:', discardErr);
    }
    throw err;
  }
}
