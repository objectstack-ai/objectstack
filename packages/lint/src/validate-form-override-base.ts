// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7-b, #37112] A `form` override whose base ships no form of its
 * name, in either type.
 *
 * The major's source conversion (`view-forms-to-form-items`) moves every item
 * that declares `overrides` to `forms[]` whatever its body: it cannot read the
 * base package, and a link-less override over a linked base form is what keeps
 * that address closed (D6 rule 11). That puts a record form's override among
 * the `form` items for a time, past ruling item 3. `os validate`, which sees
 * both packages, refuses the one whose base ships no form of that name — an
 * error, the grade the override write gate gives a declaration of an item its
 * base does not ship (`declared_package_ships_no_such_item`).
 *
 * **"Ships" is read over both types, through the projection.** A base ships
 * a form when one of its `forms:` items carries the name, or when one of its
 * `views:` bodies projects a form of the name (`projectViewForms`, D5: a
 * container's `form`, a `formViews` entry, a `viewKind: 'form'` item). So an
 * override of a base that still authors the old shape passes, as the publish
 * door admits it (`overrideWriteVerdict`'s D7-b leg).
 *
 * ⛔ Not a judge of its own. The verdict is the override write gate's
 * (`judgeOverrideWrite`, `@objectstack/metadata-protocol`), the one the publish
 * doors ask; `os validate` reaches it through its walk
 * (`packages/cli/src/utils/override-declarations.ts`), which reads a base's
 * shipped forms here ({@link shippedFormNames}) — the door's D7-b leg, spelled
 * for an artifact. This module owns that reading and D7-b's remedy
 * ({@link formOverrideBaseRemedy}), worded once: remove the item — a record
 * form's layout belongs to the object's `fieldGroups`, and no address depends
 * on an override of a form the base does not ship — or correct the name.
 * When the gate refuses a `form` override at
 * {@link FORM_OVERRIDE_BASE_RULE_GRADE}, the walk's row carries this rule id
 * and the remedy beside the door's verbatim `message`, and `os validate`'s
 * text face prints the remedy and `rule: form-override-base-ships-no-form`
 * (with its `os explain` pointer) in place of the gate's generic exit, which
 * would keep the override as the pair's own `form` item.
 */

import { projectViewForms } from '@objectstack/spec/ui';
import { collectionEntries } from './collection-entries.js';

export const FORM_OVERRIDE_BASE_SHIPS_NO_FORM = 'form-override-base-ships-no-form';

/** The grade the override write gate gives the same refusal (ADR-0146 D2). */
export const FORM_OVERRIDE_BASE_RULE_GRADE = 'declared_package_ships_no_such_item';

type AnyRec = Record<string, unknown>;

const strName = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/**
 * Every form name one package body ships, in either type: its `forms:` items
 * and every form its `views:` bodies project (ADR-0159 D5). The override
 * gate's `os validate` walk (`packages/cli/src/utils/override-declarations.ts`)
 * reads it as the shippers of a `form` override, as the publish door reads the
 * base's `view` artifacts through the same projection.
 */
export function shippedFormNames(body: AnyRec): Set<string> {
  return new Set([...authoredFormNames(body), ...projectedFormNames(body)]);
}

/** The names of a body's authored `forms:` items. */
function authoredFormNames(body: AnyRec): string[] {
  return collectionEntries(body.forms, 'forms').map(({ rec }) => strName(rec.name)).filter((n): n is string => !!n);
}

/** The names of the forms a body's `views:` carry, as the projection serves them (D5). */
export function projectedFormNames(body: AnyRec): string[] {
  const out: string[] = [];
  for (const { rec } of collectionEntries(body.views, 'views')) {
    for (const form of projectViewForms(rec).forms) out.push(form.name);
  }
  return out;
}

/** D7-b's remedy for an override of a form its base does not ship. */
export function formOverrideBaseRemedy(name: string, base: string): string {
  return `Remove the item: '${base}' ships no form named '${name}', so no address depends on this override, and `
    + 'a record form\'s layout belongs to the object\'s `fieldGroups`. Or correct the name to a form the base ships '
    + '(ADR-0159 D7-b).';
}
