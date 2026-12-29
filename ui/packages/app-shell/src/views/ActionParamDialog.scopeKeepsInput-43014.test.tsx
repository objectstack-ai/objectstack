/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A new user scope while the dialog is open keeps what the user typed
 * (objectstack#43014).
 *
 * The scope a param's `visible` reads becomes a new object whenever the user's
 * positions, permissions or features are read again. The dialog used to reset
 * every value to its default on each one, even when the same params stayed
 * visible. The upload widget is stubbed, so an upload can settle after its
 * param was hidden.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PredicateScopeProvider } from '@object-ui/react';
import type { ActionParamDef, ActionResult } from '@object-ui/core';
import { ActionParamDialog, type ParamDialogState } from './ActionParamDialog';

const upload: { settle?: () => void } = {};

vi.mock('@object-ui/fields', async (importActual) => {
  const actual = await importActual<typeof import('@object-ui/fields')>();
  return {
    ...actual,
    getLazyFieldWidget: (type: string) =>
      type === 'file'
        ? function FakeUploadWidget({ onChange, onUploadingChange }: {
            onChange: (v: unknown) => void;
            onUploadingChange?: (u: boolean) => void;
          }) {
            return (
              <button
                type="button"
                data-testid="start-upload"
                onClick={() => {
                  upload.settle = () => onChange('file_123');
                  onUploadingChange?.(true);
                }}
              >
                start
              </button>
            );
          }
        : actual.getLazyFieldWidget(type),
  };
});

const PARAMS: ActionParamDef[] = [
  { name: 'reason', label: 'Reason', type: 'text', defaultValue: 'none' },
  { name: 'phone', label: 'Phone', type: 'text', defaultValue: '000', visible: 'features.phone == true' },
];

/** A fresh scope object on every call, as a new read of the user makes. */
const scopeOf = (phone: boolean) => ({ features: { phone } });

function open(phone: boolean, state: Partial<ParamDialogState> = {}) {
  const resolve = vi.fn();
  const full: ParamDialogState = { open: true, params: PARAMS, title: 'Close case', resolve, ...state };
  const ui = (visible: boolean, patch: Partial<ParamDialogState> = {}) => (
    <PredicateScopeProvider scope={scopeOf(visible)}>
      <ActionParamDialog state={{ ...full, ...patch }} onOpenChange={() => {}} />
    </PredicateScopeProvider>
  );
  const { rerender } = render(ui(phone));
  return { resolve, next: (visible: boolean, patch?: Partial<ParamDialogState>) => rerender(ui(visible, patch)) };
}

const confirmButton = () => screen.getByText(/actionDialog\.(confirm|uploading)/).closest('button')!;

async function type(label: string, value: string) {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
}

describe('ActionParamDialog: a new user scope while it is open (objectstack#43014)', () => {
  it('the same params visible: the typed value stays, and is what is submitted', async () => {
    const { resolve, next } = open(true);
    await type('Reason', 'duplicate');
    await type('Phone', '555');

    next(true);

    expect(screen.getByLabelText('Reason')).toHaveValue('duplicate');
    expect(screen.getByLabelText('Phone')).toHaveValue('555');
    fireEvent.click(confirmButton());
    expect(resolve).toHaveBeenCalledWith({ reason: 'duplicate', phone: '555' });
  });

  it('a param that becomes visible starts from its default, and the typed value stays', async () => {
    const { resolve, next } = open(false);
    await type('Reason', 'duplicate');
    expect(screen.queryByLabelText('Phone')).toBeNull();

    next(true);

    expect(await screen.findByLabelText('Phone')).toHaveValue('000');
    expect(screen.getByLabelText('Reason')).toHaveValue('duplicate');
    fireEvent.click(confirmButton());
    expect(resolve).toHaveBeenCalledWith({ reason: 'duplicate', phone: '000' });
  });

  it('a new opening starts from the defaults', async () => {
    const { next } = open(true);
    await type('Reason', 'duplicate');
    await type('Phone', '555');

    next(true, { open: false });
    next(true);

    expect(await screen.findByLabelText('Reason')).toHaveValue('none');
    expect(screen.getByLabelText('Phone')).toHaveValue('000');
  });

  it('other params handed to the open dialog are a new opening too', async () => {
    const { next } = open(true);
    await type('Reason', 'duplicate');

    next(true, { params: PARAMS.map((p) => ({ ...p })) });

    await waitFor(() => expect(screen.getByLabelText('Reason')).toHaveValue('none'));
  });

  it('a hidden param is not submitted', async () => {
    const { resolve, next } = open(true);
    await type('Reason', 'duplicate');
    await type('Phone', '555');

    next(false);

    fireEvent.click(confirmButton());
    expect(resolve).toHaveBeenCalledWith({ reason: 'duplicate' });
  });

  it('a param hidden and shown again starts from its default', async () => {
    const { next } = open(true);
    await type('Phone', '555');

    next(false);
    next(true);

    expect(await screen.findByLabelText('Phone')).toHaveValue('000');
  });

  it('a param hidden mid-upload frees Confirm, and the late upload is not submitted', async () => {
    const { resolve, next } = open(true, {
      params: [PARAMS[0], { name: 'doc', label: 'Doc', type: 'file', visible: 'features.phone == true' }],
    });
    await type('Reason', 'duplicate');
    fireEvent.click(await screen.findByTestId('start-upload'));
    expect(confirmButton()).toBeDisabled();

    next(false);
    upload.settle?.();

    expect(confirmButton()).not.toBeDisabled();
    fireEvent.click(confirmButton());
    expect(resolve).toHaveBeenCalledWith({ reason: 'duplicate' });
  });

  it('a run in flight keeps Confirm held, and its refusal outlives the next scope', async () => {
    let settle!: (result: ActionResult) => void;
    const run = vi.fn(() => new Promise<ActionResult>((r) => { settle = r; }));
    const { next } = open(true, { run });
    await type('Reason', 'duplicate');
    fireEvent.click(confirmButton());

    next(true);
    expect(confirmButton()).toBeDisabled();

    settle({ success: false, error: 'The case is locked.' });
    await screen.findByTestId('action-param-refusal');
    next(true);

    expect(screen.getByTestId('action-param-refusal')).toHaveTextContent('The case is locked.');
    expect(screen.getByLabelText('Reason')).toHaveValue('duplicate');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
