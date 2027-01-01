// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an object save would do to stored data, in the author's words: one
 * sentence per finding of the save door's `409 DESTRUCTIVE_CHANGE`.
 *
 * The finding's `message` is written for a developer (API names, shell
 * commands, ADR vocabulary), so the sentence is made here from the finding's
 * `code` and `field` and the two bodies the page holds, never from the prose.
 * The prose stays available behind "Developer details". A code this table does
 * not know reads as the general sentence.
 */

import type { DestructiveChangeIssue } from '@objectstack/spec/api';
import { readFields } from '../metadata-admin/previews/object-fields-io.js';
import { fieldTypeName } from '../metadata-admin/previews/fieldTypeName.js';
import { t, tFormat } from '../metadata-admin/i18n.js';

type Body = Record<string, unknown> | null;

const KEYS: Readonly<Record<string, string>> = {
  field_removed: 'engine.studio.save.loses.removed',
  field_type_change: 'engine.studio.save.loses.retyped',
  field_required_no_default: 'engine.studio.save.loses.required',
  currency_mode_to_record: 'engine.studio.save.loses.currencyPerRecord',
  currency_field_repointed: 'engine.studio.save.loses.currencyField',
  home_amount_rate_source_changed: 'engine.studio.save.loses.rateSource',
  unit_mode_to_record: 'engine.studio.save.loses.unitPerRecord',
  unit_code_field_declared: 'engine.studio.save.loses.unitField',
  unique_over_duplicates: 'engine.studio.save.loses.unique',
};

const IN_OBJECT = 'designer.field.remove.inObject';

/** The item kinds a finding names, by metadata type, in the words the delete dialog uses. */
const ITEM_KEYS: Readonly<Record<string, string>> = {
  view: 'designer.field.remove.inView',
  dataset: 'designer.field.remove.inDataset',
  dashboard: 'designer.field.remove.inDashboard',
  page: 'designer.field.remove.inPage',
  flow: 'designer.field.remove.inFlow',
  report: 'designer.field.remove.inReport',
  form: 'designer.field.remove.inForm',
};

function defOf(body: Body, name: string): Record<string, unknown> | undefined {
  return readFields(body?.fields).entries.find((e) => e.name === name)?.def as Record<string, unknown> | undefined;
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** One finding as a sentence. `stored` is the object before the save, `sent` the body it carried. */
export function destructiveChangeText(finding: DestructiveChangeIssue, stored: Body, sent: Body, locale: string): string {
  const name = finding.field;
  if (!name) {
    // A unique index over several fields names none of them.
    return t(finding.code === 'unique_over_duplicates' ? 'engine.studio.save.loses.uniqueIndex' : 'engine.studio.save.loses.otherObject', locale);
  }
  const was = defOf(stored, name);
  const now = defOf(sent, name);
  const from = textOf(was?.type);
  const to = textOf(now?.type);
  const known = KEYS[finding.code];
  const key = known && (finding.code !== 'field_type_change' || (from && to)) ? known : 'engine.studio.save.loses.other';
  const sentence = tFormat(key, locale, {
    field: textOf(now?.label) || textOf(was?.label) || name,
    from: from && fieldTypeName(from, locale),
    to: to && fieldTypeName(to, locale),
  });
  const ownName = textOf(sent?.name);
  const ownTitle = textOf(sent?.label);
  const items = [...new Set((finding.stillShownBy ?? []).map(({ type, name: itemName }) => {
    // The object being saved is named by its label; every other item by its name.
    const object = type === 'object' && itemName === ownName && ownTitle ? ownTitle : itemName;
    return tFormat(ITEM_KEYS[type] ?? IN_OBJECT, locale, { name: itemName, object });
  }))];
  if (items.length === 0) return sentence;
  const separator = t('engine.studio.save.itemSeparator', locale);
  return `${sentence} ${tFormat('engine.studio.save.loses.stillUsedBy', locale, { items: items.join(separator) })}`;
}
