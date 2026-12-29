/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * A form may not name the `features` scope root in a predicate
 * (objectui#6262, ruled 2026-08-27, option B). Held here against the
 * INSTALLED `@objectstack/spec`, because `FormPage`'s predicate-scope comment
 * rests on it.
 *
 * Why it matters to that route: `/forms/:name` binds `features` to `{}`
 * (`InternalFormRoute` hands `ExpressionProvider` a user and nothing else) and
 * `/f/:slug` binds no scope at all. So a `features.*` predicate faults on both,
 * and `visibleWhen` fails OPEN there while the same text resolves inside an app.
 * The ruling closed that split in the vocabulary instead of wiring
 * `/auth/config` into the route: the spec refuses the root at parse on every
 * form predicate. If a spec bump ever loosens that, this file goes red beside
 * the comment that relies on it, instead of leaving the comment to describe a
 * rule that no longer exists.
 *
 * The schema is `FormSchema`, the `form` item's own: a form is a `form` item
 * since `@objectstack/spec` 19 (ADR-0159 D7), it is what `/forms/:name` loads
 * (`/meta/form/:name`), and `FormSchema` is the schema the spec registers for
 * the `form` type. The body is that item: bound by `object`, its layout at the
 * top level.
 *
 * Until spec 19 this file held the refusal on the two `view` gates
 * (`ViewItemSchema` and `ViewMetadataSchema`) over a `viewKind: 'form'` item.
 * Both refuse that item outright now, so they can no longer say anything about
 * a predicate inside it; the last `describe` pins that, so the old body is not
 * read as a place where the rule still lives.
 *
 * What this file does NOT hold: it parses the schema directly and never calls
 * a save.
 *
 * The control is load-bearing. The same body with a `current_user.*` predicate
 * must parse clean, so a refused target is about the root and not about a body
 * the schema rejects for some other reason.
 */
import { describe, it, expect } from 'vitest';
import { FormSchema, ViewItemSchema, ViewMetadataSchema } from '@objectstack/spec/ui';

/** The excluded root, in the shape the ruling was about. */
const TARGET = 'features.multiOrgEnabled';
/** A root forms keep: must parse clean in the identical body. */
const CONTROL = "current_user.role == 'admin'";

/** Field-level predicate, in the `form` item `/forms/:name` loads. */
const fieldLevel = (predicate: string) => ({
  name: 'account.intake',
  object: 'account',
  label: 'Intake',
  type: 'simple',
  sections: [{ label: 'Main', fields: [{ field: 'name', visibleWhen: predicate }] }],
});

/** Section-level predicate, same item. */
const sectionLevel = (predicate: string) => ({
  name: 'account.intake',
  object: 'account',
  label: 'Intake',
  type: 'simple',
  sections: [{ label: 'Main', visibleWhen: predicate, fields: ['name'] }],
});

const SURFACES = [
  ['field', fieldLevel, ['sections', 0, 'fields', 0, 'visibleWhen']],
  ['section', sectionLevel, ['sections', 0, 'visibleWhen']],
] as const;

describe('form predicates may not name the `features` root (objectui#6262)', () => {
  describe('FormSchema (the `form` item)', () => {
    it.each(SURFACES)('%s-level: a `current_user.*` predicate parses clean (control)', (_surface, build) => {
      const parsed = FormSchema.safeParse(build(CONTROL));
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    });

    it.each(SURFACES)('%s-level: a `features.*` predicate is refused at that predicate', (_surface, build, path) => {
      const parsed = FormSchema.safeParse(build(TARGET));
      expect(parsed.success).toBe(false);
      const issues = parsed.error?.issues ?? [];
      // Exactly one issue: the control proves the rest of the body is clean,
      // so anything beyond the refusal would be a second, unrelated rejection.
      expect(issues, JSON.stringify(issues)).toHaveLength(1);
      expect(issues[0].code).toBe('custom');
      expect(issues[0].path).toEqual(path);
      // `custom` is shared by every refinement on the form; the named subject
      // is what says this is the root refusal and not another one.
      expect(issues[0].message).toContain('`features.*`');
    });
  });
});

describe('the `view` gates no longer judge a form predicate (ADR-0159 D7)', () => {
  /** The body this file parsed until spec 19: a form as a `view` item. */
  const asViewItem = (predicate: string) => ({
    name: 'account.intake',
    object: 'account',
    viewKind: 'form',
    label: 'Intake',
    config: {
      type: 'simple',
      sections: [{ label: 'Main', fields: [{ field: 'name', visibleWhen: predicate }] }],
    },
  });

  const GATES = [
    ['ViewItemSchema (create gate)', ViewItemSchema],
    ['ViewMetadataSchema (edit gate)', ViewMetadataSchema],
  ] as const;

  it.each(GATES)('%s refuses the item whichever predicate it carries, and never at the predicate', (_gate, schema) => {
    for (const predicate of [CONTROL, TARGET]) {
      const parsed = schema.safeParse(asViewItem(predicate));
      expect(parsed.success, predicate).toBe(false);
      const paths = (parsed.error?.issues ?? []).map((i) => i.path.join('.'));
      expect(paths, predicate).not.toContain('config.sections.0.fields.0.visibleWhen');
    }
  });

  it('the create gate names the retired family: the one issue is at `viewKind`', () => {
    const parsed = ViewItemSchema.safeParse(asViewItem(CONTROL));
    expect((parsed.error?.issues ?? []).map((i) => i.path)).toEqual([['viewKind']]);
  });
});
