// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The All-metadata form's object-reference picker (`ref:object`, e.g. Page →
 * Object) offers each object by its label, with the machine name as secondary
 * monospace text — the face the Studio `ObjectPicker` (flow trigger Object,
 * Lookup Related object) already draws. An object that declares no label is
 * offered by its name, once. The value written is always the name.
 *
 * Two levels, because the defect had two halves:
 *
 *   • the PAGE — `MetadataResourceEditPage` reads the object list once and must
 *     carry each entry's label to the picker from that same response (no second
 *     list read);
 *   • the FORM — `SchemaForm` with the page type's real `createSchema`, driven
 *     through the opened list: the option text, and the value a click
 *     writes.
 *
 * objectstack#44757 — the list is one to search, business objects first, and
 * it is driven here by keyboard alone.
 */

import '@testing-library/jest-dom/vitest';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SchemaForm } from './SchemaForm';
import { loaded, type LoadState } from './loadState';
import { registerBuiltinAnchors } from './anchors';
import { resolveResourceConfig } from './registry';

registerBuiltinAnchors();

const LABELLED = { name: 'r5lbl_item', label: 'R5 Label Item' };
/** CONTROL: an object that declares no label. */
const UNLABELLED = 'showcase_note';

/** Open the picker's list from its trigger. */
async function openSelect(trigger: HTMLElement) {
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.queryAllByRole('option').length).toBeGreaterThan(0));
}

/**
 * The option offering object `name`, found by the name it shows — in any face,
 * so the same lookup finds it on a build that draws the bare name.
 */
function optionFor(name: string): HTMLElement {
  const el = screen.getAllByRole('option').find((o) => (o.textContent ?? '').includes(name));
  expect(el, `no option writes ${name}`).toBeTruthy();
  return el as HTMLElement;
}

/** Assert one option's face: label primary, name secondary in monospace — or the bare name, once. */
function expectFace(option: HTMLElement, name: string, label?: string) {
  const nameLine = option.querySelector('.text-muted-foreground');
  if (label) {
    expect(option).toHaveTextContent(label);
    expect(nameLine).not.toBeNull();
    expect(nameLine).toHaveTextContent(name);
    expect(nameLine).toHaveClass('font-mono', 'text-muted-foreground');
    // Label first: the primary text is the label, not the name.
    expect((option.textContent ?? '').trim().startsWith(label)).toBe(true);
  } else {
    expect(nameLine).toBeNull();
    expect((option.textContent ?? '').trim()).toBe(name);
  }
}

afterEach(cleanup);

describe('ref:object in SchemaForm (Page → Object) offers labels over machine names', () => {
  const page = resolveResourceConfig('page');

  function renderPageCreateForm(onChange: (v: Record<string, unknown>) => void) {
    return render(
      <SchemaForm
        schema={page.createSchema}
        value={{}}
        createMode
        onChange={onChange}
        widgetContext={{
          conditionScope: 'flattened',
          objectNames: loaded([LABELLED.name, UNLABELLED]),
          objectLabels: new Map([[LABELLED.name, LABELLED.label]]),
        }}
      />,
    );
  }

  it('a labelled object: label primary, name secondary; choosing it writes the NAME', async () => {
    const onChange = vi.fn();
    renderPageCreateForm(onChange);
    const trigger = document.getElementById('mdf-object');
    expect(trigger?.getAttribute('role')).toBe('combobox');
    await openSelect(trigger as HTMLElement);

    const option = optionFor(LABELLED.name);
    expectFace(option, LABELLED.name, LABELLED.label);

    fireEvent.click(option);
    const last = onChange.mock.calls[onChange.mock.calls.length - 1]?.[0] as Record<string, unknown>;
    expect(last?.object).toBe(LABELLED.name);
  });

  it('CONTROL: an object with no label is offered by its name, once', async () => {
    renderPageCreateForm(vi.fn());
    await openSelect(document.getElementById('mdf-object') as HTMLElement);
    expectFace(optionFor(UNLABELLED), UNLABELLED);
  });
});

