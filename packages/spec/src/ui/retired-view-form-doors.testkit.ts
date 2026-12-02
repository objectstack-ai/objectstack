// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7] The four view-held form doors, retired in protocol 19, as ONE
 * table for the form-key retirement tests.
 *
 * Before protocol 19 a form view body was parsed through five doors: the bare
 * `FormViewSchema`, a container's `form`, a container's `formViews.*`, a
 * `viewKind: 'form'` view item's `config`, and the flattened form overlay. A
 * view holds lists only since protocol 19, so the last four refuse the WHOLE
 * form, whatever it carries, with the D7 tombstone's prescription at the
 * door's own key — never with a prescription of a key inside the body. The
 * `form` item (`forms:`) is where a form body is judged key by key now.
 *
 * The retirement tests keep their old door rows (never deleted) and judge them
 * here, against the major's answer. Not exported from `ui/index.ts` and not a
 * tsup entry, so it never reaches the package's public surface.
 */

import { expect } from 'vitest';
import { FormSchema, VIEW_METADATA_MEMBERS, ViewItemSchema, ViewSchema } from './view.zod';

type Issue = { code: string; path: PropertyKey[]; message: string };
type Parse = { success: boolean; data?: unknown; error?: { issues: Issue[] } };

/** One retired view-held form door: where its refusal sits, and the prescription it opens with. */
export interface RetiredViewFormDoor {
  readonly name: string;
  readonly parse: (form: Record<string, unknown>) => Parse;
  /** The path of the refusal: the door's own key, never a key inside the form body. */
  readonly at: readonly PropertyKey[];
  /** The opening of the D7 prescription the door answers. */
  readonly opening: string;
}

const KIND_RETIRED = "`view.viewKind: 'form'` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)";

/** The four view-held form doors, named as the retirement tests named them before protocol 19. */
export const RETIRED_VIEW_FORM_DOORS: readonly RetiredViewFormDoor[] = [
  {
    name: 'view.form',
    parse: (f) => ViewSchema.safeParse({ form: f }) as Parse,
    at: ['form'],
    opening: '`view.form` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)',
  },
  {
    name: 'view.formViews.*',
    parse: (f) => ViewSchema.safeParse({ formViews: { quick: f } }) as Parse,
    at: ['formViews'],
    opening: '`view.formViews` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)',
  },
  {
    name: 'ViewItem form record',
    parse: (f) => ViewItemSchema.safeParse({ name: 'crm_lead.quick', object: 'crm_lead', viewKind: 'form', config: f }) as Parse,
    at: ['viewKind'],
    opening: KIND_RETIRED,
  },
  {
    name: 'flattened form overlay',
    // The form overlay member is gone; the list member claims a form-bound flat body.
    parse: (f) => VIEW_METADATA_MEMBERS.listOverlay.safeParse({ ...f, object: 'crm_lead', viewKind: 'form' }) as Parse,
    at: ['viewKind'],
    opening: KIND_RETIRED,
  },
];

/** The door a form body is judged through since protocol 19: the `form` item, body at the top level. */
export const FORM_ITEM_DOOR = {
  name: '`form` item',
  parse: (f: Record<string, unknown>) => FormSchema.safeParse({ name: 'crm_lead.quick', object: 'crm_lead', ...f }) as Parse,
  at: [] as PropertyKey[],
};

/**
 * Assert a retired view-held door refuses `form` at its own key with the D7
 * prescription — the answer it gives whatever the form body carries.
 */
export function expectRetiredViewFormDoorRefuses(door: RetiredViewFormDoor, form: Record<string, unknown>): void {
  const r = door.parse(form);
  expect(r.success, `${door.name} must refuse a form body since protocol 19`).toBe(false);
  const atDoor = (r.error?.issues ?? []).find((i) => door.at.every((seg, k) => i.path[k] === seg) && i.path.length === door.at.length);
  expect(atDoor, `${door.name}: ${JSON.stringify(r.error?.issues)}`).toBeDefined();
  expect(atDoor!.message.startsWith(door.opening), atDoor!.message).toBe(true);
}
