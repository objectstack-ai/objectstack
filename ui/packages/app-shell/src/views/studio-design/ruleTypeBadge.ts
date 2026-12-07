// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The word a validation rule's list card shows for the rule's type.
 *
 * The rule editor's type picker words each type as `name — what it does`
 * (`条件——条件为真时拒绝保存`). The card's badge is the same type, so it shows
 * the same name: the picker row's head, read from the same key. The card used
 * to print the stored value itself (`script`), which is a spec literal and
 * means nothing to the admin reading the list.
 *
 * A type the picker does not offer keeps its raw value, so an unknown type is
 * still visible rather than hidden behind a guess.
 */

import { t } from '../metadata-admin/i18n.js';

/** One picker row: the stored type and the key of its `name — what it does` label. */
export interface RuleTypeRow {
  value: string;
  labelKey: string;
}

/** The name before the picker row's dash, or `undefined` when there is none. */
function labelHead(label: string): string | undefined {
  const head = label.split(/\s*—+\s*/)[0]?.trim();
  return head ? head : undefined;
}

/** The badge text for `type`, in `locale`: the picker row's name, else the raw value. */
export function ruleTypeBadgeLabel(
  type: string,
  rows: ReadonlyArray<RuleTypeRow>,
  locale: string | undefined,
): string {
  const row = rows.find((r) => r.value === type);
  if (!row) return type;
  return labelHead(t(row.labelKey, locale)) ?? type;
}