describe('ref:object is a list to search (objectstack#44757)', () => {
  const page = resolveResourceConfig('page');
  const NAMES = ['sys_user', 'crm_order', 'hr_order', 'crm_customer'];

  function renderField(value: Record<string, unknown>, objectNames: LoadState<string[]> = loaded(NAMES)) {
    const onChange = vi.fn();
    render(
      <SchemaForm
        schema={page.createSchema}
        value={value}
        onChange={onChange}
        widgetContext={{
          conditionScope: 'flattened',
          objectNames,
          objectLabels: new Map([
            ['sys_user', 'User'],
            ['crm_order', 'Order'],
            ['hr_order', 'Order'],
            ['crm_customer', 'Customer'],
          ]),
          objectSystemNames: new Set(['sys_user']),
        }}
      />,
    );
    const written = () => (onChange.mock.calls.at(-1)?.[0] as Record<string, unknown> | undefined)?.object;
    return { onChange, written, trigger: document.getElementById('mdf-object') as HTMLElement };
  }
  const offered = () => screen.queryAllByRole('option').map((o) => (o.textContent ?? '').trim());

  it('business objects come first, the platform\'s last under their heading, however they are served', async () => {
    const { trigger } = renderField({});
    await openSelect(trigger);
    expect(offered()).toEqual(['Order crm_order', 'Order hr_order', 'Customer crm_customer', 'User sys_user']);
    expect(screen.getByRole('group', { name: 'System objects' })).toHaveTextContent('User sys_user');
    // And while searching: `us` starts User and is only inside Customer.
    await userEvent.type(screen.getByPlaceholderText('Search objects…'), 'us');
    expect(offered()).toEqual(['Customer crm_customer', 'User sys_user']);
  });

  it('keyboard only: open, type, arrow, Enter picks; Escape closes; focus returns', async () => {
    const { trigger, written, onChange } = renderField({});
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('order{ArrowDown}{Enter}');
    expect(written()).toBe('hr_order');
    await waitFor(() => expect(trigger).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(offered().length).toBeGreaterThan(0));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(offered()).toHaveLength(0));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('at rest it says which of two objects of one label is stored, and the stored one can be cleared', async () => {
    const { trigger, onChange, written } = renderField({ object: 'hr_order' });
    expect(trigger).toHaveTextContent('Order hr_order');
    await openSelect(trigger);
    fireEvent.click(screen.getByRole('option', { name: '— None —' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(written()).toBeUndefined();
  });

  it('with an object chosen, a search that matches nothing says so, and clearing the search brings the list back', async () => {
    const { trigger, onChange } = renderField({ object: 'hr_order' });
    await openSelect(trigger);
    const search = screen.getByPlaceholderText('Search objects…');
    await userEvent.type(search, 'zzz');
    expect(offered()).toEqual([]);
    expect(screen.getByRole('listbox')).toHaveTextContent('No object matches. Choose one from the list.');
    await userEvent.clear(search);
    expect(offered()).toEqual(['— None —', 'Order crm_order', 'Order hr_order', 'Customer crm_customer', 'User sys_user']);
    expect(screen.getByRole('listbox')).not.toHaveTextContent('No object matches.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a stored name the list does not hold is shown as it is, and opening the list writes nothing', async () => {
    const { trigger, onChange } = renderField({ object: 'gone_object' });
    expect(trigger).toHaveTextContent('gone_object');
    await openSelect(trigger);
    await userEvent.keyboard('{Escape}');
    expect(onChange).not.toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/* The page: the label travels from the one object-list read                  */
/* -------------------------------------------------------------------------- */

const SOURCE_OBJECT = 'showcase_account';
const EFFECTIVE = { name: SOURCE_OBJECT, label: 'Account', object: SOURCE_OBJECT };
const LAYERED = {
  code: { ...EFFECTIVE, _packageId: 'com.example.showcase', _provenance: 'package' },
  overlay: null,
  effective: { ...EFFECTIVE },
  provenance: 'package',
  packageId: 'com.example.showcase',
  editable: true,
  deletable: true,
  resettable: true,
};

const mockClient = {
  list: vi.fn(async (type: string) =>
    type === 'object' ? [{ name: LABELLED.name, label: LABELLED.label }, { name: UNLABELLED }] : [],
  ),
  get: vi.fn(async () => ({ fields: {}, actions: [] })),
  listDrafts: vi.fn(async () => []),
  getDraft: vi.fn(async () => null),
  layered: vi.fn(async () => LAYERED),
  reset: vi.fn(async () => ({ success: true })),
  references: vi.fn(async () => []),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [
        {
          type: 'page',
          name: 'page',
          label: 'Page',
          allowEnvironmentOverlay: true,
          allowRuntimeCreate: true,
          schema: { type: 'object', properties: { object: { type: 'string' } } },
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';

describe('MetadataResourceEditPage (Page → Create new) carries each object label from its one list read', () => {
  beforeEach(() => vi.clearAllMocks());

  it('the picker shows the label the list answered, and the list is read once', async () => {
    render(
      <MemoryRouter initialEntries={['/metadata/page/new']}>
        <Routes>
          <Route path="/metadata/page/new" element={<MetadataResourceEditPage type="page" name="" createMode />} />
        </Routes>
      </MemoryRouter>,
    );
    // The loaded arm renders the picker's trigger (a button) under the row's id.
    const trigger = await waitFor(
      () => {
        const el = document.getElementById('mdf-object');
        expect(el?.getAttribute('role')).toBe('combobox');
        return el as HTMLElement;
      },
      { timeout: 5000 },
    );
    await openSelect(trigger);

    expectFace(optionFor(LABELLED.name), LABELLED.name, LABELLED.label);
    expectFace(optionFor(UNLABELLED), UNLABELLED);
    // No second object-list fetch: the labels came from the read the names did.
    expect(mockClient.list.mock.calls.filter(([type]) => type === 'object')).toHaveLength(1);
  });
});
