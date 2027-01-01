// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the caller of a write is told when an `after*` hook's change to
 * `ctx.result` cannot be carried back: whether the write is stored.
 *
 * The caller gets an error either way. Where the write's unit rolls back, that
 * is the whole story. Where nothing can take the write back, the record is there
 * and a caller who sends the write again makes it twice, so the error says so.
 * When it says it, and in which words, is one function for this refusal and for
 * the engine's own (`sayStoredWrite`, `@objectstack/objectql`). This module finds
 * what only the runner has: the caller's language and the object's label in it.
 *
 * An error that says so is marked as well (`stored-write-mark.ts`), so that the
 * engine finishes the stored write before the error leaves.
 */

import { sayStoredWrite } from '@objectstack/objectql';
import { itemOwnerPackageId, readItemTranslation } from '@objectstack/spec/system';
import { readerText, readerTextLocale } from '@objectstack/types';
import { type HookRefusalI18nService, type HookRefusalI18nSource } from './hook-refusal-catalogue.js';
import { markStoredWriteRefusal } from './stored-write-mark.js';

interface StoredWriteContext {
  event?: unknown;
  object?: unknown;
  transaction?: unknown;
  session?: { locale?: unknown };
}

/** Say on `err` that the write `engineCtx` belongs to is stored, where that is so. */
export function sayWriteIsStored(
  err: Error,
  engineCtx: StoredWriteContext,
  opts: { ql: unknown; i18n?: HookRefusalI18nSource },
): void {
  const said = sayStoredWrite(err, opts.ql, engineCtx, () => {
    const locale = typeof engineCtx.session?.locale === 'string' ? engineCtx.session.locale : undefined;
    let service: HookRefusalI18nService | undefined;
    try {
      service = opts.i18n?.();
    } catch {
      service = undefined;
    }
    return {
      locale,
      translate: service && ((key: string, l: string) => readerText(service, key, l)),
      label: objectLabel(opts.ql, String(engineCtx.object), locale, service),
    };
  });
  if (said) markStoredWriteRefusal(err, engineCtx);
}

/** The object's label in `locale`, else the one it declares. Never its API name, which no user knows. */
function objectLabel(ql: unknown, object: string, locale: string | undefined, service: HookRefusalI18nService | undefined): string | undefined {
  try {
    const schema = (ql as { getSchema?: (name: string) => { label?: unknown } | undefined } | undefined)?.getSchema?.(object);
    const key = `objects.${object}.label`;
    const translated = locale && service
      ? readItemTranslation(service, key, readerTextLocale(service, key, locale, itemOwnerPackageId(schema)), undefined)
      : undefined;
    const label = translated ?? schema?.label;
    return typeof label === 'string' && label.trim() !== '' ? label.trim() : undefined;
  } catch {
    return undefined;
  }
}
