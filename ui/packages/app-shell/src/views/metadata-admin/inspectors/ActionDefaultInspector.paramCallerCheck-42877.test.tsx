// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42877: an action param's `checkAsCaller` in the two editors that
 * draw `params`: the action inspector's own Inputs list, and the served form's
 * repeater. The key means on when absent and `false` is the exemption, so the
 * default is a state that stores no key.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ActionSchema, actionForm } from '@objectstack/spec/ui';

const OBJECTS: Record<string, unknown> = {
  invoice: { name: 'invoice', fields: { status: { type: 'text', label: 'Status' }, account: { type: 'lookup', label: 'Account', reference: 'account' } } },
  contract: { name: 'contract', fields: { signer: { type: 'user', label: 'Signer' } } },
};
const state = vi.hoisted(() => ({
  metadataClient: {} as Record<string, unknown>,
}));
vi.mock('../useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));
Object.assign(state.metadataClient, {
  get: vi.fn(async (_type: string, name: string) => OBJECTS[name]),
  list: vi.fn(async () => []),
  withPreviewDrafts: () => state.metadataClient,
});

import { ActionDefaultInspector } from './ActionDefaultInspector';
import { SchemaForm, type FormViewSpec } from '../SchemaForm';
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

const action = (param: Param): Draft => ({
  name: 'assign_invoice',
  label: 'Assign',
  objectName: 'invoice',
  type: 'script',
  locations: ['record_page'],
  body: { language: 'js', source: 'return { ok: true };' },
  params: [param],
});

const seen: { draft: Draft } = { draft: {} };
const storedParam = () => (seen.draft.params as Param[])[0];

/** The spec's refusals of the draft on the key under test. */
function refusals(): string[] {
  const parsed = ActionSchema.safeParse(JSON.parse(JSON.stringify(seen.draft)));
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'));
}

function mountInspector(param: Param, readOnly = false) {
  function Host() {
    const [draft, setDraft] = React.useState<Draft>(action(param));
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

const LABEL = 'The person must be able to see the record';
const control = () => screen.getByRole('combobox', { name: LABEL });
async function choose(trigger: HTMLElement, name: string) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('option', { name }));
}

describe('the action inspector (objectstack#42877)', () => {
  it('an untouched control stores no key; Off stores false; Default removes the key', async () => {
    mountInspector({ name: 'owner', type: 'user' });
    expect(control()).toHaveTextContent('Default (On)');
    fireEvent.change(screen.getByPlaceholderText('request-body key'), { target: { value: 'new_owner' } });
    expect(storedParam()).toStrictEqual({ name: 'new_owner', type: 'user' });

    await choose(control(), 'Off');
    expect(storedParam()).toStrictEqual({ name: 'new_owner', type: 'user', checkAsCaller: false });
    expect(control()).toHaveTextContent(/^Off$/);
    expect(refusals()).toEqual([]);

    await choose(control(), 'Default (On)');
    expect(storedParam()).toStrictEqual({ name: 'new_owner', type: 'user' });
  });

  it.each(['lookup', 'master_detail', 'user', 'tree'])('is drawn on a %s param', (type) => {
    mountInspector({ name: 'target', type, reference: 'account' });
    expect(control()).toBeInTheDocument();
  });

  it('is not drawn on a param that carries no record id', () => {
    mountInspector({ name: 'note', type: 'text' });
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('a field-backed param follows the type of its field, on the object that holds it', async () => {
    mountInspector({ field: 'account' });
    expect(await screen.findByText(LABEL)).toBeInTheDocument();
    cleanup();
    mountInspector({ field: 'signer', objectOverride: 'contract' });
    expect(await screen.findByText(LABEL)).toBeInTheDocument();
    cleanup();
    mountInspector({ field: 'status' });
    // The field list has answered once the picker names the bound field.
    await screen.findByText('Status (status)');
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it('a key left on a param that carries no record id stays in view, so it can be removed', async () => {
    mountInspector({ name: 'note', type: 'text', checkAsCaller: false });
    expect(refusals()).toEqual(['params.0.checkAsCaller']);
    await choose(control(), 'Default (On)');
    expect(storedParam()).toStrictEqual({ name: 'note', type: 'text' });
    expect(refusals()).toEqual([]);
  });

  it('lists On only where true is stored', async () => {
    mountInspector({ name: 'owner', type: 'user', checkAsCaller: true });
    expect(control()).toHaveTextContent(/^On$/);
    await choose(control(), 'Off');
    fireEvent.pointerDown(control(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Default (On)', 'Off']));
  });

  it('is disabled read-only', () => {
    mountInspector({ name: 'owner', type: 'user' }, true);
    expect(control()).toBeDisabled();
  });
});

describe('the served form row (objectstack#42877)', () => {
  const paramsRow = (actionForm.sections ?? [])
    .flatMap((s) => (s.fields ?? []) as Array<string | { field: string }>)
    .find((f) => typeof f !== 'string' && f.field === 'params');
  const form = { type: 'simple', sections: [{ fields: [paramsRow] }] } as unknown as FormViewSpec;
  const schema = {
    type: 'object',
    properties: {
      params: {
        type: 'array',
        items: { type: 'object', properties: { name: { type: 'string' }, field: { type: 'string' }, type: { type: 'string' }, checkAsCaller: { type: 'boolean' } } },
      },
    },
  };

  function mountForm(param: Param) {
    function Host() {
      const [value, setValue] = React.useState<Draft>({ params: [param] });
      seen.draft = value;
      return <SchemaForm schema={schema} form={form} value={value} onChange={setValue} />;
    }
    render(<Host />);
    // A row is drawn closed; its Required row shows that it opened.
    fireEvent.click(screen.getByRole('button', { name: /^#1/ }));
    expect(screen.getByText('Required')).toBeInTheDocument();
  }
  /** What a save sends: JSON drops an undefined key. */
  const sentParam = () => JSON.parse(JSON.stringify(storedParam()));

  it('Off stores false and Default removes the key', async () => {
    mountForm({ name: 'owner', type: 'user' });
    expect(screen.getByTestId('caller-check-choice')).toHaveTextContent('Default (On)');
    await choose(screen.getByTestId('caller-check-choice'), 'Off');
    expect(sentParam()).toStrictEqual({ name: 'owner', type: 'user', checkAsCaller: false });
    await choose(screen.getByTestId('caller-check-choice'), 'Default (On)');
    expect(sentParam()).toStrictEqual({ name: 'owner', type: 'user' });
  });

  it.each([
    [{ name: 'a', type: 'lookup' }, true],
    [{ field: 'account', type: 'lookup' }, true],
    [{ field: 'account' }, false],
    [{ field: 'account', type: 'text' }, false],
    [{ name: 'a', type: 'text' }, false],
    [{ name: 'a' }, false],
  ] as Array<[Param, boolean]>)('%j draws it: %s', (param, drawn) => {
    mountForm(param);
    expect(screen.queryAllByTestId('caller-check-choice')).toHaveLength(drawn ? 1 : 0);
  });

  it('draws a stored true as On, and lists it', async () => {
    mountForm({ name: 'owner', type: 'user', checkAsCaller: true });
    const trigger = screen.getByTestId('caller-check-choice');
    expect(trigger).toHaveTextContent(/^On$/);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Default (On)', 'On', 'Off']));
  });

  it.each([
    [{ name: 'note', type: 'text' }, false, 'Off', true],
    [{ field: 'account' }, false, 'Off', false],
    [{ field: 'account' }, true, 'On', false],
  ] as Array<[Param, boolean, string, boolean]>)('%j with a stored %s reads %s and can only have it removed', async (param, stored, face, notInEffect) => {
    mountForm({ ...param, checkAsCaller: stored });
    const trigger = screen.getByTestId('caller-check-choice');
    expect(trigger).toHaveTextContent(new RegExp(`^${face}$`));
    expect(screen.queryAllByText(/^Not in effect/)).toHaveLength(notInEffect ? 1 : 0);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Default (On)']));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    await choose(screen.getByTestId('caller-check-choice'), 'Default (On)');
    expect(sentParam()).toStrictEqual(param);
  });
});
