// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39439 items 3 and 4 — the `field-multi` add picker (a knowledge
 * source's *Content fields*, and every other ordered field list the generic
 * editor draws).
 *
 * Item 3: the picker offered the columns the platform injects for its own
 * bookkeeping (`organization_id`, the `__search` companion,
 * `owning_business_unit_id`) beside the business fields. It now drops the field
 * the Data rail drops, by the one predicate the Studio uses
 * (`isStudioHiddenSystemField`: `system` AND `hidden`). A system field the
 * platform does NOT hide (`created_by`, `updated_at`, `owner`) stays offered,
 * and a hidden system field already stored stays listed with its label.
 *
 * Item 4: the picker was a select with no search box, so typing while it was
 * open was not a search, and the walkthrough's keystrokes landed in the label
 * input instead. The add picker is now the Studio's searchable field combo
 * (`InspectorComboField`): opening it puts the caret in its own search box, so
 * what the author types filters the fields and reaches no other input.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WIDGETS } from './widgets';
import { loaded } from './loadState';
import { objectCatalogOf } from './ResourceEditPage';
// The source under test reaches a dynamic `import('@objectstack/lint')`: pay its
// load at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';

afterEach(cleanup);

/** A served object document as `client.get('object', …)` answers it. */
const SERVED = {
  name: 'bao_xiu_dan',
  fields: {
    title: { type: 'text', label: '标题' },
    guzhang_miaoshu: { type: 'textarea', label: '故障描述' },
    guzhang_leixing: { type: 'select', label: '故障类型' },
    owner: { type: 'lookup', label: '负责人', system: true },
    created_by: { type: 'lookup', label: '创建人', system: true, readonly: true },
    updated_at: { type: 'datetime', label: '更新时间', system: true, readonly: true },
    organization_id: { type: 'lookup', label: '组织', system: true, hidden: true },
    owning_business_unit_id: { type: 'lookup', label: 'Owning Business Unit', system: true, hidden: true },
    __search: { type: 'textarea', label: 'Search Index', system: true, hidden: true },
    // An author's OWN hidden field is still theirs to pick.
    internal_note: { type: 'text', label: '内部备注', hidden: true },
  },
};

const FieldMulti = WIDGETS['field-multi'];

function Host({ initial = [] as string[] }: { initial?: string[] }) {
  const [label, setLabel] = React.useState('');
  const [value, setValue] = React.useState<unknown>(initial);
  return (
    <div>
      <input aria-label="标签" value={label} onChange={(e) => setLabel(e.target.value)} />
      <FieldMulti
        schema={{ type: 'array', items: { type: 'string' } }}
        value={value}
        onChange={setValue}
        context={{ conditionScope: 'flattened', objectFields: loaded(objectCatalogOf(SERVED).fields) }}
      />
      <output data-testid="picked">{JSON.stringify(value)}</output>
    </div>
  );
}

const addPicker = () => screen.getByRole('combobox', { name: 'Add field…' });

async function offeredNames(user: ReturnType<typeof userEvent.setup>): Promise<string> {
  await user.click(addPicker());
  const options = await screen.findAllByRole('option');
  return options.map((o) => o.textContent ?? '').join(' | ');
}

describe('item 3 — the add picker leaves out the columns the platform injects and hides', () => {
  it('offers business fields and the system fields the platform does not hide, never organization_id / __search / owning_business_unit_id', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const offered = await offeredNames(user);
    for (const kept of ['title', 'guzhang_miaoshu', 'owner', 'created_by', 'updated_at', 'internal_note']) {
      expect(offered).toContain(kept);
    }
    for (const dropped of ['organization_id', 'owning_business_unit_id', '__search']) {
      expect(offered).not.toContain(dropped);
    }
  });

  it('a hidden system field already stored stays listed, by its label, and removable', () => {
    render(<Host initial={['title', 'organization_id']} />);
    expect(screen.getByText('组织')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove organization_id' })).toBeInTheDocument();
  });

  it('the catalog carries the two marks as booleans only, and only when set', () => {
    const fields = objectCatalogOf({ fields: { a: { system: true, hidden: true }, b: { system: 'yes', hidden: 1 }, c: {} } }).fields;
    expect(fields.find((f) => f.name === 'a')).toMatchObject({ system: true, hidden: true });
    expect(fields.find((f) => f.name === 'b')).not.toHaveProperty('system');
    expect(fields.find((f) => f.name === 'b')).not.toHaveProperty('hidden');
    expect(fields.find((f) => f.name === 'c')).toEqual({ name: 'c', label: undefined, type: undefined });
  });
});

describe('item 4 — typing while the add picker is open searches it and reaches no other input', () => {
  it('the keystrokes go to the picker’s own search box, filter the fields, and Enter adds the match', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const labelInput = screen.getByRole('textbox', { name: '标签' });
    await user.click(labelInput);
    await user.keyboard('报修故障库');
    await user.click(addPicker());
    await user.keyboard('故障');

    // Nothing reached the field the author had focused before.
    expect(labelInput).toHaveValue('报修故障库');
    // The picker took the caret, and its search narrowed the list.
    const search = screen.getByPlaceholderText('Search fields…');
    expect(search).toHaveFocus();
    expect(search).toHaveValue('故障');
    const listed = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(listed).toHaveLength(2);
    expect(listed.join(' | ')).toContain('故障描述');
    expect(listed.join(' | ')).toContain('故障类型');

    await user.keyboard('{Enter}');
    expect(screen.getByTestId('picked')).toHaveTextContent('["guzhang_miaoshu"]');
    expect(labelInput).toHaveValue('报修故障库');
  });

  it('a search matching nothing says so instead of offering a typed name', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(addPicker());
    await user.keyboard('zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No matching fields.')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('picked')).toHaveTextContent('[]');
  });

  it('with every offered field added the picker is disabled and says so', () => {
    render(<Host initial={['title', 'guzhang_miaoshu', 'guzhang_leixing', 'owner', 'created_by', 'updated_at', 'internal_note']} />);
    expect(addPicker()).toBeDisabled();
    expect(within(addPicker()).getByText('All fields added')).toBeInTheDocument();
  });
});
