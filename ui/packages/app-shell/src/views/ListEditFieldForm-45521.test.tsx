// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — the form that edits a column's field on its list: what it
 * opens on, what 「Done」 stages, and what it says about an option records use.
 * Read through the design mode it stages into. The difference itself is
 * `./listFieldEdit-45521.test.ts`.
 */

import '@objectstack/formula/eval-permissions';
import '@objectstack/spec/kernel'; // paid here, not inside the first case that reads a package
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/metadata-core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const held = vi.hoisted(() => ({ refusal: null as string | null, home: null as any, pin: null as any, failed: false, language: null as any, target: null as any }));
vi.mock('./objectViewNewField', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNewFieldTarget: () => held.target,
}));
vi.mock('./listFieldEdit', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readFieldHome: async () => {
    if (held.failed) throw new Error('offline');
    return held.home;
  },
}));
vi.mock('../layout/designModeHeaderPinsSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  objectPinsSelectionRefusal: async () => held.refusal,
}));
vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => null,
  labelLanguageOf: () => held.language,
}));
vi.mock('../layout/designModeObjectSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readObjectPublished: async () => (held.pin === 'failed' ? Promise.reject(new Error('offline')) : held.pin),
}));
const client = vi.hoisted(() => ({}));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

import ListEditFieldForm from './ListEditFieldForm';
import { DesignModeProvider, useDesignModeChange, useDesignModeController } from '../layout/designMode';
import { objectChangeKey, type ObjectChange } from '../layout/designModeObjectChange';

// The link to the object's settings reads the package list; no case ends with the real one back.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));

const RISK = {
  own: true,
  def: { type: 'select', label: 'Risk', options: [{ value: 'low', label: 'Low', color: '#111111' }, { value: 'mid', label: 'Mid', color: '#222222' }], defaultValue: 'low' },
};
const seen: { change?: ObjectChange; stage?: ReturnType<typeof useDesignModeChange<ObjectChange>>['stage'] } = {};
function Probe() {
  const { value, stage } = useDesignModeChange<ObjectChange>(objectChangeKey('account'));
  React.useEffect(() => { Object.assign(seen, { change: value ?? undefined, stage }); });
  return null;
}
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  const { enter } = mode;
  React.useEffect(() => { enter(); }, [enter]);
  return <DesignModeProvider value={mode}><Probe />{children}</DesignModeProvider>;
}

const close = vi.fn();
/** One page; `open` draws the form anew, as pressing the column's entry again does. */
function Page() {
  const [round, setRound] = React.useState(0);
  return (
    <MemoryRouter>
      <Shell>
        <button type="button" onClick={() => setRound(round + 1)}>open</button>
        <ListEditFieldForm key={round} field="risk" close={close} />
      </Shell>
    </MemoryRouter>
  );
}
const mount = async () => {
  render(<Page />);
  await screen.findByTestId('edit-field-form');
};
const reopen = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  await screen.findByTestId('edit-field-form');
};
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const done = () => screen.getByTestId('edit-field-done');
const names = () => screen.getAllByTestId('field-option-name').map((input) => (input as HTMLInputElement).value);
const remove = (at: number) => fireEvent.click(screen.getAllByRole('button', { name: 'list.newField.removeOption' })[at]);
const edits = () => seen.change?.fieldEdits?.edited;

beforeEach(() => {
  seen.change = undefined;
  close.mockClear();
  Object.assign(held, { refusal: null, home: RISK, pin: null, failed: false, language: { locale: 'en', source: true } });
  held.target = {
    objectName: 'account', packageId: 'app.crm', appSegment: 'crm',
    fields: { risk: { label: 'Risk' }, phone: { label: 'Phone' } },
    dataSource: { queryGroupHeaders: async () => [{ risk: 'mid', uses: 2 }] },
  };
});
afterEach(cleanup);

describe('objectstack#45521 — 「Done」 stages what changed', () => {
  it('and opened again the form shows it; taken back, nothing is left staged', async () => {
    held.pin = { pin: { ifMatch: 'opened' } };
    await mount();
    held.pin = { pin: { ifMatch: 'since' } };
    expect(screen.getByTestId('edit-field-name')).toHaveValue('Risk');
    type('edit-field-name', 'Danger');
    type('edit-field-description', 'Weekly');
    fireEvent.click(done());
    expect(close).toHaveBeenCalled();
    expect(edits()).toEqual({ risk: { shown: 'Danger', own: true, label: 'Danger', description: 'Weekly' } });
    // Published by somebody else while the form was open: the save looks at it, or is refused.
    expect(await seen.change?.publishedRead).toEqual({ pin: { ifMatch: 'opened' } });
    await reopen();
    expect(screen.getByTestId('edit-field-name')).toHaveValue('Danger');
    type('edit-field-name', 'Risk');
    type('edit-field-description', '');
    fireEvent.click(done());
    expect(seen.change).toBeUndefined();
  });

  it('nothing for a form left as it opened', async () => {
    await mount();
    fireEvent.click(done());
    expect(close).toHaveBeenCalled();
    expect(seen.change).toBeUndefined();
  });

  it('into the field itself, for one created here and not saved yet', async () => {
    held.home = null;
    render(<Page />);
    await screen.findByTestId('edit-field-refused');
    act(() => {
      seen.stage!({ objectName: 'account', packageId: 'app.crm', newFields: { added: { risk: { type: 'text', label: 'Risk' } } } }, async () => {});
    });
    await reopen();
    type('edit-field-name', 'Danger');
    fireEvent.click(done());
    expect(seen.change?.newFields?.added).toEqual({ risk: { type: 'text', label: 'Danger' } });
    expect(edits()).toBeUndefined();
  });
});

