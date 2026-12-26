// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — the form that creates a field on its object's list: what
 * 「Add」 stages, what it refuses while it is being filled, and who is told
 * what. Read through the design mode it stages into.
 */

import '@objectstack/formula/eval-permissions';
import '@objectstack/spec/kernel'; // paid here, not inside the first case that derives a definition
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const held = vi.hoisted(() => ({ target: null as any, refusal: null as string | null, page: null as any }));
vi.mock('./objectViewNewField', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNewFieldTarget: () => held.target,
}));
vi.mock('../layout/designModeHeaderPinsSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  objectPinsSelectionRefusal: async () => held.refusal,
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePageAssignment: () => ({ page: held.page, slots: null, loading: false, error: null }),
}));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ layered: async () => null }),
}));

import ListNewFieldForm from './ListNewFieldForm';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { objectChangeKey, type ObjectChange } from '../layout/designModeObjectChange';

// The link to the object's settings reads the package list; no case ends with the real one back.
vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));

const seen: { change?: ObjectChange } = {};
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  const { enter } = mode;
  React.useEffect(() => { enter(); }, [enter]);
  const change = mode.changes.get(objectChangeKey('account'))?.value as ObjectChange | undefined;
  React.useEffect(() => { seen.change = change; });
  return <DesignModeProvider value={mode}>{children}</DesignModeProvider>;
}

const close = vi.fn();
const showColumn = vi.fn();
const mount = () => render(<MemoryRouter><Shell><ListNewFieldForm close={close} /></Shell></MemoryRouter>);
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const add = () => screen.getByTestId('new-field-add');
const ready = () => waitFor(() => expect(add()).not.toHaveAttribute('aria-disabled'));

beforeEach(() => {
  seen.change = undefined;
  close.mockClear();
  showColumn.mockClear();
  held.refusal = null;
  held.page = null;
  held.target = {
    objectName: 'account', packageId: 'app.crm', installed: false, appSegment: 'crm', ownView: false,
    fields: { name: { label: 'Name' }, grade: { label: 'Rank' }, phone: { label: 'Phone' } },
    view: { checking: false, reason: null },
    isShown: (name: string) => name === 'name',
    showColumn,
  };
});
afterEach(cleanup);

/** Choose a type from the form's list. */
function pickType(name: string) {
  fireEvent.keyDown(screen.getByTestId('new-field-type'), { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name: `list.newField.types.${name}` }));
}

describe('objectstack#45521 — 「Add」 stages the field and its column', () => {
  it('under a name derived from its label, a free one, with what it is for', async () => {
    mount();
    type('new-field-name', 'Grade');
    type('new-field-description', ' How good it is ');
    await ready();
    fireEvent.click(add());
    // `grade` is the field labelled "Rank".
    expect(seen.change?.newFields).toEqual({ added: { grade_2: { type: 'text', label: 'Grade', description: 'How good it is' } } });
    expect(showColumn).toHaveBeenCalledWith('grade_2');
    expect(close).toHaveBeenCalled();
  });

  it.each(['Prototype', 'Constructor'])('never under a name no object may give a field: %s', async (label) => {
    mount();
    type('new-field-name', label);
    await ready();
    fireEvent.click(add());
    expect(Object.keys(seen.change!.newFields!.added)).toEqual([`${label.toLowerCase()}_2`]);
  });

  it('with its options, each stored under a value of its own', async () => {
    mount();
    pickType('select');
    type('new-field-name', 'Risk');
    expect(add()).toHaveAttribute('aria-disabled', 'true');
    type('field-option-name', 'High');
    await ready();
    fireEvent.click(add());
    expect(seen.change?.newFields?.added.risk).toMatchObject({ type: 'select', label: 'Risk', options: [{ value: 'high', label: 'High' }] });
  });

  it('for an installed object under a customization\'s name, and says a page designed by hand will not show it', async () => {
    held.target = { ...held.target, installed: true };
    held.page = { type: 'record', kind: 'full', regions: [{ components: [{ type: 'record:details', properties: { sections: [{ fields: ['name'] }] } }] }] };
    mount();
    type('new-field-name', 'Level');
    await ready();
    fireEvent.click(add());
    expect(seen.change?.newFields).toMatchObject({ added: { level__c: { label: 'Level' } }, offRecordPage: true });
  });

  it('a second field joins the first, whose label is taken from then on', async () => {
    mount();
    type('new-field-name', 'Level');
    await ready();
    fireEvent.click(add());
    expect(await screen.findByTestId('new-field-wrong')).toBeInTheDocument();
    type('new-field-name', 'Region');
    await ready();
    fireEvent.click(add());
    expect(Object.keys(seen.change!.newFields!.added)).toEqual(['level', 'region']);
  });
});

describe('objectstack#45521 — what the form refuses, and says', () => {
  it('a label the object has: a shown field is named, one the list does not show is offered to be shown', async () => {
    mount();
    type('new-field-name', 'name');
    expect(screen.getByTestId('new-field-wrong')).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId('new-field-show')).toBeNull();
    type('new-field-name', 'Phone');
    fireEvent.click(add());
    expect(seen.change).toBeUndefined();
    await waitFor(() => expect(screen.getByTestId('new-field-show')).toBeEnabled());
    fireEvent.click(screen.getByTestId('new-field-show'));
    expect(showColumn).toHaveBeenCalledWith('phone');
    expect(seen.change).toBeUndefined();
  });

  it('a label no name derives from asks for one, and refuses a taken one', async () => {
    mount();
    type('new-field-name', '★');
    type('new-field-system-name', 'Phone');
    expect(screen.getByTestId('new-field-system-name')).toHaveValue('phone');
    expect(screen.getByTestId('new-field-wrong')).toBeInTheDocument();
    type('new-field-system-name', 'star');
    await ready();
    fireEvent.click(add());
    expect(Object.keys(seen.change!.newFields!.added)).toEqual(['star']);
  });

  it('an object that may not be changed: the reason, and no form', async () => {
    held.refusal = 'not writable here';
    mount();
    await waitFor(() => expect(screen.getByTestId('new-field-refused')).toHaveTextContent('not writable here'));
    expect(screen.queryByTestId('new-field-form')).toBeNull();
  });
});
