// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `FormView.drawerSide` / `drawerWidth` are retired (#29012, ADR-0049
 * enforce-or-remove, triage ruling: retire). `type: 'drawer'` left the form
 * view in #27155, so no form view opens in a drawer, and no metadata form-view
 * surface reads either key: a stored value saved, served and changed nothing.
 *
 * Bookkeeping shapes, pinned below:
 *   1. Both keys are `retiredKey()` tombstones, refused with their
 *      prescription at every form-view door (the schema, a container's `form`
 *      / `formViews.*`, a ViewItem form record, a flattened form overlay, and
 *      `defineStack`).
 *   2. The drawer that reads them keeps them: the React `ObjectForm` block
 *      declares both in its overlay (`react-blocks.ts`) with the meaning it
 *      always published, and the `object-form` page block
 *      (`ObjectFormPropsSchema`) still accepts them.
 *   3. One D2 conversion, retired from the load path:
 *      `form-view-drawer-keys-removed` strips both keys from stored rows and
 *      existing sources; its D3 entry is `ui-form-view-drawer-keys-retired`.
 *   4. Tree-scoped absence: no form view inside the declared radius still
 *      authors either key.
 *
 * ## `FormView.modalSize` (#36544), retired at 19 — the same kit, in this file
 *
 * `modalSize` was the key this retirement's controls kept: the console's New /
 * Edit record dialog read it. That dialog loads no form view since #36425, and
 * a form opened by name gets a page of its own, so no form-view surface reads
 * it (ADR-0049 enforce-or-remove, seat ruling on the card: retire). It shares
 * the doors, the block that keeps the prop and the tree walk below, so its
 * pins are the `modalSize` describes of this file and not a file of their own:
 *   5. A `retiredKey()` tombstone refused with its prescription at every
 *      form-view door, the `form` item (ADR-0159) included, and `defineStack`.
 *   6. The modal that reads it keeps it: the React `ObjectForm` block's
 *      overlay and the `object-form` page block.
 *   7. One D2 conversion at 19, retired from the load path:
 *      `form-view-modal-size-removed`; its D3 entry is
 *      `ui-form-view-modal-size-retired`.
 *   8. Tree-scoped absence, on the same walk.
 *
 * ## `FormView.subforms` (#38140), retired at 19 — the same kit again
 *
 * `subforms` declared inline master-detail child tables on a form. Its readers
 * were the console's record create and edit surfaces, which copied it from the
 * object's internal form view; since #36425 those take a record's child tables
 * from the object's field groups (`fieldGroups[].relatedList`), and the page a
 * named or public form gets never read the key (ADR-0049 enforce-or-remove,
 * maintainer ruling on the card: retire). It shares the doors, the block that
 * keeps the prop and the tree walk, so its pins are the `subforms` describes
 * of this file:
 *   9. A `retiredKey()` tombstone refused with its prescription, which names
 *      `fieldGroups[].relatedList`, at both form doors and `defineStack`.
 *  10. The block that reads it keeps it: the React `ObjectForm` block's
 *      overlay. The `object-form` page block never declared the key and still
 *      refuses it; the page block for a master-detail form is
 *      `object-master-detail-form`, with `details`.
 *  11. One D2 conversion at 19, retired from the load path:
 *      `form-view-subforms-removed`; its D3 entry is
 *      `ui-form-view-subforms-retired`.
 *  12. Tree-scoped absence, on the same walk.
 *
 * On the assertion set: a schema refusal raises a `ZodError` whose issues carry
 * `code` and `path` but no ADR-0112 `status` (that envelope belongs to the
 * doors), so each schema refusal is pinned by the `path` and the
 * prescription's first sentence; the `defineStack` door adds the envelope's
 * `code` + `status`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { listRepoWalkFiles } from '../../scripts/lib/repo-walk-testkit';
