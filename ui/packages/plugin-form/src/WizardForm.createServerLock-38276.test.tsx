/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38276 — the wizard's submit-time required re-check
 * (`gateFinalSubmit`) does not judge a field's own server lock
 * (`readonlyWhen`) on a CREATE wizard.
 *
 * ADR-0163, "The server lock": "A conditional lock is not judged on a create,
 * which is what makes `readonlyWhen: P\`true\`` set-once." The form renderer
 * drops the predicate on a create; this gate must too, or a lock TRUE over the
 * new record's values reads the field as read-only and skips its required
 * check, and the empty field reaches the server's insert refusal after the
 * last step. On an EDIT wizard the lock still holds: a locked field is not
 * demanded.
 *
 * The required field sits on the MIDDLE step, which the user skips past
 * (`allowSkip`), so it never mounts and only `gateFinalSubmit` can speak. The
 * observable is whether the gate let the write through (`create` / `update`
 * called) or sent the user back to the step holding the field.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { WizardForm } from './WizardForm';

registerAllFields();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** True over the create wizard's own values (step 1 fills `subject` with 'S1'). */
const LOCK_TRUE_ON_CREATE = "record.subject == 'S1'";
/** True over the stored record the edit wizard loads. */
const CONFIRMED_LOCK = "record.status == 'confirmed'";

function mount(mode: 'create' | 'edit', readonlyWhen: string, stored?: Record<string, unknown>) {
  const dataSource: any = {
    getObjectSchema: vi.fn().mockResolvedValue({
      name: 'order',
      fields: {
        subject: { type: 'text', label: 'Subject' },
        status: { type: 'text', label: 'Status' },
        owner: { type: 'text', label: 'Owner', required: true, readonlyWhen },
        notes: { type: 'text', label: 'Notes' },
      },
    }),
    findOne: vi.fn().mockResolvedValue(stored ? { id: 'o1', ...stored } : null),
    create: vi.fn().mockResolvedValue({ id: 'o1' }),
    update: vi.fn(async (_o: string, _id: string, d: any) => ({ id: 'o1', ...stored, ...d })),
  };
  render(
    <WizardForm
      schema={{
        type: 'object-form',
        formType: 'wizard',
        objectName: 'order',
        mode,
        ...(mode === 'edit' ? { recordId: 'o1' } : {}),
        allowSkip: true,
        sections: [
          { name: 's1', label: 'Step 1', fields: ['subject'] },
          { name: 's2', label: 'Step 2', fields: ['owner'] },
          { name: 's3', label: 'Step 3', fields: ['notes'] },
        ],
      } as any}
      dataSource={dataSource}
    />,
  );
  return dataSource;
}

const fill = (name: string, value: string) => {
  const input = document.body.querySelector<HTMLInputElement>(`[data-field="${name}"] input`);
  if (!input) throw new Error(`field not rendered: ${name}`);
  fireEvent.change(input, { target: { value } });
};

const stepIndicator = (index: number) =>
  document.body.querySelectorAll<HTMLButtonElement>('nav[aria-label="Progress"] button')[index];

describe('#38276 — the submit-time gate does not judge the server lock on a CREATE wizard', () => {
  it('a CREATE wizard whose field `readonlyWhen` is TRUE over its values still demands the empty required field', async () => {
    const ds = mount('create', LOCK_TRUE_ON_CREATE);
    await waitFor(() => expect(document.body.querySelector('[data-field="subject"]')).toBeTruthy());
    fill('subject', 'S1');
    fireEvent.click(stepIndicator(2));
    await waitFor(() => expect(document.body.querySelector('[data-field="notes"]')).toBeTruthy());
    fill('notes', 'n');
    expect(document.body.querySelector('[data-field="owner"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Create/i }));
    // Refused: the wizard lands back on the step holding `owner`, nothing written.
    await waitFor(() => expect(document.body.querySelector('[data-field="owner"]')).toBeTruthy());
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('CONTROL — an EDIT wizard on a record where `readonlyWhen` holds treats the field as locked and saves without it', async () => {
    const ds = mount('edit', CONFIRMED_LOCK, { subject: 'Order', status: 'confirmed', owner: null, notes: '' });
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(document.body.querySelector('[data-field="subject"]')).toBeTruthy());
    await waitFor(() => expect(document.body.querySelector<HTMLInputElement>('[data-field="subject"] input')?.value).toBe('Order'));
    fireEvent.click(stepIndicator(2));
    await waitFor(() => expect(document.body.querySelector('[data-field="notes"]')).toBeTruthy());
    fill('notes', 'followed up');
    fireEvent.click(screen.getByRole('button', { name: /Update/i }));
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
  });
});
