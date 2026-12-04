// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39350 — the Studio field-layout designer shows what the form
 * will show, and its group controls read as an admin expects.
 *
 *  - A `radio` field's card lists its choices with a round mark each, and a
 *    `checkboxes` field's with a square mark, because the record form draws
 *    both as a list of choices (`RadioField`, `CheckboxesField`), never as the
 *    dropdown the canvas drew before.
 *  - Entering a group's title selects the whole name, so typing replaces it.
 *  - The group inspector's related-table picker is not labelled with the spec
 *    key it writes.
 *  - The metadata-admin object canvas's field stub draws the same choice list
 *    for `radio` and `checkboxes`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ObjectFormDesigner } from './ObjectFormDesigner';
import { FieldStub } from '../metadata-admin/previews/FieldStub';
import { t } from '../metadata-admin/i18n';

afterEach(cleanup);

const OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'high', label: 'High' },
  { value: 'urgent' },
];

function cardOf(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[aria-roledescription]');
  if (!(card instanceof HTMLElement)) throw new Error(`no card for ${label}`);
  return card;
}

function renderDesigner(draft: Record<string, unknown>) {
  return render(
    <ObjectFormDesigner
      draft={draft}
      systemFieldNames={new Set()}
      onChange={vi.fn()}
      onSelectField={() => {}}
      onSelectGroup={() => {}}
    />,
  );
}

describe('a choice field previews as the list the record form draws (objectstack#39350)', () => {
  it('`radio` lists every choice with a round mark, and draws no dropdown', () => {
    renderDesigner({ name: 'work_order', fields: [{ name: 'priority', type: 'radio', label: 'Priority', options: OPTIONS }] });
    const card = cardOf('Priority');
    const list = card.querySelector('[data-choice-control]');
    expect(list).toHaveAttribute('data-choice-control', 'radio');
    // An option with no label reads as its value, as `optionDisplayLabel` has it.
    expect(Array.from(list!.children).map((row) => row.textContent)).toEqual(['Low', 'High', 'urgent']);
    expect(card).not.toHaveTextContent(t('engine.studio.designer.select', 'en-US'));
  });

  it('`checkboxes` lists every choice with a square mark', () => {
    renderDesigner({ name: 'work_order', fields: [{ name: 'tags', type: 'checkboxes', label: 'Tags', options: OPTIONS }] });
    const list = cardOf('Tags').querySelector('[data-choice-control]');
    expect(list).toHaveAttribute('data-choice-control', 'checkbox');
    expect(list!.children).toHaveLength(OPTIONS.length);
  });

  it('`select` still previews a dropdown', () => {
    renderDesigner({ name: 'work_order', fields: [{ name: 'stage', type: 'select', label: 'Stage', options: OPTIONS }] });
    const card = cardOf('Stage');
    expect(card.querySelector('[data-choice-control]')).toBeNull();
    expect(card).toHaveTextContent(t('engine.studio.designer.select', 'en-US'));
  });
});

describe('entering a group title selects the whole name (objectstack#39350)', () => {
  const draft = {
    name: 'work_order',
    fields: [{ name: 'title', type: 'text', label: 'Title' }],
    fieldGroups: [{ key: 'repair', label: 'Repair info', fields: ['title'] }],
  };

  it('focus selects the whole name, and the focusing click does not collapse it', () => {
    renderDesigner(draft);
    const input = screen.getByRole('textbox', { name: t('engine.studio.designer.group.nameLabel', 'en-US') }) as HTMLInputElement;

    fireEvent.mouseDown(input);
    input.focus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Repair info'.length);
    // The mouseup of the focusing click is swallowed: its default action is
    // what would put a caret where the pointer was.
    expect(fireEvent.mouseUp(input)).toBe(false);

    // A later click on the input being edited places the caret as usual.
    fireEvent.mouseDown(input);
    expect(fireEvent.mouseUp(input)).toBe(true);
  });

  it('keyboard focus selects the whole name too', () => {
    renderDesigner(draft);
    const input = screen.getByRole('textbox', { name: t('engine.studio.designer.group.nameLabel', 'en-US') }) as HTMLInputElement;
    input.focus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Repair info'.length]);
  });
});

describe('the group inspector does not label a control with its spec key (objectstack#39350)', () => {
  it.each(['en-US', 'zh-CN'])('%s: the related-table picker label does not name `relatedList`', (locale) => {
    const label = t('engine.studio.designer.group.relatedListLabel', locale);
    expect(label).not.toBe('engine.studio.designer.group.relatedListLabel');
    expect(label).not.toMatch(/relatedList/i);
  });
});

describe('the metadata-admin field stub draws a choice field as the list the record form draws (objectstack#39350)', () => {
  const stubOptions = [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }, { value: 'urgent' }];

  it('`radio` lists every choice with a round mark, and draws no dropdown', () => {
    const { container } = render(<FieldStub type="radio" options={stubOptions} locale="en-US" />);
    const list = container.querySelector('[data-choice-control]');
    expect(list).toHaveAttribute('data-choice-control', 'radio');
    expect(Array.from(list!.children).map((row) => row.textContent)).toEqual(['Low', 'High', 'urgent']);
    expect(container.querySelector('svg.lucide-chevron-down')).toBeNull();
  });

  it('`checkboxes` lists every choice with a square mark', () => {
    const { container } = render(<FieldStub type="checkboxes" options={stubOptions} locale="en-US" />);
    const list = container.querySelector('[data-choice-control]');
    expect(list).toHaveAttribute('data-choice-control', 'checkbox');
    expect(list!.children).toHaveLength(stubOptions.length);
  });

  it('`select` still draws a dropdown', () => {
    const { container } = render(<FieldStub type="select" options={stubOptions} locale="en-US" />);
    expect(container.querySelector('[data-choice-control]')).toBeNull();
    expect(container).toHaveTextContent('Low');
  });
});
