// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whom a declared sharing rule shares with, as its list says it: the kind and the
 * value as declared, and in words that a rule by position reaches its people only
 * within the record's company (objectstack#46271).
 */

import { t, useMetadataLocale } from './i18n.js';

export function SharedWithCell({ value }: { value: unknown }) {
  const locale = useMetadataLocale();
  if (!value || typeof value !== 'object') return <>—</>;
  const v = value as { type?: unknown; value?: unknown; withinRecordCompany?: unknown };
  const within = v.withinRecordCompany === true ? ` (${t('engine.sharingRule.withinCompany', locale)})` : '';
  return <>{`${String(v.type ?? '')}: ${String(v.value ?? '')}${within}`}</>;
}
