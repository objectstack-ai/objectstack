/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A param asked for, and required, by what is entered in another
 * (objectstack#47671): `visibleWhen` / `requiredWhen` over the dialog's values.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PredicateScopeProvider } from '@object-ui/react';
import type { ActionParamDef } from '@object-ui/core';
import { ActionParamDialog, askedActionParams, type ParamDialogState } from './ActionParamDialog';

const DUPLICATE = "record.reason == 'duplicate'";
const REASON: ActionParamDef = { name: 'reason', label: 'Reason', type: 'text', required: true };
const DUPLICATE_OF: ActionParamDef = { name: 'duplicate_of', label: 'Duplicate of', type: 'text', visibleWhen: DUPLICATE, required: true };
const NOTE: ActionParamDef = { name: 'note', label: 'Note', type: 'text', requiredWhen: DUPLICATE };

function open(params: ActionParamDef[], user?: Record<string, unknown>) {
  const resolve = vi.fn();
  const state: ParamDialogState = { open: true, params, title: 'Close ticket', resolve };
  render(
    <PredicateScopeProvider scope={user ? { current_user: user } : {}}>
      <ActionParamDialog state={state} onOpenChange={() => {}} />
    </PredicateScopeProvider>,
  );
  return resolve;
}

const confirm = () => screen.getByText('actionDialog.confirm').closest('button')!;
const type = async (label: string | RegExp, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const required = (label: RegExp) => screen.getByLabelText(label).getAttribute('aria-required');

describe('ActionParamDialog: a param asked for by what is entered in another (objectstack#47671)', () => {
  it('is not drawn, not required and not sent until the other value calls for it', async () => {
    const resolve = open([REASON, DUPLICATE_OF]);
    await type(/Reason/, 'done');
    expect(screen.queryByLabelText(/Duplicate of/)).toBeNull();

    fireEvent.click(confirm());
    expect(resolve).toHaveBeenCalledWith({ reason: 'done' });
  });

  it('is drawn and required once it does', async () => {
    const resolve = open([REASON, DUPLICATE_OF]);
    await type(/Reason/, 'duplicate');
    expect(await screen.findByLabelText(/Duplicate of/)).toBeTruthy();
    expect(required(/Duplicate of/)).toBe('true');

    fireEvent.click(confirm());
    expect(resolve).not.toHaveBeenCalled();
    expect(screen.getByText('actionDialog.requiredError')).toBeTruthy();

    await type(/Duplicate of/, 'T-1');
    fireEvent.click(confirm());
    expect(resolve).toHaveBeenCalledWith({ reason: 'duplicate', duplicate_of: 'T-1' });
  });

  it('keeps what was typed when the choice goes away and comes back, and sends it only while asked for', async () => {
    const resolve = open([REASON, DUPLICATE_OF]);
    await type(/Reason/, 'duplicate');
    await type(/Duplicate of/, 'T-1');
    await type(/Reason/, 'done');
    await waitFor(() => expect(screen.queryByLabelText(/Duplicate of/)).toBeNull());
    await type(/Reason/, 'duplicate');
    await waitFor(() => expect(screen.getByLabelText(/Duplicate of/)).toHaveValue('T-1'));
    await type(/Reason/, 'done');

    fireEvent.click(confirm());
    expect(resolve).toHaveBeenCalledWith({ reason: 'done' });
  });

  it('a param that is always shown becomes required, and its mark leaves with the requirement', async () => {
    const resolve = open([REASON, NOTE]);
    await type(/Reason/, 'duplicate');
    await waitFor(() => expect(required(/Note/)).toBe('true'));
    fireEvent.click(confirm());
    expect(screen.getByText('actionDialog.requiredError')).toBeTruthy();

    await type(/Reason/, 'done');
    await waitFor(() => expect(screen.queryByText('actionDialog.requiredError')).toBeNull());
    expect(required(/Note/)).not.toBe('true');
    fireEvent.click(confirm());
    expect(resolve).toHaveBeenCalledWith({ reason: 'done' });
  });

  it('a param that could not be resolved blocks Confirm only while it is asked for', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open([REASON, { ...DUPLICATE_OF, unresolvedField: 'duplicate_of' } as ActionParamDef]);
    await type(/Reason/, 'done');
    expect(confirm()).toBeEnabled();
    await type(/Reason/, 'duplicate');
    await waitFor(() => expect(confirm()).toBeDisabled());
  });
});

describe('askedActionParams', () => {
  const asked = (params: ActionParamDef[], values: Record<string, unknown>, user?: unknown, offered = params) =>
    askedActionParams(params, offered, values, user).map((p) => [p.name, p.required === true]);

  it('returns the offered params as they are when none has a condition', () => {
    const offered = [REASON];
    expect(askedActionParams(offered, offered, {}, undefined)).toBe(offered);
  });

  it('reads a param the page withholds, or one that is not asked for, as having no value', () => {
    const third: ActionParamDef = { name: 'third', label: 'Third', type: 'text', visibleWhen: "record.duplicate_of == 'T-1'" };
    const values = { reason: 'done', duplicate_of: 'T-1' };
    expect(asked([REASON, DUPLICATE_OF, third], values)).toEqual([['reason', true]]);
    expect(asked([REASON, DUPLICATE_OF], { reason: 'duplicate' }, undefined, [DUPLICATE_OF])).toEqual([]);
  });

  it('reads the user by the members the server knows', () => {
    const byPosition: ActionParamDef = { name: 'note', label: 'Note', type: 'text', requiredWhen: "'auditor' in current_user.positions" };
    expect(asked([byPosition], {}, { id: 'u1', name: 'Ada', positions: ['auditor'] })).toEqual([['note', true]]);
    expect(asked([byPosition], {}, { id: 'u1', positions: [] })).toEqual([['note', false]]);
  });
});
