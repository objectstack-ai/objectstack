// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43580 — the closed set of screen field types is what `ScreenView`
 * can draw. The spec holds the list (`SCREEN_FIELD_TYPES`) and the renderer
 * holds the controls, in two packages, so this pin draws every member: a type
 * joining the set with no control behind it would be the plain text input an
 * unknown word used to draw, and fails here.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { SCREEN_FIELD_TYPES } from '@objectstack/spec/browser-safe';
// Module scope, per AGENTS.md 测试纪律: the lazy widget factories resolve here,
// before any test's `findBy` budget.
import '@object-ui/fields';
import { ScreenView, type ScreenSpec } from './ScreenView';
// Pays these lazy first loads at collection, never inside a clocked case.
import '@objectstack/formula/eval-permissions';

afterEach(cleanup);

type ScreenFieldType = (typeof SCREEN_FIELD_TYPES)[number];
type Field = NonNullable<ScreenSpec['fields']>[number];

/** The control each type draws, as its element in the field. Keyed by every member, so a new one fails to compile. */
const CONTROL: Record<ScreenFieldType, { beside?: Partial<Field>; selector: string }> = {
  text: { selector: 'input[type="text"]' },
  // One-line text inputs; what they add is the resume's value check.
  url: { selector: 'input[type="text"]' },
  phone: { selector: 'input[type="text"]' },
  email: { selector: 'input[type="email"]' },
  textarea: { selector: 'textarea' },
  markdown: { selector: 'textarea' },
  number: { selector: 'input[type="number"]' },
  currency: { selector: 'input[type="number"]' },
  percent: { selector: 'input[type="number"]' },
  date: { selector: '[data-slot="date-picker"]' },
  datetime: { selector: '[data-slot="date-picker"]' },
  boolean: { selector: '[role="checkbox"]' },
  checkbox: { selector: '[role="checkbox"]' },
  select: { beside: { options: [{ value: 'a', label: 'A' }] }, selector: '[role="combobox"]' },
  lookup: { beside: { reference: 'crm_account' }, selector: '[role="combobox"], button' },
  file: { selector: 'input[type="file"]' },
  record_link: { beside: { reference: 'crm_account', defaultValue: 'a1' }, selector: ':scope :not(input)' },
};

function draw(field: Field) {
  return render(
    <ScreenView screen={{ nodeId: 'n1', title: 'Step', fields: [field] } as ScreenSpec} values={{}} onValueChange={() => {}} />,
  );
}

describe('objectstack#43580 — every screen field type has a control', () => {
  it.each(SCREEN_FIELD_TYPES)('`%s`', async (type) => {
    const { beside, selector } = CONTROL[type];
    const { container } = draw({ name: 'x', label: 'Field X', type, ...beside } as Field);
    await expect.poll(() => container.querySelector(selector), { timeout: 4000 }).not.toBeNull();
    const drawsTextBox = selector === 'input[type="text"]';
    if (!drawsTextBox && !selector.includes('date-picker')) {
      expect(container.querySelector('input[type="text"]')).toBeNull();
    }
  });

  it('CONTROL — a word outside the set, from a run paused before it closed, still draws a text input', () => {
    for (const type of ['文本', 'rating', 'slider']) {
      const { container, unmount } = draw({ name: 'x', label: 'Field X', type } as Field);
      expect(container.querySelector('input[type="text"]'), type).not.toBeNull();
      unmount();
    }
    expect(screen.queryByRole('slider')).toBeNull();
  });
});
