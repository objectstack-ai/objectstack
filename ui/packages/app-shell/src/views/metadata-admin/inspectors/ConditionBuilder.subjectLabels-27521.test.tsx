// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ConditionBuilder — a field subject reads by its label (objectstack#27521,
 * Studio row 26).
 *
 * The Validations pillar's "Reject the save when…" listed `record.estimated_hours`
 * under the placeholder "field / context", while the list-view filter in the
 * same product showed labels. A field subject now reads by its label, with the
 * spelling the CEL uses beside it; the compiled CEL is unchanged. A field with
 * no label keeps its spelling, and the context subjects are as before. Labels
 * are the default (objectstack#34122); a mount that must list spellings passes
 * `labelSubjects={false}`.
 */

// The builder reaches a dynamic `import()` of each module below: its first load
// is paid here, at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@object-ui/core';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]), withPreviewDrafts() { return this; } },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ConditionBuilder } from './ConditionBuilder';
import { t } from '../i18n';

afterEach(cleanup);

const FIELDS = [
  { name: 'estimated_hours', label: 'Estimated Hours', type: 'number' },
  { name: 'code', type: 'text' },
];

function mount(includePrevious = false, labels = true) {
  const onChange = vi.fn();
  render(
    <ConditionBuilder
      value=""
      onCommit={onChange}
      fields={FIELDS}
      subjects={includePrevious ? { includePrevious: true } : undefined}
      labelSubjects={labels}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: t('engine.inspector.condition.add', 'en-US') }));
  return { onChange };
}

async function openSubjects() {
  const trigger = screen.getAllByRole('combobox')[0];
  expect(trigger).toHaveTextContent(t('engine.inspector.condition.subjectPlaceholder', 'en-US'));
  fireEvent.click(trigger);
  return within(await screen.findByRole('listbox')).getAllByRole('option');
}

describe('ConditionBuilder · field subjects read by label (objectstack#27521)', () => {
  it('a labelled field reads by its label with its spelling beside it; an unlabelled one by its spelling', async () => {
    mount();
    const options = await openSubjects();
    const texts = options.map((o) => o.textContent);
    expect(texts).toContain('Estimated Hours record.estimated_hours');
    expect(texts).toContain('record.code');
    // The context subjects are unchanged.
    expect(texts).toContain('user.id');
  });

  it('picking the labelled field still compiles to its CEL spelling', async () => {
    const { onChange } = mount();
    const options = await openSubjects();
    fireEvent.click(options.find((o) => o.textContent?.startsWith('Estimated Hours'))!);
    fireEvent.change(screen.getByPlaceholderText(t('engine.inspector.condition.valuePlaceholder', 'en-US')), {
      target: { value: '40' },
    });
    expect(JSON.stringify(onChange.mock.calls.at(-1)?.[0])).toContain('record.estimated_hours');
  });

  it('a previous-value subject names the field and that it is the value before the change', async () => {
    mount(true);
    const texts = (await openSubjects()).map((o) => o.textContent);
    expect(texts).toContain('Estimated Hours (before the change) previous.estimated_hours');
  });

  it('a mount that passes no `labelSubjects` reads labels: the default is on (objectstack#34122)', async () => {
    // Rendered here rather than through `mount`: handing `mount` an
    // `undefined` would take ITS default (`true`) and pass that explicitly,
    // so the builder's own default would never be read.
    render(<ConditionBuilder value="" onCommit={vi.fn()} fields={FIELDS} />);
    fireEvent.click(screen.getByRole('button', { name: t('engine.inspector.condition.add', 'en-US') }));
    const texts = (await openSubjects()).map((o) => o.textContent);
    expect(texts).toContain('Estimated Hours record.estimated_hours');
    expect(texts).toContain('record.code');
  });

  it('a label that only repeats the field name is no label: the field reads as its spelling (objectstack#34122)', async () => {
    // The object-field catalog fills an unlabelled field's label with its name.
    render(
      <ConditionBuilder value="" onCommit={vi.fn()} fields={[{ name: 'code', label: 'code', type: 'text' }]} />,
    );
    fireEvent.click(screen.getByRole('button', { name: t('engine.inspector.condition.add', 'en-US') }));
    const option = (await openSubjects()).find((o) => o.textContent?.includes('record.code'))!;
    expect(option.textContent).toBe('record.code');
    expect(option.querySelector('.text-muted-foreground')).toBeNull();
  });

  it('CONTROL — a mount that opts out of labels lists the spellings', async () => {
    mount(false, false);
    const texts = (await openSubjects()).map((o) => o.textContent);
    expect(texts).toContain('record.estimated_hours');
    expect(texts.some((x) => x?.includes('Estimated Hours'))).toBe(false);
  });
});

