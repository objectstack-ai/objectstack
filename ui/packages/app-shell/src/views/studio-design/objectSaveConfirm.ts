// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36511 — what an object's Save would do to data the moment it is
 * live: a published field removed, or a published field given another type.
 * A Save makes the object live at once, so the author is asked first, with the
 * consequence of each change named.
 *
 * The sentences say what becomes of the values: a removed field's column stays
 * in the table and no read serves it, so a field added again under the same API
 * name shows them; a retype leaves stored values that may not fit it. An installed app's object asks
 * the same of its extension (objectstack#45312).
 *
 * Only fields the published object declares count: a field added on this page
 * and removed again, or one only a pending draft holds, has no records yet.
 */

import type { DestructiveChangeIssue } from '@objectstack/spec/api';
import { readFields } from '../metadata-admin/previews/object-fields-io.js';
import { fieldTypeName } from '../metadata-admin/previews/fieldTypeName.js';
import { tFormat } from '../metadata-admin/i18n.js';

function fieldLabelOf(def: Record<string, unknown> | undefined, name: string): string {
  const label = def?.label;
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : name;
}

/** One irreversible change of a published field, and the sentence that names it. */
export interface IrreversibleChange {
  kind: 'removed' | 'retyped';
  field: string;
  text: string;
}

/**
 * Each irreversible change from `stored` (the object as the server
 * holds it for the open buffer) to `next` (the body Save would send), among
 * the fields in `published`. Empty when there is nothing to ask about.
 */
export function irreversibleFieldChanges(
  stored: Record<string, unknown> | null,
  next: Record<string, unknown>,
  published: ReadonlySet<string>,
  locale: string,
): IrreversibleChange[] {
  if (!stored) return [];
  const before = readFields(stored.fields).entries;
  const after = new Map(readFields(next.fields).entries.map((e) => [e.name, e.def as Record<string, unknown>]));
  const changes: IrreversibleChange[] = [];
  for (const { name, def } of before) {
    if (!published.has(name)) continue;
    const was = def as Record<string, unknown>;
    const now = after.get(name);
    if (!now) {
      changes.push({
        kind: 'removed',
        field: name,
        text: tFormat('engine.studio.save.loses.removed', locale, { field: fieldLabelOf(was, name) }),
      });
      continue;
    }
    const from = typeof was.type === 'string' ? was.type : '';
    const to = typeof now.type === 'string' ? now.type : '';
    if (from && to && from !== to) {
      changes.push({
        kind: 'retyped',
        field: name,
        text: tFormat('engine.studio.save.loses.retyped', locale, {
          field: fieldLabelOf(now, name),
          from: fieldTypeName(from, locale),
          to: fieldTypeName(to, locale),
        }),
      });
    }
  }
  return changes;
}

/** The delete dialog's answer per field: the items it named as using the field, `null` when it could not look them up. */
export type ConfirmedRemovals = ReadonlyMap<string, ReadonlyArray<{ type: string; name: string }> | null>;

/**
 * Whether the author already agreed to everything `findings` names, so the
 * save can be sent again without asking a second time: a removal the delete
 * dialog confirmed, a retype this Save asked about, and in both cases nothing
 * the server still shows the field in that the author was not told of.
 */
export function agreedTo(
  findings: readonly DestructiveChangeIssue[],
  agreed: readonly IrreversibleChange[],
  removals: ConfirmedRemovals,
): boolean {
  return findings.length > 0 && findings.every((finding) => {
    const kind = finding.code === 'field_removed' ? 'removed' : finding.code === 'field_type_change' ? 'retyped' : null;
    const field = finding.field;
    if (!kind || !field || !agreed.some((c) => c.kind === kind && c.field === field)) return false;
    const told = kind === 'removed' ? (removals.get(field) ?? []) : [];
    return (finding.stillShownBy ?? []).every((item) => told.some((r) => r.type === item.type && r.name === item.name));
  });
}
