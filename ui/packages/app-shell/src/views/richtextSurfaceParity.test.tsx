/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectui#4250 — the CROSS-SURFACE control. Four sets across three packages
 * decide how a long-form field is placed, each matched against the RAW type,
 * and each spelled the rich-text type in a way `@objectstack/spec` rejects
 * (`rich_text` / `rich-text` — typo keys in the spec's own `suggestFieldType`
 * table, never a producer's output). The card's warning was that fixing only
 * some of them is WORSE than the uniform gap, because then the detail page and
 * the form disagree about the same field.
 *
 * So this file asks all three placement rules about ONE shared fixture field,
 * from the package that depends on every one of them.
 *
 * READ THIS BEFORE TREATING A GREEN RUN AS PROOF OF THE FIX: the parity
 * assertions here were green BEFORE the fix too — the four sets were uniformly
 * wrong, which is agreement of a kind. Their job is to go red on a HALF fix,
 * and that is how they were verified (reverting one set alone turns
 * `agree on EVERY spec field type` red). The red-before-green-after pins for
 * the fix itself live in each package: `autoLayout.wideSpelling.test.ts` in
 * plugin-detail / plugin-form, and `RelatedList.longFormColumns.test.tsx` for
 * the rendered column set.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FieldSchema, FieldType } from '@objectstack/spec/data';
import type { DetailViewSection } from '@object-ui/types';
import { enumOptions } from '@object-ui/test-support';
import { DetailSection, isWideFieldType as detailIsWide } from '@object-ui/plugin-detail';
import { isWideFieldType as formIsWide, resolveColSpan } from '@object-ui/plugin-form';
import { isSecondaryField } from './RecordDetailView';
import { toFormFieldType } from './studio-design/formFieldType';

/**
 * The spec's own `FieldType` vocabulary.
 *
 * The wrapper walk is `@object-ui/test-support`'s shared reader (objectui#6924);
 * the THROW stays HERE, because the reader deliberately answers `[]` rather than
 * raising and this read is module-scope. What it replaces was a NON-OPTIONAL
 * cast of the enum node to an options-bearing shape, spread directly — which
 * failed LOUDLY the moment the cast stopped holding (spreading `undefined`
 * throws), so a bare `enumOptions` call here would have traded a loud failure
 * for a silently empty vocabulary: the derived assertions below would then pass
 * over nothing. That trade is the regression objectui#7025 exists to refuse.
 * (The retired spelling is deliberately NOT quoted here: the card's enumeration
 * instrument is a grep for it, and a comment carrying the literal text makes
 * every future re-derivation of this population read a false positive.)
 */
const readSpecTypes = (): readonly string[] => {
  const options = enumOptions(FieldType);
  if (options.length === 0) {
    throw new Error('could not read FieldType.options from @objectstack/spec');
  }
  return options;
};

const SPEC_TYPES: readonly string[] = readSpecTypes();

/**
 * ONE fixture, read by all three rules. `body` is the field the card is about;
 * `subject` is the narrow control that must stay primary and narrow everywhere.
 */
const OBJECT_FIELDS: Record<string, { type: string; label: string }> = {
  subject: { type: 'text', label: 'Subject' },
  body: { type: 'richtext', label: 'Body' },
  notes: { type: 'markdown', label: 'Notes' },
};

describe('richtext placement — one field, three surfaces (#4250)', () => {
  it('the fixture is spelled the way the spec spells it', () => {
    // The derivation that makes everything below meaningful: if this type name
    // is not in the spec vocabulary, no producer can emit it and every
    // assertion underneath is vacuous — which is exactly how the previous
    // `isWideFieldType('rich-text')` pin stayed green over a dead rule.
    expect(SPEC_TYPES).toContain(OBJECT_FIELDS.body.type);
    expect(SPEC_TYPES).toContain(OBJECT_FIELDS.notes.type);
  });

  it('the SAME richtext field is wide in the detail view and in the form', () => {
    const type = OBJECT_FIELDS.body.type;
    expect(detailIsWide(type)).toBe(true);
    expect(formIsWide(type)).toBe(true);
    expect(detailIsWide(type)).toBe(formIsWide(type));
  });

  it('the SAME richtext field is secondary on the record detail page', () => {
    expect(isSecondaryField('body', OBJECT_FIELDS.body)).toBe(true);
    // The narrow control: a plain text field stays primary…
    expect(isSecondaryField('subject', OBJECT_FIELDS.subject)).toBe(false);
    // …and is narrow on both layout surfaces.
    expect(detailIsWide(OBJECT_FIELDS.subject.type)).toBe(false);
    expect(formIsWide(OBJECT_FIELDS.subject.type)).toBe(false);
  });

  it('markdown — the sibling the card asked about — is placed identically', () => {
    const type = OBJECT_FIELDS.notes.type;
    expect(detailIsWide(type)).toBe(true);
    expect(formIsWide(type)).toBe(true);
    expect(isSecondaryField('notes', OBJECT_FIELDS.notes)).toBe(true);
  });

  it('the detail and form auto-layouts agree on EVERY spec field type', () => {
    // The card's warning, mechanized. Green before the fix and green after;
    // it fails the moment one of the two sets moves without the other.
    const disagreements = SPEC_TYPES.filter((t) => detailIsWide(t) !== formIsWide(t));
    expect(disagreements).toEqual([]);
  });

  it('no surface answers to a spelling the spec rejects', () => {
    // Dropped, not carried alongside (the ruling on #4250) — asserted on all
    // three surfaces at once so a "defensive" re-add cannot slip back into one.
    for (const dead of ['rich-text', 'rich_text']) {
      expect(SPEC_TYPES).not.toContain(dead);
      expect(detailIsWide(dead)).toBe(false);
      expect(formIsWide(dead)).toBe(false);
      expect(isSecondaryField('body', { type: dead, label: 'Body' })).toBe(false);
    }
  });
});