describe('ConditionBuilder · the subject list is searched by typing (objectstack#47388)', () => {
  const VISITOR = [
    { name: 'visitor_name', label: '访客姓名', type: 'text' },
    { name: 'deposit', label: '押金', type: 'number' },
    { name: 'company', label: '公司', type: 'text' },
  ];
  const valueBox = () => screen.getByPlaceholderText(t('engine.inspector.condition.valuePlaceholder', 'en-US'));
  const subject = () => screen.getByRole('combobox', { name: t('engine.inspector.condition.subjectPlaceholder', 'en-US') });

  it.each([
    ['its label', '押金'],
    ['its machine name', 'depo'],
  ])('typing %s in the open list leaves that field, Enter picks it, the value box is unchanged', async (_by, typed) => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<ConditionBuilder value={"record.company == 'Acme'"} onCommit={onCommit} fields={VISITOR} />);
    await user.click(valueBox());
    await user.click(screen.getAllByRole('combobox')[0]);
    await user.keyboard(typed);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['押金 record.deposit']);
    expect(valueBox()).toHaveValue('Acme');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('option')).toBeNull();
    expect(subject()).toHaveTextContent('押金 record.deposit');
    expect(onCommit.mock.calls.at(-1)?.[0]).toContain('record.deposit');
    // Typed right after the pick: the closed list has given the focus to its trigger.
    await user.keyboard('公司');
    expect(valueBox()).toHaveValue('Acme');
  });

  it('a name no subject has cannot be picked', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<ConditionBuilder value={"record.company == 'Acme'"} onCommit={onCommit} fields={VISITOR} />);
    await user.click(subject());
    await user.keyboard('no_such_field{Enter}');
    expect(screen.queryByRole('option')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('a stored subject the list does not have still shows, is listed, and nothing is written by opening it', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<ConditionBuilder value={"record.gone == 'Acme'"} onCommit={onCommit} fields={VISITOR} />);
    expect(subject()).toHaveTextContent(/^record\.gone$/);
    await user.click(subject());
    expect(screen.getAllByRole('option').at(-1)).toHaveTextContent(/^record\.gone$/);
    await user.keyboard('{Escape}');
    expect(subject()).toHaveTextContent(/^record\.gone$/);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each([
    ['a labelled field', "record.company == 'Acme'"],
    ['a stored field the list does not have', "record.gone == 'Acme'"],
    ['an ordering comparison stored without a null test', 'record.deposit > 500'],
  ])('Enter pressed right after the list opens writes nothing: %s', async (_what, stored) => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<ConditionBuilder value={stored} onCommit={onCommit} fields={VISITOR} />);
    const before = subject().textContent;
    for (const open of ['click', '{Enter}', ' ']) {
      if (open === 'click') await user.click(subject());
      else await user.keyboard(open);
      expect(screen.getAllByRole('option').length).toBeGreaterThan(1);
      await user.keyboard('{Enter}');
      if (screen.queryByRole('option')) await user.keyboard('{Escape}');
      expect(subject()).toHaveTextContent(before!);
      expect(subject()).toHaveFocus();
    }
    expect(onCommit).not.toHaveBeenCalled();
  });
});