describe('objectstack#45521 — an option records use', () => {
  it('says how many, and what removing it means; undone, it is back in its place', async () => {
    await mount();
    expect(await screen.findByTestId('field-option-uses')).toBeInTheDocument();
    remove(0);
    expect(screen.getByTestId('edit-field-removed')).toHaveTextContent('list.editField.removedUnused');
    fireEvent.click(screen.getByRole('button', { name: 'list.editField.undo' }));
    expect(names()).toEqual(['Low', 'Mid']);
    remove(1);
    expect(screen.getByTestId('edit-field-removed')).toHaveTextContent(/^list\.editField\.removed /);
    fireEvent.click(done());
    // The default was the option put back, and still is: nothing to write of it.
    expect(edits()?.risk).toEqual({ shown: 'Risk', own: true, options: [{ value: 'low' }, { value: 'mid', withdrawn: true }] });
  });

  it('is withdrawn when it could not be counted too; the default goes with it', async () => {
    held.target.dataSource = {};
    await mount();
    remove(0);
    expect(screen.getByTestId('edit-field-removed')).toHaveTextContent('list.editField.removedUncounted');
    fireEvent.click(done());
    expect(edits()?.risk).toMatchObject({ options: [{ value: 'mid' }, { value: 'low', withdrawn: true }], defaultValue: null });
  });

  it('added back under its name is that option again', async () => {
    await mount();
    remove(1);
    fireEvent.click(screen.getByRole('button', { name: 'list.newField.addOption' }));
    const added = screen.getAllByTestId('field-option-name');
    fireEvent.change(added[added.length - 1], { target: { value: 'Mid' } });
    await waitFor(() => expect(done()).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(done());
    expect(edits()?.risk.options?.map(({ value }) => value)).toEqual(['low', 'mid']);
  });
});

describe('objectstack#45521 — what the form refuses, and says', () => {
  it('an empty name, another field\'s name, an option without a name and two of one name', async () => {
    await mount();
    const wrong = (key: string) => {
      expect(screen.getByTestId('edit-field-wrong')).toHaveTextContent(key);
      expect(done()).toHaveAttribute('aria-disabled', 'true');
    };
    type('edit-field-name', ' ');
    wrong('list.newField.needsName');
    type('edit-field-name', 'phone');
    wrong('list.editField.exists');
    type('edit-field-name', 'Risk');
    const [low] = screen.getAllByTestId('field-option-name');
    fireEvent.change(low, { target: { value: '' } });
    wrong('list.editField.optionNeedsName');
    fireEvent.change(low, { target: { value: 'mid' } });
    wrong('list.newField.optionTwice');
    fireEvent.click(done());
    expect(seen.change).toBeUndefined();
  });

  it('an installed app\'s field: its texts alone, and whose language a name typed over a translation is', async () => {
    held.home = { ...RISK, own: false };
    held.language = { locale: 'zh-CN', source: false };
    await mount();
    expect(screen.getByTestId('edit-field-app')).toBeInTheDocument();
    expect(names()).toEqual(['Low', 'Mid']);
    expect(screen.queryByRole('button', { name: 'list.newField.addOption' })).toBeNull();
    expect(screen.queryByTestId('edit-field-default')).toBeNull();
    expect(screen.queryByTestId('edit-field-translated')).toBeNull();
    type('edit-field-name', '风险');
    expect(screen.getByTestId('edit-field-translated')).toBeInTheDocument();
    fireEvent.click(done());
    expect(edits()).toEqual({ risk: { shown: '风险', own: false, translation: { locale: 'zh-CN', label: '风险' } } });
  });

  it('why a field cannot be edited here, in place of the form', async () => {
    const refused = async (text: string) => {
      render(<Page />);
      await waitFor(() => expect(screen.getByTestId('edit-field-refused')).toHaveTextContent(text));
      expect(screen.queryByTestId('edit-field-form')).toBeNull();
      cleanup();
    };
    held.refusal = 'not writable here';
    await refused('not writable here');
    held.refusal = null;
    held.home = null;
    await refused('list.editField.otherPackage');
    held.failed = true;
    await refused('list.editField.readFailed');
    // A version that could not be read is a save nobody else's change would stop.
    Object.assign(held, { failed: false, home: RISK, pin: 'failed' });
    await refused('list.editField.readFailed');
  });
});