/**
 * objectstack#37789 N2 — the DECLARED rules, read where each surface reads them.
 *
 * The block above compares the type-only sets, and stays green while the two
 * surfaces differ on purpose for a declaration: the form widens a `repeater`
 * on its declared type (objectstack#37677), which the detail view does not,
 * and both widen a `file` / `image` field that declares `multiple: true`. Here
 * each surface is asked about one object-field declaration the way it asks at
 * run time — the form through `resolveColSpan` with the object field in the
 * stash (as the record form and the designer canvas pass it), the detail view
 * by drawing a two-column `DetailSection` over the object schema — so the
 * intended difference is named, and a drift in either direction goes red.
 */
describe('declared placement — one declaration, two surfaces (objectstack#37789)', () => {
  afterEach(() => cleanup());

  const COLUMNS = 2;

  /** The form's `span: 'auto'` answer for one object-field declaration. */
  const formWide = (decl: { type: string; multiple?: boolean }): boolean =>
    resolveColSpan({ name: 'f', type: toFormFieldType(decl.type), field: decl }, COLUMNS) >= COLUMNS;

  const DECLARED: Record<string, { type: string; label: string; multiple?: boolean }> = {
    invoices: { type: 'file', label: 'Invoices', multiple: true },
    photos: { type: 'image', label: 'Photos', multiple: true },
    receipt: { type: 'file', label: 'Receipt' },
    lines: { type: 'repeater', label: 'Lines' },
    subject: { type: 'text', label: 'Subject' },
  };

  const DATA: Record<string, unknown> = {
    invoices: [
      { name: 'taxi-invoice.pdf', url: '/files/1' },
      { name: 'hotel-invoice.pdf', url: '/files/2' },
    ],
    photos: [{ name: 'a.png', url: '/files/3' }],
    receipt: { name: 'receipt.pdf', url: '/files/4' },
    lines: [{ sku: 'A-1', qty: 2 }],
    subject: 'Trip to Shanghai',
  };

  /** Whether the detail view's two-column grid gives `name` the whole row. */
  function detailWide(name: string): boolean {
    const section = {
      columns: COLUMNS,
      fields: Object.entries(DECLARED).map(([n, d]) => ({ name: n, label: d.label, type: d.type })),
    } as unknown as DetailViewSection;
    render(<DetailSection section={section} data={DATA} objectSchema={{ fields: DECLARED }} />);
    const cell = screen.getByText(DECLARED[name].label, { exact: true }).closest('div.group');
    if (!(cell instanceof HTMLElement)) throw new Error(`no detail grid cell for ${name}`);
    const wide = cell.className.split(/\s+/).includes('md:col-span-2');
    cleanup();
    return wide;
  }

  it('the declarations are spelled the way the spec spells them', () => {
    for (const decl of Object.values(DECLARED)) expect(SPEC_TYPES).toContain(decl.type);
  });

  it('a `file` / `image` field declaring `multiple: true` takes the row on both surfaces', () => {
    for (const name of ['invoices', 'photos']) {
      expect(formWide(DECLARED[name])).toBe(true);
      expect(detailWide(name)).toBe(true);
    }
  });

  it('CONTROL — a single `file` field and a plain field keep one cell on both surfaces', () => {
    for (const name of ['receipt', 'subject']) {
      expect(formWide(DECLARED[name])).toBe(false);
      expect(detailWide(name)).toBe(false);
    }
  });

  it('a `repeater` takes the row on the form and one cell on the detail view, by design', () => {
    // The form's declared leg (objectstack#37677); the detail view has none.
    expect(formWide(DECLARED.lines)).toBe(true);
    expect(detailWide('lines')).toBe(false);
  });

  it('over EVERY spec field type, the declared form rule parts from the detail view at `repeater` alone', () => {
    // A declaration with no `multiple`: the detail view's answer for it is its
    // type-only answer (its multi-file leg needs `multiple: true`), so this
    // walks the whole vocabulary without a render.
    const parted = SPEC_TYPES.filter((type) => formWide({ type }) !== detailIsWide(type));
    expect(parted).toEqual(['repeater']);
    // And on every type that may declare `multiple: true` (the spec's own
    // refusal decides: `FieldSchema` refuses it at `multiple` elsewhere), it
    // widens the form's answer for the upload types alone, the two the detail
    // view widens too (drawn above).
    const declarable = SPEC_TYPES.filter((type) => {
      const parsed = FieldSchema.safeParse({ name: 'f', label: 'F', type, multiple: true });
      return parsed.success || !parsed.error.issues.some((issue) => issue.path[0] === 'multiple');
    });
    expect(declarable).toEqual(expect.arrayContaining(['file', 'image']));
    const byMultiple = declarable.filter((type) => formWide({ type, multiple: true }) && !formWide({ type }));
    expect(byMultiple.sort()).toEqual(['file', 'image']);
  });
});