import { collectConversionNotices } from '../conversions/apply';
import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyConversionsToStoredItem } from '../conversions/stored';
import type { ConversionNotice } from '../conversions/types';
import { fieldGroupBodyTableRefusal } from '../data/related-list-body-table';
import { MIGRATIONS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { defineStack } from '../stack.zod';
import { ComponentPropsMap, ObjectFormPropsSchema } from './component.zod';
import { REACT_BLOCKS, REACT_OVERLAY_SHADOWS } from './react-blocks';
import { FormSchema, FormViewSchema, ViewItemSchema, ViewSchema } from './view.zod';
import { FORM_ITEM_DOOR, RETIRED_VIEW_FORM_DOORS, expectRetiredViewFormDoorRefuses } from './retired-view-form-doors.testkit';

const CONVERSION_ID = 'form-view-drawer-keys-removed';
const D3_ID = 'ui-form-view-drawer-keys-retired';

const FIRST_SENTENCE = {
  drawerSide:
    '`view.form.drawerSide` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form view opens in a '
    + 'drawer, so no form view ever read it.',
  drawerWidth:
    '`view.form.drawerWidth` was removed in @objectstack/spec 18.3.0 (ADR-0049) — no form view opens in a '
    + 'drawer, so no form view ever read it, and a pixel width cannot be chosen without knowing the client '
    + 'viewport.',
} as const;
const MIGRATE_SENTENCE = 'Run `os migrate meta --from 18.2` to list the mechanical edits for existing sources;';
const KEYS = ['drawerSide', 'drawerWidth'] as const;
const VALUES = { drawerSide: ['left', 'right', 'top', 'bottom'], drawerWidth: ['480px', '50%'] } as const;

type Issue = { code: string; path: PropertyKey[]; message: string };
type Parse = { success: boolean; data?: unknown; error?: { issues: Issue[] } };
type Door = { name: string; parse: (form: Record<string, unknown>) => Parse; at: PropertyKey[] };

const SECTIONS = [{ label: 'Main', fields: ['name'] }];

/**
 * Every door a form view payload is parsed through, with the path the payload sits at.
 *
 * [ADR-0159 D7] Since protocol 19 a form body is judged by `FormViewSchema` and the `form` item
 * only. The four view-held doors this table also listed (`view.form`, `view.formViews.*`, a
 * `viewKind: 'form'` record, the flattened form overlay) refuse the whole form at their own key
 * with the D7 prescription, whatever it carries — pinned per key below from
 * {@link RETIRED_VIEW_FORM_DOORS}.
 */
const DOORS: readonly Door[] = [
  { name: 'FormViewSchema', parse: (f) => FormViewSchema.safeParse(f), at: [] },
  FORM_ITEM_DOOR,
];

/** The issues a door reports under the payload — a wrapper may report others of its own. */
const payloadIssues = (r: Parse, door: Door) =>
  (r.error?.issues ?? []).filter((i) => door.at.every((seg, k) => i.path[k] === seg));

describe('FormView.drawerSide / drawerWidth — tombstones at every form-view door', () => {
  for (const key of KEYS) {
    it.each(DOORS.map((d) => [d.name, d] as const))(`%s refuses \`${key}\`, whatever it carries, with its prescription`, (_, door) => {
      for (const value of VALUES[key]) {
        const r = door.parse({ type: 'simple', sections: SECTIONS, [key]: value });
        expect(r.success, String(value)).toBe(false);
        const issues = payloadIssues(r, door);
        expect(issues, JSON.stringify(issues)).toHaveLength(1);
        expect(issues[0]!.path).toEqual([...door.at, key]);
        expect(issues[0]!.message.startsWith(FIRST_SENTENCE[key]), issues[0]!.message).toBe(true);
        expect(issues[0]!.message).toContain(MIGRATE_SENTENCE);
      }
    });
  }

  for (const key of KEYS) {
    it.each(RETIRED_VIEW_FORM_DOORS.map((d) => [d.name, d] as const))(`[ADR-0159 D7] %s refuses a form carrying \`${key}\` — at its own key, with the D7 prescription`, (_, door) => {
      for (const value of VALUES[key]) expectRetiredViewFormDoorRefuses(door, { type: 'simple', sections: SECTIONS, [key]: value });
    });
  }

  it.each(RETIRED_VIEW_FORM_DOORS.map((d) => [d.name, d] as const))('[ADR-0159 D7] CONTROL: %s refuses the same form without the keys too — a view is a list', (_, door) => {
    expectRetiredViewFormDoorRefuses(door, { type: 'simple', sections: SECTIONS, columns: 2 });
  });

  it.each(DOORS.map((d) => [d.name, d] as const))('CONTROL: %s still accepts the same form without the keys, a live key beside them included', (_, door) => {
    // [#36544] The live key was `modalSize` until it became a tombstone too.
    const r = door.parse({ type: 'simple', sections: SECTIONS, columns: 2 });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('defineStack refuses them with the ADR-0112 envelope and the prescription', () => {
    let refusal: unknown;
    try {
      // [ADR-0159 D7] The form is a `form` item since protocol 19 (it was a `formViews` entry).
      defineStack({
        forms: [{ name: 'crm_lead.quick', object: 'crm_lead', sections: SECTIONS, drawerSide: 'left', drawerWidth: '480px' }],
      } as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code: 'STACK_SCHEMA_INVALID', status: 422 });
    const issues = (refusal as { issues: { path: PropertyKey[]; message: string }[] }).issues;
    expect(issues.map((i) => i.path.join('.')).sort()).toEqual([
      'forms.0.drawerSide',
      'forms.0.drawerWidth',
    ]);
    for (const issue of issues) {
      const key = issue.path[issue.path.length - 1] as (typeof KEYS)[number];
      expect(issue.message.startsWith(FIRST_SENTENCE[key]), issue.message).toBe(true);
    }
    expect(() => defineStack({
      forms: [{ name: 'crm_lead.quick', object: 'crm_lead', sections: SECTIONS, columns: 2 }],
    } as never)).not.toThrow();
  });

  it('is registered in RETIRED_KEYS_BY_MAJOR[18] under the exact def keys', () => {
    expect(RETIRED_KEYS_BY_MAJOR[18]).toEqual(expect.arrayContaining(['ui/FormView:drawerSide', 'ui/FormView:drawerWidth']));
  });

  it('fails tsc at the authoring site: the tombstones admit only absence', () => {
    const form: z.input<typeof FormViewSchema> = {
      sections: SECTIONS,
      // @ts-expect-error — `drawerSide` is a `retiredKey()` tombstone, typed `never`.
      drawerSide: 'left',
    };
    const wide: z.input<typeof FormViewSchema> = {
      sections: SECTIONS,
      // @ts-expect-error — `drawerWidth` is a `retiredKey()` tombstone, typed `never`.
      drawerWidth: '480px',
    };
    expect(FormViewSchema.safeParse(form).success).toBe(false);
    expect(FormViewSchema.safeParse(wide).success).toBe(false);
  });
});

describe('the drawer that reads them keeps them', () => {
  const objectForm = REACT_BLOCKS.find((b) => b.tag === 'ObjectForm')!;

  it('<ObjectForm> publishes both from its overlay, no longer from the form view schema', () => {
    for (const key of KEYS) {
      const prop = objectForm.interactions.find((i) => i.name === key);
      expect(prop, key).toBeDefined();
      expect(prop!.kind).toBe('binding');
      expect(prop!.description).toContain("formType 'drawer'");
      expect(objectForm.dataProps).not.toContain(key);
    }
    expect(objectForm.interactions.find((i) => i.name === 'drawerSide')!.type).toBe("'top' | 'bottom' | 'left' | 'right'");
    // The collision with the tombstone's name is ledgered, not accidental.
    expect(REACT_OVERLAY_SHADOWS.ObjectForm).toEqual(expect.arrayContaining([...KEYS]));
  });

  it('the `object-form` page block still accepts both with its drawer container', () => {
    const r = ObjectFormPropsSchema.safeParse({ objectName: 'crm_contact', formType: 'drawer', drawerSide: 'left', drawerWidth: '480px' });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});

type Notice = Pick<ConversionNotice, 'conversionId' | 'path' | 'from' | 'to'>;
const brief = (n: ConversionNotice): Notice => ({ conversionId: n.conversionId, path: n.path, from: n.from, to: n.to });
const ours = (n: ConversionNotice) => n.conversionId === CONVERSION_ID;

describe(`the D2 conversion ${CONVERSION_ID}`, () => {
  it('a STORED view container replays to a body the strict door accepts', () => {
    const row = {
      object: 'crm_lead',
      form: { sections: SECTIONS, columns: 2 },
      formViews: {
        quick: { sections: SECTIONS, columns: 2, drawerSide: 'left', drawerWidth: '480px' },
      },
    };
    expect(ViewSchema.safeParse(row).success).toBe(false);
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(ours).map(brief)).toEqual([
      { conversionId: CONVERSION_ID, path: 'views[0].formViews.quick.drawerSide', from: 'drawerSide', to: '(removed)' },
      { conversionId: CONVERSION_ID, path: 'views[0].formViews.quick.drawerWidth', from: 'drawerWidth', to: '(removed)' },
    ]);
    // [ADR-0159 D7] The replayed row still holds a view-held form, which the 19 door refuses
    // whatever it carries (a read serves the row's lists only; the stored row is not rewritten).
    expect(out.formViews.quick).not.toHaveProperty('drawerSide');
    expect(out.formViews.quick).not.toHaveProperty('drawerWidth');
    expect(out.formViews.quick.columns).toBe(2);
    expect(ViewSchema.safeParse(out).success).toBe(false);
    // A form without the keys is the author's and is never touched.
    expect(out.form).toBe(row.form);
    // Copy-on-write: the stored row is not mutated.
    expect(row.formViews.quick).toHaveProperty('drawerSide', 'left');
  });

  it('a STORED form view item record converts its `config`', () => {
    const row = { name: 'crm_lead.peek', object: 'crm_lead', viewKind: 'form', config: { sections: SECTIONS, drawerWidth: '50%' } };
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(ours).map((n) => n.path)).toEqual(['views[0].config.drawerWidth']);
    expect(out.config).toEqual({ sections: SECTIONS });
    // [ADR-0159 D7] A form view item is refused by the 19 door whatever its config carries.
    expect(ViewItemSchema.safeParse(out).success).toBe(false);
  });

  it('never touches the `object-form` page block, whose drawer reads the keys', () => {
    const input = {
      pages: [{
        name: 'desk',
        regions: [{ name: 'main', components: [{ type: 'object-form', properties: { objectName: 'o', formType: 'drawer', drawerSide: 'left' } }] }],
      }],
    };
    const { stack, notices } = collectConversionNotices(input, { includeRetired: true });
    expect(notices.filter(ours)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is idempotent by construction: a second replay converts nothing', () => {
    const { stack } = collectConversionNotices(
      { views: [{ object: 'o', form: { sections: SECTIONS, drawerSide: 'right', drawerWidth: '480px' } }] },
      { includeRetired: true },
    );
    const replay = collectConversionNotices(stack, { includeRetired: true });
    expect(replay.notices.filter(ours)).toEqual([]);
    expect(replay.stack).toBe(stack);
  });

  it('is retired from the load path — the authoring funnel rewrites no live source', () => {
    const input = { views: [{ object: 'o', form: { sections: SECTIONS, drawerSide: 'left' } }] };
    const { stack, notices } = collectConversionNotices(input);
    expect(notices.filter(ours)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is wired into the step-18 chain as a retired entry stamped after 18.2.0', () => {
    expect(MIGRATIONS_BY_MAJOR[18]!.conversionIds).toContain(CONVERSION_ID);
    const conversion = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID);
    expect(conversion).toBeDefined();
    expect(conversion!.toMajor).toBe(18);
    expect(conversion!.retiredFromLoadPath).toBe(true);
    expect(conversion!.retiredAfter).toBe('18.2.0');
  });

  it(`carries the D3 entry ${D3_ID}, naming its D2 conversion`, () => {
    const entries = MIGRATIONS_BY_MAJOR[18]!.semantic.filter((s) => s.id === D3_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.reason).toContain(`\`${CONVERSION_ID}\``);
    expect(entries[0]!.conversionIds).toEqual([CONVERSION_ID]);
    expect(entries[0]!.acceptanceCriteria.length).toBeGreaterThan(0);
  });
});

// ─── `FormView.modalSize` (#36544), retired at 19 ───────────────────────────

const MODAL_CONVERSION_ID = 'form-view-modal-size-removed';
const MODAL_D3_ID = 'ui-form-view-modal-size-retired';
const MODAL_FIRST_SENTENCE =
  '`view.form.modalSize` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no form view opens in a '
  + 'dialog, so nothing reads it from a form view.';
const MODAL_MIGRATE_SENTENCE = 'Run `os migrate meta --from 18` to list the mechanical edits for existing sources;';
/** Every value the key accepted while it was declared. */
const MODAL_VALUES = ['sm', 'default', 'lg', 'xl', 'full'] as const;

/** The form-view doors: `FormViewSchema` and the `form` item (ADR-0159), whose body keys are the form view's by reference. */
const MODAL_DOORS: readonly Door[] = DOORS;

describe('FormView.modalSize — a tombstone at every form-view door', () => {
  it.each(MODAL_DOORS.map((d) => [d.name, d] as const))('%s refuses `modalSize`, whatever it carries, with its prescription', (_, door) => {
    for (const value of MODAL_VALUES) {
      const r = door.parse({ type: 'simple', sections: SECTIONS, modalSize: value });
      expect(r.success, value).toBe(false);
      const issues = payloadIssues(r, door);
      expect(issues, JSON.stringify(issues)).toHaveLength(1);
      expect(issues[0]!.path).toEqual([...door.at, 'modalSize']);
      expect(issues[0]!.message.startsWith(MODAL_FIRST_SENTENCE), issues[0]!.message).toBe(true);
      expect(issues[0]!.message).toContain(MODAL_MIGRATE_SENTENCE);
    }
  });

  it.each(RETIRED_VIEW_FORM_DOORS.map((d) => [d.name, d] as const))('[ADR-0159 D7] %s refuses a form carrying `modalSize` — at its own key, with the D7 prescription', (_, door) => {
    for (const value of MODAL_VALUES) expectRetiredViewFormDoorRefuses(door, { type: 'simple', sections: SECTIONS, modalSize: value });
  });

  it.each(MODAL_DOORS.map((d) => [d.name, d] as const))('CONTROL: %s still accepts the same form without the key', (_, door) => {
    const r = door.parse({ type: 'simple', sections: SECTIONS, columns: 2 });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('defineStack refuses it with the ADR-0112 envelope and the prescription', () => {
    let refusal: unknown;
    try {
      // [ADR-0159 D7] The two forms are `form` items since protocol 19 (a container's `form` and a `formViews` entry before).
      defineStack({
        forms: [
          { name: 'crm_lead.form', object: 'crm_lead', sections: SECTIONS, modalSize: 'full' },
          { name: 'crm_lead.quick', object: 'crm_lead', sections: SECTIONS, modalSize: 'lg' },
        ],
      } as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code: 'STACK_SCHEMA_INVALID', status: 422 });
    const issues = (refusal as { issues: { path: PropertyKey[]; message: string }[] }).issues;
    expect(issues.map((i) => i.path.join('.')).sort()).toEqual([
      'forms.0.modalSize',
      'forms.1.modalSize',
    ]);
    for (const issue of issues) {
      expect(issue.message.startsWith(MODAL_FIRST_SENTENCE), issue.message).toBe(true);
    }
  });

  it('is registered in RETIRED_KEYS_BY_MAJOR[19] under both exact def keys', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toEqual(expect.arrayContaining(['ui/FormView:modalSize', 'ui/Form:modalSize']));
  });

  it('fails tsc at the authoring site: the tombstone admits only absence', () => {
    const form: z.input<typeof FormViewSchema> = {
      sections: SECTIONS,
      // @ts-expect-error — `modalSize` is a `retiredKey()` tombstone, typed `never`.
      modalSize: 'lg',
    };
    const item: z.input<typeof FormSchema> = {
      name: 'crm_lead.intake',
      object: 'crm_lead',
      sections: SECTIONS,
      // @ts-expect-error — the `form` item takes the same tombstone by reference.
      modalSize: 'lg',
    };
    expect(FormViewSchema.safeParse(form).success).toBe(false);
    expect(FormSchema.safeParse(item).success).toBe(false);
  });
});

describe('the modal that reads `modalSize` keeps it', () => {
  const objectForm = REACT_BLOCKS.find((b) => b.tag === 'ObjectForm')!;

  it('<ObjectForm> publishes it from its overlay, no longer from the form view schema', () => {
    const prop = objectForm.interactions.find((i) => i.name === 'modalSize');
    expect(prop).toBeDefined();
    expect(prop!.kind).toBe('binding');
    expect(prop!.type).toBe("'sm' | 'default' | 'lg' | 'xl' | 'full'");
    expect(prop!.description).toContain("formType 'modal'");
    expect(objectForm.dataProps).not.toContain('modalSize');
    // The collision with the tombstone's name is ledgered, not accidental.
    expect(REACT_OVERLAY_SHADOWS.ObjectForm).toContain('modalSize');
  });

  it('the `object-form` page block still accepts every value with its modal container', () => {
    for (const modalSize of MODAL_VALUES) {
      const r = ObjectFormPropsSchema.safeParse({ objectName: 'crm_contact', formType: 'modal', modalSize });
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    }
  });
});

describe(`the D2 conversion ${MODAL_CONVERSION_ID}`, () => {
  const oursModal = (n: ConversionNotice) => n.conversionId === MODAL_CONVERSION_ID;

  it('a STORED view container replays to a body the strict door accepts', () => {
    const row = {
      object: 'crm_lead',
      form: { sections: SECTIONS, columns: 2 },
      formViews: {
        quick: { sections: SECTIONS, columns: 2, modalSize: 'lg' },
      },
    };
    expect(ViewSchema.safeParse(row).success).toBe(false);
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(oursModal).map(brief)).toEqual([
      { conversionId: MODAL_CONVERSION_ID, path: 'views[0].formViews.quick.modalSize', from: 'modalSize', to: '(removed)' },
    ]);
    // [ADR-0159 D7] The replayed row still holds a view-held form, which the 19 door refuses.
    expect(out.formViews.quick).not.toHaveProperty('modalSize');
    expect(out.formViews.quick.columns).toBe(2);
    expect(ViewSchema.safeParse(out).success).toBe(false);
    // A form without the key is the author's and is never touched.
    expect(out.form).toBe(row.form);
    // Copy-on-write: the stored row is not mutated.
    expect(row.formViews.quick).toHaveProperty('modalSize', 'lg');
  });

  it('a STORED form view item record converts its `config`', () => {
    const row = { name: 'crm_lead.peek', object: 'crm_lead', viewKind: 'form', config: { sections: SECTIONS, modalSize: 'full' } };
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(oursModal).map((n) => n.path)).toEqual(['views[0].config.modalSize']);
    expect(out.config).toEqual({ sections: SECTIONS });
    // [ADR-0159 D7] A form view item is refused by the 19 door whatever its config carries.
    expect(ViewItemSchema.safeParse(out).success).toBe(false);
  });

  it('a STORED `form` item converts its top-level body', () => {
    const row = { name: 'crm_lead.intake', object: 'crm_lead', sections: SECTIONS, modalSize: 'sm' };
    expect(FormSchema.safeParse(row).success).toBe(false);
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('form', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(oursModal).map((n) => n.path)).toEqual(['forms[0].modalSize']);
    expect(out).toEqual({ name: 'crm_lead.intake', object: 'crm_lead', sections: SECTIONS });
    expect(FormSchema.safeParse(out).success).toBe(true);
  });

  it('never touches the `object-form` page block, whose modal reads the key', () => {
    const input = {
      pages: [{
        name: 'desk',
        regions: [{ name: 'main', components: [{ type: 'object-form', properties: { objectName: 'o', formType: 'modal', modalSize: 'lg' } }] }],
      }],
    };
    const { stack, notices } = collectConversionNotices(input, { includeRetired: true });
    expect(notices.filter(oursModal)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is idempotent by construction: a second replay converts nothing', () => {
    const { stack } = collectConversionNotices(
      { views: [{ object: 'o', form: { sections: SECTIONS, modalSize: 'xl' } }] },
      { includeRetired: true },
    );
    const replay = collectConversionNotices(stack, { includeRetired: true });
    expect(replay.notices.filter(oursModal)).toEqual([]);
    expect(replay.stack).toBe(stack);
  });

  it('is retired from the load path — the authoring funnel rewrites no live source', () => {
    const input = { views: [{ object: 'o', form: { sections: SECTIONS, modalSize: 'lg' } }] };
    const { stack, notices } = collectConversionNotices(input);
    expect(notices.filter(oursModal)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is wired into the step-19 chain as a retired entry stamped after 18.6.0', () => {
    expect(MIGRATIONS_BY_MAJOR[19]!.conversionIds).toContain(MODAL_CONVERSION_ID);
    const conversion = ALL_CONVERSIONS.find((c) => c.id === MODAL_CONVERSION_ID);
    expect(conversion).toBeDefined();
    expect(conversion!.toMajor).toBe(19);
    expect(conversion!.retiredFromLoadPath).toBe(true);
    expect(conversion!.retiredAfter).toBe('18.6.0');
  });

  it(`carries the D3 entry ${MODAL_D3_ID}, naming its D2 conversion`, () => {
    const entries = MIGRATIONS_BY_MAJOR[19]!.semantic.filter((s) => s.id === MODAL_D3_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.reason).toContain(`\`${MODAL_CONVERSION_ID}\``);
    expect(entries[0]!.conversionIds).toEqual([MODAL_CONVERSION_ID]);
    expect(entries[0]!.acceptanceCriteria.length).toBeGreaterThan(0);
  });
});

// ─── `FormView.subforms` (#38140), retired at 19 ────────────────────────────

const SUBFORMS_CONVERSION_ID = 'form-view-subforms-removed';
const SUBFORMS_D3_ID = 'ui-form-view-subforms-retired';
const SUBFORMS_FIRST_SENTENCE =
  '`form.subforms` was removed in @objectstack/spec 19.0.0 (ADR-0049) — no renderer reads it: the page a '
  + 'form opened by name or by a public link gets never drew a child table, and a record\'s New and Edit '
  + 'forms take their child tables from the object, not from a form.';
/** The mechanism the prescription names instead, as an author greps it. */
const SUBFORMS_REPLACEMENT = '`fieldGroups[].relatedList`';
const SUBFORMS_MIGRATE_SENTENCE = MODAL_MIGRATE_SENTENCE;
/** Shapes the key accepted while it was declared, and two it never did: the tombstone refuses each alike. */
const SUBFORMS_VALUES: readonly unknown[] = [
  [{ childObject: 'crm_lead_line' }],
  [{ childObject: 'crm_lead_line', relationshipField: 'lead', columns: [{ name: 'product' }], amountField: 'amount', totalField: 'total' }],
  [{ childObject: 'crm_lead_line', title: 'Lines', addLabel: 'Add line', minRows: 1, maxRows: 20 }, { childObject: 'crm_lead_note' }],
  [],
  'crm_lead_line',
  { childObject: 'crm_lead_line' },
];

describe('FormView.subforms — a tombstone at every form-view door', () => {
  it.each(DOORS.map((d) => [d.name, d] as const))('%s refuses `subforms`, whatever it carries, with its prescription', (_, door) => {
    for (const value of SUBFORMS_VALUES) {
      const r = door.parse({ type: 'simple', sections: SECTIONS, subforms: value });
      expect(r.success, JSON.stringify(value)).toBe(false);
      const issues = payloadIssues(r, door);
      // One issue, at the key: the tombstone never descends into an entry.
      expect(issues, JSON.stringify(issues)).toHaveLength(1);
      expect(issues[0]!.path).toEqual([...door.at, 'subforms']);
      expect(issues[0]!.message.startsWith(SUBFORMS_FIRST_SENTENCE), issues[0]!.message).toBe(true);
      // The house negative pin: the removal, then the mechanism that works.
      expect(issues[0]!.message).toMatch(/subforms.*removed.*Delete the key.*relatedList/s);
      expect(issues[0]!.message).toContain(SUBFORMS_REPLACEMENT);
      expect(issues[0]!.message).toContain(SUBFORMS_MIGRATE_SENTENCE);
    }
  });

  it.each(RETIRED_VIEW_FORM_DOORS.map((d) => [d.name, d] as const))('[ADR-0159 D7] %s refuses a form carrying `subforms` — at its own key, with the D7 prescription', (_, door) => {
    for (const value of SUBFORMS_VALUES) expectRetiredViewFormDoorRefuses(door, { type: 'simple', sections: SECTIONS, subforms: value });
  });

  it.each(DOORS.map((d) => [d.name, d] as const))('CONTROL: %s still accepts the same form without the key', (_, door) => {
    const r = door.parse({ type: 'simple', sections: SECTIONS, columns: 2 });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('defineStack refuses it with the ADR-0112 envelope and the prescription', () => {
    let refusal: unknown;
    try {
      defineStack({
        forms: [
          { name: 'crm_lead.form', object: 'crm_lead', sections: SECTIONS, subforms: [{ childObject: 'crm_lead_line' }] },
          { name: 'crm_lead.quick', object: 'crm_lead', sections: SECTIONS, subforms: [] },
        ],
      } as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code: 'STACK_SCHEMA_INVALID', status: 422 });
    const issues = (refusal as { issues: { path: PropertyKey[]; message: string }[] }).issues;
    expect(issues.map((i) => i.path.join('.')).sort()).toEqual([
      'forms.0.subforms',
      'forms.1.subforms',
    ]);
    for (const issue of issues) {
      expect(issue.message.startsWith(SUBFORMS_FIRST_SENTENCE), issue.message).toBe(true);
    }
  });

  it('the replacement the prescription names is a key the object accepts, and the stack builds with it', () => {
    // Following the prescription: no `subforms` on the form, the child table
    // placed by a field group of the parent object.
    expect(() => defineStack({
      objects: [
        {
          name: 'crm_lead',
          label: 'Lead',
          fields: { name: { type: 'text' } },
          fieldGroups: [{ key: 'main', label: 'Main' }, { key: 'lines', label: 'Lines', relatedList: 'crm_lead_line' }],
        },
        {
          name: 'crm_lead_line',
          label: 'Lead Line',
          fields: { lead: { type: 'master_detail', reference: 'crm_lead' }, product: { type: 'text' } },
        },
      ],
      forms: [{ name: 'crm_lead.form', object: 'crm_lead', sections: SECTIONS }],
    } as never)).not.toThrow();
  });

  it('is registered in RETIRED_KEYS_BY_MAJOR[19] under both exact def keys', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toEqual(expect.arrayContaining(['ui/FormView:subforms', 'ui/Form:subforms']));
  });

  it('fails tsc at the authoring site: the tombstone admits only absence', () => {
    const form: z.input<typeof FormViewSchema> = {
      sections: SECTIONS,
      // @ts-expect-error — `subforms` is a `retiredKey()` tombstone, typed `never`.
      subforms: [{ childObject: 'crm_lead_line' }],
    };
    const item: z.input<typeof FormSchema> = {
      name: 'crm_lead.intake',
      object: 'crm_lead',
      sections: SECTIONS,
      // @ts-expect-error — the `form` item takes the same tombstone by reference.
      subforms: [{ childObject: 'crm_lead_line' }],
    };
    expect(FormViewSchema.safeParse(form).success).toBe(false);
    expect(FormSchema.safeParse(item).success).toBe(false);
  });
});

describe('the block that reads `subforms` keeps it', () => {
  const objectForm = REACT_BLOCKS.find((b) => b.tag === 'ObjectForm')!;

  it('<ObjectForm> publishes it from its overlay, no longer from the form view schema', () => {
    const prop = objectForm.interactions.find((i) => i.name === 'subforms');
    expect(prop).toBeDefined();
    expect(prop!.kind).toBe('binding');
    // The overlay is the one place an entry's keys are published now: each key
    // objectui's `ObjectFormSchema.subforms` entry declares is named in the type.
    for (const key of ['childObject', 'relationshipField', 'columns', 'amountField', 'totalField', 'title', 'addLabel', 'minRows', 'maxRows']) {
      expect(prop!.type, key).toContain(key);
    }
    expect(prop!.type.endsWith('[]')).toBe(true);
    expect(prop!.description).toContain('master-detail');
    expect(objectForm.dataProps).not.toContain('subforms');
    // The collision with the tombstone's name is ledgered, not accidental.
    expect(REACT_OVERLAY_SHADOWS.ObjectForm).toContain('subforms');
  });

  it('the `object-form` page block never declared it, and still refuses it', () => {
    const r = ObjectFormPropsSchema.safeParse({ objectName: 'crm_lead', subforms: [{ childObject: 'crm_lead_line' }] });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  it('CONTROL: the master-detail page block still takes its child collections as `details`', () => {
    const r = ComponentPropsMap['object-master-detail-form'].safeParse({
      objectName: 'crm_lead',
      details: [{ childObject: 'crm_lead_line', relationshipField: 'lead', columns: [{ name: 'product' }] }],
    });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});

describe(`the D2 conversion ${SUBFORMS_CONVERSION_ID}`, () => {
  const oursSubforms = (n: ConversionNotice) => n.conversionId === SUBFORMS_CONVERSION_ID;
  const LINES = [{ childObject: 'crm_lead_line', columns: [{ name: 'product' }] }];

  it('a STORED view container replays without the key, each form it holds judged on its own', () => {
    const row = {
      object: 'crm_lead',
      form: { sections: SECTIONS, columns: 2 },
      formViews: {
        quick: { sections: SECTIONS, columns: 2, subforms: LINES },
      },
    };
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    // One notice per KEY, whatever the list holds.
    expect(notices.filter(oursSubforms).map(brief)).toEqual([
      { conversionId: SUBFORMS_CONVERSION_ID, path: 'views[0].formViews.quick.subforms', from: 'subforms', to: '(removed)' },
    ]);
    expect(out.formViews.quick).not.toHaveProperty('subforms');
    expect(out.formViews.quick.columns).toBe(2);
    // [ADR-0159 D7] The replayed row still holds a view-held form, which the 19 door refuses.
    expect(ViewSchema.safeParse(out).success).toBe(false);
    // A form without the key is the author's and is never touched.
    expect(out.form).toBe(row.form);
    // Copy-on-write: the stored row is not mutated.
    expect(row.formViews.quick).toHaveProperty('subforms', LINES);
  });

  it('a STORED form view item record converts its `config`', () => {
    const row = { name: 'crm_lead.peek', object: 'crm_lead', viewKind: 'form', config: { sections: SECTIONS, subforms: LINES } };
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('view', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(oursSubforms).map((n) => n.path)).toEqual(['views[0].config.subforms']);
    expect(out.config).toEqual({ sections: SECTIONS });
    expect(ViewItemSchema.safeParse(out).success).toBe(false);
  });

  it('a STORED `form` item converts its top-level body to one the strict door accepts', () => {
    const row = { name: 'crm_lead.intake', object: 'crm_lead', sections: SECTIONS, subforms: LINES };
    expect(FormSchema.safeParse(row).success).toBe(false);
    const notices: ConversionNotice[] = [];
    const out = applyConversionsToStoredItem('form', row, { onNotice: (n) => notices.push(n) }) as typeof row;
    expect(notices.filter(oursSubforms).map((n) => n.path)).toEqual(['forms[0].subforms']);
    expect(out).toEqual({ name: 'crm_lead.intake', object: 'crm_lead', sections: SECTIONS });
    expect(FormSchema.safeParse(out).success).toBe(true);
  });

  it('never touches a page block: the master-detail block keeps `details`', () => {
    const input = {
      pages: [{
        name: 'desk',
        regions: [{
          name: 'main',
          components: [{ type: 'object-master-detail-form', properties: { objectName: 'o', details: [{ childObject: 'o_line' }] } }],
        }],
      }],
    };
    const { stack, notices } = collectConversionNotices(input, { includeRetired: true });
    expect(notices.filter(oursSubforms)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is idempotent by construction: a second replay converts nothing', () => {
    const { stack } = collectConversionNotices(
      { forms: [{ name: 'o.intake', object: 'o', sections: SECTIONS, subforms: LINES }] },
      { includeRetired: true },
    );
    const replay = collectConversionNotices(stack, { includeRetired: true });
    expect(replay.notices.filter(oursSubforms)).toEqual([]);
    expect(replay.stack).toBe(stack);
  });

  it('is retired from the load path — the authoring funnel rewrites no live source', () => {
    const input = { forms: [{ name: 'o.intake', object: 'o', sections: SECTIONS, subforms: LINES }] };
    const { stack, notices } = collectConversionNotices(input);
    expect(notices.filter(oursSubforms)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is wired into the step-19 chain as a retired entry stamped after 18.6.0, applied after the move to `forms[]`', () => {
    const ids = MIGRATIONS_BY_MAJOR[19]!.conversionIds;
    expect(ids).toContain(SUBFORMS_CONVERSION_ID);
    // After the move, so over sources its notice names the `forms[]` address.
    expect(ids.indexOf(SUBFORMS_CONVERSION_ID)).toBeGreaterThan(ids.indexOf('view-forms-to-form-items'));
    const conversion = ALL_CONVERSIONS.find((c) => c.id === SUBFORMS_CONVERSION_ID);
    expect(conversion).toBeDefined();
    expect(conversion!.toMajor).toBe(19);
    expect(conversion!.retiredFromLoadPath).toBe(true);
    expect(conversion!.retiredAfter).toBe('18.6.0');
  });

  it(`carries the D3 entry ${SUBFORMS_D3_ID}, naming its D2 conversion and the replacement`, () => {
    const entries = MIGRATIONS_BY_MAJOR[19]!.semantic.filter((s) => s.id === SUBFORMS_D3_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.reason).toContain(`\`${SUBFORMS_CONVERSION_ID}\``);
    expect(entries[0]!.replacement).toContain('`relatedList`');
    expect(entries[0]!.conversionIds).toEqual([SUBFORMS_CONVERSION_ID]);
    expect(entries[0]!.acceptanceCriteria.length).toBeGreaterThan(0);
  });

  // The upgrade text and the stack's own refusal must agree for a lookup
  // child: since #41413 a field group places a lookup list as it places a
  // master_detail one, so neither the prescription nor the D3 entry asks the
  // author to mark the FK, and the stack accepts the group.
  it('asks nothing of a lookup child\'s FK, as the stack\'s field-group check accepts it (#41413)', () => {
    const refusal = fieldGroupBodyTableRefusal('crm_lead', 1, 'crm_lead_line', [
      { child: 'crm_lead_line', field: 'lead', def: { type: 'lookup' } },
    ]);
    expect(refusal).toBeUndefined();
    const r = FormViewSchema.safeParse({ type: 'simple', sections: SECTIONS, subforms: [{ childObject: 'crm_lead_line' }] });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toContain('whether the child points at it through a lookup or a master_detail field');
    expect(r.error!.issues[0]!.message).not.toContain("'primary'");
    const d3 = MIGRATIONS_BY_MAJOR[19]!.semantic.find((s) => s.id === SUBFORMS_D3_ID)!;
    expect(d3.replacement).not.toContain("'primary'");
  });
});

// ─── Tree-scoped absence, inside the radius the package already declares ───
//
// `tsc` sweeps the TYPED authoring sites; this walk covers every text file
// under the five repo roots `scripts/cross-package-test-inputs.mjs` declares
// for `@objectstack/spec#test` (mirrored in `turbo.json`), with the example
// apps' own `src/` trees. It judges the places a form is written as an object
// literal: a `form: { … }` literal whose own top-level keys include a retired
// key, a `formViews: { … }` literal one of whose entries does, and
// ([#36544]) the literal handed to `defineForm({ … })`. The
// bound, stated: the keys stay legal on the React `ObjectForm` block (JSX
// attributes) and the `object-form` page block (`properties: { … }`), which
// no shape here matches; a form assembled by spread or a computed key, a
// ViewItem form record's `config`, YAML, and the console under `ui/` (outside
// this radius) are outside what this walk sees. One pass over the tree
// serves every retirement of this file: the drawer keys, `modalSize` and
// ([#38140]) `subforms`. `subforms` is judged at one more place, the one a form
// is authored at since protocol 19: an object literal that is an element of a
// `forms: [ … ]` array.
describe('tree-scoped absence: no form view inside the declared radius still authors a retired key', () => {
  const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');
  const THIS_FILE = path.relative(REPO_ROOT, fileURLToPath(import.meta.url)).split(path.sep).join('/');

  const WALK_ROOTS = ['packages', 'examples', 'skills', 'content', 'scripts'];
  const SCANNED_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.md', '.mdx']);
  const EXAMPLES_EXT = new Set(['.json', '.md', '.mdx']);
  const EXAMPLE_APP_SRC_TS = /^examples\/[^/]+\/src\/.+\.ts$/;
  const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo', '.cache', '.objectstack', 'coverage', '.next', '.source']);
  /** `name:` written as a key, quoted or bare — never as a substring of another key. */
  const keyAuthored = (...names: string[]) => new RegExp(`(?:^|[\\s,{])["']?(?:${names.join('|')})["']?\\s*:`);
  const DRAWER_KEY = keyAuthored('drawerSide', 'drawerWidth');
  const MODAL_KEY = keyAuthored('modalSize');
  const SUBFORMS_KEY = keyAuthored('subforms');

  /** The text of each `{ … }` literal at `depth` inside the literal opened at `start`. */
  const topLevelText = (text: string, start: number, depth: number): string[] => {
    const out: string[] = [];
    let d = 0;
    let cur = '';
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '{') {
        d += 1;
        if (d === depth) cur = '';
      } else if (ch === '}') {
        if (d === depth) out.push(cur);
        d -= 1;
        if (d === 0) break;
      } else if (d === depth) cur += ch;
    }
    return out;
  };

  /** Whether some form literal holds one of `key`'s names among its own top-level keys. */
  const judgeFor = (key: RegExp) => (raw: string): boolean => {
    // Inline code spans are prose; newline-bounded, so a fenced example is still judged.
    const text = raw.replace(/`[^`\n]*`/g, '');
    const opener = /["']?\b(form|formViews)["']?\s*:\s*\{|\bdefineForm\(\s*\{/g;
    for (let m = opener.exec(text); m; m = opener.exec(text)) {
      const brace = m.index + m[0].length - 1;
      // `formViews` holds named forms one level down; `form` and `defineForm` hold the form itself.
      const depth = m[1] === 'formViews' ? 2 : 1;
      if (topLevelText(text, brace, depth).some((t) => key.test(t))) return true;
    }
    return false;
  };
  const judge = judgeFor(DRAWER_KEY);
  const judgeModal = judgeFor(MODAL_KEY);

  /** The own top-level text of each `{ … }` element of the array literal opened at `start`. */
  const arrayElementText = (text: string, start: number): string[] => {
    const out: string[] = [];
    let brackets = 0;
    let braces = 0;
    let cur = '';
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '[') {
        if (braces === 0) brackets += 1;
      } else if (ch === ']') {
        if (braces === 0) {
          brackets -= 1;
          if (brackets === 0) break;
        }
      } else if (ch === '{') {
        braces += 1;
        if (braces === 1 && brackets === 1) cur = '';
      } else if (ch === '}') {
        if (braces === 1 && brackets === 1) out.push(cur);
        braces -= 1;
      } else if (braces === 1 && brackets === 1) cur += ch;
    }
    return out;
  };

  /**
   * [#38140] `subforms` on a form: the three literals above, and an element of
   * a `forms: [ … ]` array — the door a form is authored at since protocol 19.
   */
  const judgeFormLiteralSubforms = judgeFor(SUBFORMS_KEY);
  const judgeSubforms = (raw: string): boolean => {
    if (judgeFormLiteralSubforms(raw)) return true;
    const text = raw.replace(/`[^`\n]*`/g, '');
    const opener = /["']?\bforms["']?\s*:\s*\[/g;
    for (let m = opener.exec(text); m; m = opener.exec(text)) {
      if (arrayElementText(text, m.index + m[0].length - 1).some((t) => SUBFORMS_KEY.test(t))) return true;
    }
    return false;
  };

  /**
   * Structural exclusions — the retirement kit, each with its reason. ⛔ NOT an
   * allowlist file (`spec-property-retirement` §4): every entry's JOB is to
   * spell the retired keys.
   */
  const EXCLUDED = new Set([
    // This pin authors the keys to assert their refusal and their conversion.
    THIS_FILE,
  ]);
  const EXCLUDED_PREFIXES = [
    // The D2 conversions' fixtures author the pre-retirement form on purpose.
    'packages/spec/src/conversions/',
    // Release-owned prose records the removal; never edited by a code PR.
    'content/docs/releases/',
  ];
  /**
   * [#38140] Excluded from the `subforms` judgement ONLY, each with its reason;
   * the drawer and `modalSize` judgements still read these files. Every entry
   * spells `subforms` under a `form` key that is no form of this schema.
   */
  const SUBFORMS_EXCLUDED = new Set([
    // The objectui `object-view` node (`@object-ui/types` `ObjectViewSchema`):
    // its `form` sub-config is the node's own, forwarded key by key to the
    // `ObjectForm` block, whose `subforms` prop is live (`react-blocks.ts`).
    'content/docs/frontend/plugins/plugin-view.mdx',
    // Witnesses of two readers that walk RAW, unparsed input by key name and
    // still read a pre-19 `subforms`: the field-consumer lint and the doctor's
    // unused-object pass. Each test hands its reader that shape directly and
    // never through this schema; the lint's own suite pins the door's refusal.
    'packages/lint/src/validate-field-consumers.test.ts',
    'packages/cli/test/doctor-refs.test.ts',
  ]);
  const TSUP_BUNDLED_CONFIG = /\.bundled_[^./]+\.mjs$/;

  const readIfPresent = (full: string): string | undefined => {
    try {
      return fs.readFileSync(full, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      return undefined;
    }
  };

  it('the matcher recognises an authoring and ignores its neighbours (anti-vacuity)', () => {
    expect(judge("form: { type: 'simple', drawerSide: 'left', sections: [] },")).toBe(true);
    expect(judge("formViews: { quick: { columns: 2, drawerWidth: '480px' } },")).toBe(true);
    expect(judge("defineForm({ name: 'task.intake', object: 'task', drawerSide: 'left' })")).toBe(true);
    expect(judge('{ "formViews": {\n  "quick": { "drawerSide": "left" }\n} }')).toBe(true);
    expect(judge("Prose.\n\n```ts\nform: { drawerWidth: '50%' }\n```\n")).toBe(true);
    // Neighbours that must NOT match: the blocks that keep the keys, and deeper nesting.
    expect(judge("properties: { objectName: 'task', formType: 'drawer', drawerSide: 'right' },")).toBe(false);
    expect(judge('<ObjectForm formType="drawer" drawerSide="right" objectName="task" />')).toBe(false);
    expect(judge("form: { columns: 2, sections: [{ label: 'A', fields: [] }] },")).toBe(false);
    expect(judge("formViews: { quick: { columns: 2 } },")).toBe(false);
    expect(judge("form: { sections: [{ props: { drawerSide: 'left' } }] }")).toBe(false);
    expect(judge('a form once wrote `form: { drawerSide: "left" }`.')).toBe(false);
  });

  it('the `modalSize` matcher recognises an authoring and ignores its neighbours (anti-vacuity)', () => {
    expect(judgeModal("form: { type: 'simple', modalSize: 'lg', sections: [] },")).toBe(true);
    expect(judgeModal("formViews: { quick: { columns: 2, modalSize: 'full' } },")).toBe(true);
    expect(judgeModal('{ "formViews": {\n  "quick": { "modalSize": "lg" }\n} }')).toBe(true);
    expect(judgeModal("Prose.\n\n```ts\nform: { modalSize: 'sm' }\n```\n")).toBe(true);
    expect(judgeModal("defineForm({ name: 'task.intake', object: 'task', modalSize: 'lg' })")).toBe(true);
    // Neighbours that must NOT match: the blocks that keep the key, and deeper nesting.
    expect(judgeModal("properties: { objectName: 'task', formType: 'modal', modalSize: 'lg' },")).toBe(false);
    expect(judgeModal('<ObjectForm formType="modal" modalSize="lg" objectName="task" />')).toBe(false);
    expect(judgeModal("form: { columns: 2, sections: [{ label: 'A', fields: [] }] },")).toBe(false);
    expect(judgeModal("form: { sections: [{ props: { modalSize: 'lg' } }] }")).toBe(false);
    expect(judgeModal("formViews: { quick: { drawerWidth: '480px' } },")).toBe(false);
    expect(judgeModal('a form once wrote `form: { modalSize: "lg" }`.')).toBe(false);
  });

  it('the `subforms` matcher recognises an authoring and ignores its neighbours (anti-vacuity)', () => {
    expect(judgeSubforms("form: { type: 'simple', subforms: [{ childObject: 'task_line' }], sections: [] },")).toBe(true);
    expect(judgeSubforms("formViews: { quick: { columns: 2, subforms: [{ childObject: 'task_line' }] } },")).toBe(true);
    expect(judgeSubforms('{ "formViews": {\n  "quick": { "subforms": [] }\n} }')).toBe(true);
    expect(judgeSubforms("Prose.\n\n```ts\nform: { subforms: [{ childObject: 'task_line' }] }\n```\n")).toBe(true);
    expect(judgeSubforms("defineForm({ name: 'task.intake', object: 'task', subforms: [{ childObject: 'task_line' }] })")).toBe(true);
    // The door a form is authored at since protocol 19: an element of `forms: [ … ]`, on any line.
    expect(judgeSubforms("forms: [{ name: 'task.intake', object: 'task', subforms: [{ childObject: 'task_line' }] }],")).toBe(true);
    expect(judgeSubforms("forms: [\n  { name: 'task.plain', object: 'task' },\n  {\n    name: 'task.intake',\n    sections: [{ fields: ['a'] }],\n    subforms: [],\n  },\n],")).toBe(true);
    expect(judgeSubforms('{ "forms": [ { "name": "task.intake", "subforms": [] } ] }')).toBe(true);
    // Neighbours that must NOT match: the block that keeps the prop, the page
    // block's `details`, deeper nesting, and a form that authors none.
    expect(judgeSubforms("<ObjectForm objectName=\"task\" subforms={[{ childObject: 'task_line' }]} />")).toBe(false);
    expect(judgeSubforms("properties: { objectName: 'task', details: [{ childObject: 'task_line' }] },")).toBe(false);
    expect(judgeSubforms("form: { columns: 2, sections: [{ label: 'A', fields: [] }] },")).toBe(false);
    expect(judgeSubforms("form: { sections: [{ props: { subforms: [] } }] }")).toBe(false);
    expect(judgeSubforms("forms: [{ name: 'task.intake', object: 'task', sections: [{ props: { subforms: [] } }] }],")).toBe(false);
    expect(judgeSubforms("forms: [{ name: 'task.intake', object: 'task', columns: 2 }], subforms: [],")).toBe(false);
    expect(judgeSubforms("formViews: { quick: { modalSize: 'lg' } },")).toBe(false);
    expect(judgeSubforms('a form once wrote `form: { subforms: [] }`.')).toBe(false);
  });

  /** One pass over the declared radius, judged for every retirement of this file. */
  type Walk = { visited: number; mentioning: number; drawer: string[]; modal: string[]; subforms: string[] };
  let walked: Walk | undefined;
  const walkOnce = (): Walk => {
    if (walked) return walked;
    const walk: Walk = { visited: 0, mentioning: 0, drawer: [], modal: [], subforms: [] };
    const skipDir = (name: string) => SKIPPED_DIRS.has(name) || name.startsWith('.');
    for (const root of WALK_ROOTS) {
      for (const full of listRepoWalkFiles(path.join(REPO_ROOT, root), { skipDir })) {
        const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/');
        const name = path.basename(full);
        const ext = path.extname(name);
        const scanned = rel.startsWith('examples/')
          ? EXAMPLES_EXT.has(ext) || EXAMPLE_APP_SRC_TS.test(rel)
          : SCANNED_EXT.has(ext);
        if (!scanned) continue;
        if (name === 'CHANGELOG.md') continue; // release prose records the removal
        if (EXCLUDED.has(rel) || EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (TSUP_BUNDLED_CONFIG.test(name)) continue;
        walk.visited += 1;
        const text = readIfPresent(full);
        if (text === undefined) continue;
        if (/["']?\bformViews["']?\s*:\s*\{/.test(text)) walk.mentioning += 1;
        if (judge(text)) walk.drawer.push(rel);
        if (judgeModal(text)) walk.modal.push(rel);
        if (!SUBFORMS_EXCLUDED.has(rel) && judgeSubforms(text)) walk.subforms.push(rel);
      }
    }
    walked = walk;
    return walk;
  };

  it('no form view authoring `drawerSide` or `drawerWidth` survives inside the declared radius', () => {
    const walk = walkOnce();
    // Anti-vacuity: the walk covered the tree, and files that DO author a
    // `formViews` block were really judged.
    expect(walk.visited).toBeGreaterThan(1000);
    expect(walk.mentioning).toBeGreaterThan(0);
    expect(walk.drawer, 'a form view authoring a drawer key means the retirement is being undone').toEqual([]);
  });

  it('no form view authoring `modalSize` survives inside the declared radius', () => {
    const walk = walkOnce();
    expect(walk.visited).toBeGreaterThan(1000);
    expect(walk.mentioning).toBeGreaterThan(0);
    expect(walk.modal, 'a form view authoring `modalSize` means the retirement is being undone').toEqual([]);
  });

  it('no form authoring `subforms` survives inside the declared radius', () => {
    const walk = walkOnce();
    expect(walk.visited).toBeGreaterThan(1000);
    expect(walk.mentioning).toBeGreaterThan(0);
    expect(walk.subforms, 'a form authoring `subforms` means the retirement is being undone').toEqual([]);
    // Every exclusion still earns its place: a file that stopped spelling the
    // key (or moved) must leave the list, so the list cannot rot into a blind spot.
    for (const rel of SUBFORMS_EXCLUDED) {
      const text = readIfPresent(path.join(REPO_ROOT, rel));
      expect(text === undefined ? false : judgeSubforms(text), `${rel} no longer authors \`subforms\`: drop its exclusion`).toBe(true);
    }
  });
});
