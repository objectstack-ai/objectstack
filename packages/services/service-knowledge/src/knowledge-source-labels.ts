// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A knowledge source's name as Setup's sync-state list shows it to one reader
 * (#47437).
 *
 * `sys_knowledge_sync_state.source_label` stores the label its author wrote,
 * one row for every reader of the deployment. A package translates that label
 * under `knowledgeSources.<name>.label`, which `GET /meta/knowledge_source`
 * overlays through the spec's `translateKnowledgeSource`; this is the same
 * overlay for the stored copy, at read time and in the reader's language
 * (`session.locale`). Nothing stored changes, so a sort or a search by the
 * column still goes by the author's text.
 *
 * A system read keeps the stored label: the service compares it with the
 * source's own to keep the row up to date. With no locale, no `i18n` service,
 * one that throws, or a source this node does not hold, the stored label
 * stands: a missing translation costs the language, never the read. It stands
 * too when two packages' sources share one name: the bundles are one per
 * locale and keyed by the bare name, so the key cannot say whose label it
 * translates (as for a queue, plugin-approvals' `declaredByOnePackage`).
 */

import type { II18nService } from '@objectstack/spec/contracts';
import {
  itemTranslateOptions,
  resolveBundleLocale,
  translateKnowledgeSource,
  type TranslationBundle,
} from '@objectstack/spec/system';
import type { KnowledgeService, KnowledgeSourceDescription } from './knowledge-service.js';
import { knowledgeServiceHost } from './knowledge-service-host.js';
import { describeIndexedSource } from './knowledge-service-sources.js';
import { KNOWLEDGE_SYNC_STATE_OBJECT } from './knowledge-sync-state.js';

/** The hook registry's package id for this hook (unbound by it at teardown). */
export const SOURCE_LABEL_HOOK_PACKAGE = 'service-knowledge:source-labels';

/** The engine slice the hook binds through: `ObjectQL`'s hook registry. */
export interface SourceLabelHookEngine {
  registerHook(
    event: string,
    handler: (context: unknown) => Promise<void> | void,
    options?: { object?: string; packageId?: string },
  ): void;
  unregisterHooksByPackage?(packageId: string): number;
}

/** The source held under an index key, the id of its sync-state row. */
export type IndexedSourceLookup = (key: string) => KnowledgeSourceDescription | undefined;

/** {@link IndexedSourceLookup} over the sources `service` holds, a name held twice answering `undefined`. */
export function indexedSourcesOf(service: KnowledgeService): IndexedSourceLookup {
  return (key) => {
    const held = describeIndexedSource.call(knowledgeServiceHost.of(service), key);
    if (!held) return undefined;
    const sharesName = service.describeSources().filter((other) => other.source.name === held.source.name).length > 1;
    return sharesName ? undefined : held;
  };
}

type Row = Record<string, unknown>;
type I18n = Partial<II18nService>;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `row` with its `source_label` in the reader's language, or `row` itself. */
function localizedRow(row: unknown, sourceAt: IndexedSourceLookup, i18n: I18n, bundle: TranslationBundle, locale: string): unknown {
  if (!isRow(row) || typeof row.source_label !== 'string' || typeof row.id !== 'string') return row;
  const held = sourceAt(row.id);
  if (!held) return row;
  const doc = { name: held.source.name, label: row.source_label };
  const { label } = translateKnowledgeSource(doc, bundle, itemTranslateOptions(i18n, locale, held.packageId));
  return label === row.source_label ? row : { ...row, source_label: label };
}

/**
 * Bind the overlay on every read of `sys_knowledge_sync_state`. `i18n` is
 * asked per read, so the order the plugins start in is free. Answers whether
 * the engine takes hooks.
 */
export function bindSourceLabelHook(
  engine: SourceLabelHookEngine | undefined,
  sourceAt: IndexedSourceLookup,
  i18n: () => I18n | undefined,
): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  engine.unregisterHooksByPackage?.(SOURCE_LABEL_HOOK_PACKAGE);
  const overlay = (context: unknown): void => {
    const ctx = context as { result?: unknown; session?: { isSystem?: boolean; locale?: string } };
    const requested = ctx.session?.locale;
    if (ctx.session?.isSystem === true || !requested || !ctx.result) return;
    try {
      const held = i18n();
      if (typeof held?.getLocales !== 'function' || typeof held.getTranslations !== 'function') return;
      const bundle: Record<string, unknown> = {};
      for (const code of held.getLocales()) {
        const data = held.getTranslations(code);
        if (isRow(data)) bundle[code] = data;
      }
      const translations = bundle as TranslationBundle;
      const locale = resolveBundleLocale(translations, requested) ?? requested;
      const localize = (row: unknown) => localizedRow(row, sourceAt, held, translations, locale);
      ctx.result = Array.isArray(ctx.result) ? ctx.result.map(localize) : localize(ctx.result);
    } catch {
      // The stored label stands (module doc).
    }
  };
  engine.registerHook('afterFind', overlay, { object: KNOWLEDGE_SYNC_STATE_OBJECT, packageId: SOURCE_LABEL_HOOK_PACKAGE });
  return true;
}
