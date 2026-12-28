// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46170: an inline lookup input names its object in the panel. The
 * schema refuses one without `reference`, and the panel offers the type.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ActionSchema } from '@objectstack/spec/ui';

const OBJECTS: Record<string, unknown> = {
  invoice: {
    name: 'invoice',
    fields: {
      account: { type: 'lookup', label: 'Account', reference: 'account' },
      email: { type: 'email', label: 'Email' },
    },
  },
};
const state = vi.hoisted(() => ({ metadataClient: {} as Record<string, unknown> }));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));
Object.assign(state.metadataClient, {
  get: vi.fn(async (_type: string, name: string) => OBJECTS[name]),
  list: vi.fn(async () => [
    { name: 'account', label: 'Account' },
    { name: 'contact', label: 'Contact' },
  ]),
  withPreviewDrafts: () => state.metadataClient,
});

import { ActionDefaultInspector } from './ActionDefaultInspector';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

beforeAll(() => {
  // Radix Select reads pointer capture and scrolls the open item into view; jsdom has neither.
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!(m in Element.prototype)) {
      (Element.prototype as unknown as Record<string, unknown>)[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

type Draft = Record<string, unknown>;
type Param = Record<string, unknown>;

const seen: { draft: Draft } = { draft: {} };
/** What a save sends: JSON drops an undefined key. */
const sent = (): Draft => JSON.parse(JSON.stringify(seen.draft));
const sentParam = () => (sent().params as Param[])[0];

/** The spec's refusals of what a save sends, each as its code and path. */
function refusals(): string[] {
  const parsed = ActionSchema.safeParse(sent());
  return parsed.success ? [] : parsed.error.issues.map((i) => `${i.code} ${i.path.join('.')}`);
}

function mount(params: Param[], readOnly = false) {
  function Host() {
    const [draft, setDraft] = React.useState<Draft>({
      name: 'assign_invoice',
      label: 'Assign',
      objectName: 'invoice',
      type: 'script',
      locations: ['record_page'],
      body: { language: 'js', source: 'return { ok: true };' },
      params,
    });
    seen.draft = draft;
    return (
      <ActionDefaultInspector
        type="action"
        name="assign_invoice"
        locale={'en-US' as never}
        readOnly={readOnly}
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
      />
    );
  }
  render(<Host />);
}

const LABEL = 'Related object';
const picker = () => screen.getByRole('combobox', { name: LABEL });

/** The input's own Type list, found by the value it shows. */
async function changeType(from: string, to: string) {
  const trigger = screen.getAllByRole('combobox').filter((el) => el.textContent === from).at(-1)!;
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name: to }));
}

async function pick(name: string) {
  fireEvent.focus(picker());
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }));
}

/** "Bind to field" is a list once the object's fields have answered. */
async function bindTo(field: string) {
  const bind = await waitFor(() => {
    const label = screen.getByText('Bind to field', { selector: 'label' });
    const list = label.parentElement!.querySelector('[role="combobox"]');
    expect(list).not.toBeNull();
    return list!;
  });
  fireEvent.pointerDown(bind, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name: field }));
}

describe('an inline lookup input in the action panel (objectstack#46170)', () => {
  it('built from the panel alone: refused without its object, accepted with it', async () => {
    mount([]);
    fireEvent.click(screen.getByRole('button', { name: 'Add input' }));
    fireEvent.change(screen.getByPlaceholderText('request-body key'), { target: { value: 'new_account' } });
    // A fresh input states no type, so its list is found from the label.
    const typeLabel = screen.getAllByText('Type', { selector: 'label' }).at(-1)!;
    fireEvent.pointerDown(typeLabel.parentElement!.querySelector('[role="combobox"]')!, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('option', { name: 'Lookup' }));
    expect(sentParam()).toStrictEqual({ name: 'new_account', type: 'lookup' });
    expect(refusals()).toEqual(['custom params.0.reference']);

    await pick('Account');
    expect(sentParam()).toStrictEqual({ name: 'new_account', type: 'lookup', reference: 'account' });
    expect(refusals()).toEqual([]);
  });

  it.each(['lookup', 'master_detail'])('a stored %s input shows its object, and another can be chosen', async (type) => {
    mount([{ name: 'target', type, reference: 'account' }]);
    // At rest the picker reads as the object's label.
    await waitFor(() => expect(picker()).toHaveValue('Account'));
    await pick('Contact');
    expect(sentParam()).toStrictEqual({ name: 'target', type, reference: 'contact' });
    expect(refusals()).toEqual([]);
  });

  it('changing the type drops the object with it', async () => {
    mount([{ name: 'target', type: 'lookup', reference: 'account' }]);
    await changeType('Lookup', 'Text');
    expect(sentParam()).toStrictEqual({ name: 'target', type: 'text' });
    expect(screen.queryByRole('combobox', { name: LABEL })).toBeNull();
    expect(refusals()).toEqual([]);
  });

  it('binding the input to a field drops the type and the object with it: the field names its own', async () => {
    mount([{ name: 'target', type: 'lookup' }]);
    await pick('Contact');
    expect(sentParam()).toStrictEqual({ name: 'target', type: 'lookup', reference: 'contact' });

    await bindTo('Account (account)');
    expect(sentParam()).toStrictEqual({ name: 'target', field: 'account' });
    expect(refusals()).toEqual([]);
  });

  // A kept `lookup` drew the email as a picker with nothing to search (objectstack#39768).
  it.each([
    ['a lookup', { type: 'lookup', reference: 'account' }],
    ['a list with its options', { type: 'select', options: [{ label: 'One', value: 'one' }] }],
  ])('%s bound to an email field keeps nothing of its own type', async (_what, own) => {
    mount([{ name: 'target', label: 'Send to', required: true, ...own }]);
    await bindTo('Email (email)');
    expect(sentParam()).toStrictEqual({ name: 'target', label: 'Send to', required: true, field: 'email' });
    expect(refusals()).toEqual([]);
  });

  it('a stored object the catalog does not know stays in view and is kept', async () => {
    mount([{ name: 'target', type: 'lookup', reference: 'retired_thing' }]);
    fireEvent.focus(picker());
    await screen.findByRole('option', { name: /Contact/ });
    expect(picker()).toHaveValue('retired_thing');
    fireEvent.change(picker(), { target: { value: 'no_such_object' } });
    fireEvent.blur(picker());
    expect(picker()).toHaveValue('retired_thing');
    expect(sentParam()).toStrictEqual({ name: 'target', type: 'lookup', reference: 'retired_thing' });
  });

  it('is not drawn on another type, nor on an input bound to a field', async () => {
    mount([{ name: 'note', type: 'text' }, { field: 'account', type: 'lookup' }]);
    // The field list has answered once the bound input names its field.
    await screen.findByText('Account (account)');
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('is disabled read-only', async () => {
    mount([{ name: 'target', type: 'lookup', reference: 'account' }], true);
    await waitFor(() => expect(picker()).toHaveValue('Account'));
    expect(picker()).toBeDisabled();
  });
});
