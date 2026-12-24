/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44660 — a create wizard judges a rule that reads a field nobody
 * touched as the one-page form does: the field reads as empty. It used to have
 * no key in the merged record, CEL answered "No such key", and the final gate
 * (`gateFinalSubmit`), or the step form when the field sits on another step,
 * refused the save as a broken rule.
 *
 * The observable is what `dataSource.create` was called with. The CONTROL case
 * runs the same object through the one-page form.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { toast } from '@object-ui/components';
import { WizardForm } from '../WizardForm';
import { ObjectForm } from '../ObjectForm';

registerAllFields();

let toastError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  toastError = vi.spyOn(toast, 'error').mockImplementation(() => 'id' as never);
  // Muted: a rule that faults warns once by design.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Rules = Record<string, unknown>;

/** `region` and `vip` are the optional fields left alone; `reason` carries the rule. */
const makeDataSource = (reason: Rules, stored?: Record<string, unknown>) => ({
  getObjectSchema: vi.fn().mockResolvedValue({
    name: 'case',
    fields: {
      subject: { type: 'text', label: 'Subject' },
      region: { type: 'text', label: 'Region' },
      vip: { type: 'boolean', label: 'VIP' },
      reason: { type: 'text', label: 'Reason', ...reason },
      notes: { type: 'text', label: 'Notes' },
    },
  }),
  create: vi.fn().mockResolvedValue({ id: 'case-1' }),
  update: vi.fn(async (_o: string, _id: string, d: Record<string, unknown>) => ({ ...stored, ...d })),
  findOne: vi.fn().mockResolvedValue(stored),
});

type DS = ReturnType<typeof makeDataSource>;

const field = (name: string) => document.body.querySelector<HTMLElement>(`[data-field="${name}"]`);
const fill = (name: string, value: string) => {
  const input = field(name)?.querySelector('input');
  if (!input) throw new Error(`field not rendered: ${name}`);
  fireEvent.change(input, { target: { value } });
};
const drawn = (name: string) => waitFor(() => expect(field(name)).toBeTruthy());
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const toIndicator = (index: number) =>
  fireEvent.click(document.body.querySelectorAll<HTMLButtonElement>('nav[aria-label="Progress"] button')[index]);

function wizard(ds: DS, steps: string[][], extra: Record<string, unknown> = {}) {
  render(
    <WizardForm
      schema={{
        type: 'object-form',
        formType: 'wizard',
        objectName: 'case',
        mode: 'create',
        sections: steps.map((fields, i) => ({ name: `s${i + 1}`, label: `Step ${i + 1}`, fields })),
        ...extra,
      } as never}
      dataSource={ds as never}
    />,
  );
}

const created = async (ds: DS) => {
  await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
  return ds.create.mock.calls[0][1] as Record<string, unknown>;
};

const RULES: Array<[string, Rules]> = [
  ['visibleWhen', { visibleWhen: "record.region == 'EU'" }],
  ['requiredWhen', { requiredWhen: "record.region == 'EU'" }],
];

describe.each(RULES)('a %s that reads an untouched field, on create (objectstack#44660)', (_name, rule) => {
  it('CONTROL — the one-page form saves', async () => {
    const ds = makeDataSource(rule);
    render(
      <ObjectForm
        schema={{ type: 'object-form', formType: 'simple', objectName: 'case', mode: 'create', fields: ['subject', 'region', 'reason'] } as never}
        dataSource={ds as never}
      />,
    );
    await drawn('subject');
    fill('subject', 'Outage');
    press(/Create/i);
    expect(await created(ds)).toMatchObject({ subject: 'Outage' });
  });

  it('the wizard saves, and writes no key for a field nobody touched', async () => {
    const ds = makeDataSource(rule);
    wizard(ds, [['region', 'reason', 'subject'], ['notes']]);
    await drawn('subject');
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('notes');
    press(/Create/i);
    const payload = await created(ds);
    expect(payload.subject).toBe('Outage');
    expect(payload.region).toBeUndefined();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('the field sits on an EARLIER step: the step form and the gate both let it through', async () => {
    const ds = makeDataSource(rule);
    wizard(ds, [['subject', 'region'], ['reason', 'notes']]);
    await drawn('subject');
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('notes');
    fill('notes', 'called back');
    press(/Create/i);
    expect(await created(ds)).toMatchObject({ subject: 'Outage', notes: 'called back' });
  });

  it('the field sits on a LATER step', async () => {
    const ds = makeDataSource(rule);
    wizard(ds, [['subject', 'reason'], ['region', 'notes']]);
    await drawn('subject');
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('notes');
    press(/Create/i);
    expect(await created(ds)).toMatchObject({ subject: 'Outage' });
  });
});

describe('the verdict itself, not only the save (objectstack#44660)', () => {
  it('a field whose condition the untouched field meets is demanded, as the one-page form demands it', async () => {
    const ds = makeDataSource({ requiredWhen: "record.region != 'EU'" });
    wizard(ds, [['subject', 'region'], ['reason'], ['notes']], { allowSkip: true });
    await drawn('subject');
    toIndicator(2);
    await drawn('notes');
    press(/Create/i);
    await drawn('reason');
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('a step form hides a field whose condition reads an untouched field of an earlier step', async () => {
    const ds = makeDataSource({ visibleWhen: "record.region == 'EU'" });
    wizard(ds, [['subject', 'region'], ['reason', 'notes']]);
    await drawn('subject');
    press(/Next/i);
    await drawn('notes');
    expect(field('reason')).toBeNull();
  });

  it('an untouched two-state field on a skipped step reads as false, and is not written', async () => {
    const ds = makeDataSource({ visibleWhen: '!record.vip' });
    wizard(ds, [['reason', 'subject'], ['vip'], ['notes']], { allowSkip: true });
    await drawn('subject');
    expect(field('reason')).toBeTruthy();
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('vip');
    toIndicator(2);
    await drawn('notes');
    press(/Create/i);
    expect(await created(ds)).not.toHaveProperty('vip');
  });

  it.each([
    ['a form-level `type: checkbox`', { name: 'vip', type: 'checkbox' }],
    ['a form-level `type: switch`', { name: 'vip', type: 'switch' }],
    ['a two-state `widget` on another type', { name: 'vip', type: 'input', widget: 'switch' }],
  ])('%s reads as false on a later step and on a skipped one, as the one-page form reads it', async (_what, member) => {
    const rule = { visibleWhen: '!record.vip' };
    const onePage = makeDataSource(rule);
    render(
      <ObjectForm
        schema={{ type: 'object-form', formType: 'simple', objectName: 'case', mode: 'create', fields: ['subject', 'vip', 'reason'], customFields: [member] } as never}
        dataSource={onePage as never}
      />,
    );
    await drawn('reason');
    fill('subject', 'Outage');
    press(/Create/i);
    await created(onePage);
    cleanup();

    const ds = makeDataSource(rule);
    wizard(ds, [['reason', 'subject'], ['vip'], ['notes']], { allowSkip: true, customFields: [member] });
    await drawn('subject');
    expect(field('reason')).toBeTruthy();
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('vip');
    toIndicator(2);
    await drawn('notes');
    press(/Create/i);
    expect(await created(ds)).not.toHaveProperty('vip');
  });

  it('a two-state field the server fills on insert reads as null, as the one-page form reads it', async () => {
    const ds = makeDataSource({ requiredWhen: 'record.vip == null' });
    wizard(ds, [['subject'], ['reason'], ['vip'], ['notes']], {
      allowSkip: true,
      customFields: [{ name: 'vip', type: 'checkbox', field: { defaultValue: { dialect: 'cel', source: 'true' } } }],
    });
    await drawn('subject');
    toIndicator(3);
    await drawn('notes');
    press(/Create/i);
    await drawn('reason');
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('what was typed on a step survives going back and forth', async () => {
    const ds = makeDataSource({ visibleWhen: "record.region == 'EU'" });
    wizard(ds, [['subject', 'region'], ['notes', 'reason']]);
    await drawn('subject');
    fill('subject', 'Outage');
    press(/Next/i);
    await drawn('notes');
    fill('notes', 'typed early');
    press(/Back/i);
    await drawn('region');
    fill('region', 'EU');
    press(/Next/i);
    await drawn('reason');
    press(/Create/i);
    expect(await created(ds)).toMatchObject({ subject: 'Outage', region: 'EU', notes: 'typed early' });
  });
});

describe('what stays refused (objectstack#44660)', () => {
  it.each([
    ['a field the object does not have', "record.no_such_field == 'x'"],
    ['a root nothing binds', "no_such_root_44660.x == 'x'"],
  ])('a visibleWhen that reads %s is refused, and names its field', async (_what, visibleWhen) => {
    const ds = makeDataSource({ visibleWhen });
    wizard(ds, [['subject'], ['reason'], ['notes']], { allowSkip: true });
    await drawn('subject');
    toIndicator(2);
    await drawn('notes');
    press(/Create/i);
    await drawn('reason');
    expect(ds.create).not.toHaveBeenCalled();
    expect(toastError.mock.calls.map((c: unknown[]) => String(c[0])).join('\n')).toMatch(/Reason/);
  });

  it('an EDIT wizard still refuses a visibleWhen whose column its read did not return', async () => {
    const ds = makeDataSource({ visibleWhen: "record.region == 'EU'" }, { id: 'case-1', subject: 'Outage', notes: '' });
    wizard(ds, [['subject', 'region'], ['reason'], ['notes']], { mode: 'edit', recordId: 'case-1', allowSkip: true });
    await waitFor(() => expect(field('subject')?.querySelector('input')?.value).toBe('Outage'));
    toIndicator(2);
    await drawn('notes');
    fill('notes', 'x');
    press(/Update/i);
    await drawn('reason');
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('an EDIT wizard saves as before when the read returned the column empty', async () => {
    const ds = makeDataSource(
      { visibleWhen: "record.region == 'EU'" },
      { id: 'case-1', subject: 'Outage', region: null, reason: null, vip: false, notes: '' },
    );
    wizard(ds, [['subject', 'region'], ['reason'], ['notes']], { mode: 'edit', recordId: 'case-1', allowSkip: true });
    await waitFor(() => expect(field('subject')?.querySelector('input')?.value).toBe('Outage'));
    toIndicator(2);
    await drawn('notes');
    fill('notes', 'x');
    press(/Update/i);
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
  });
});

describe('a server refusal naming a field of another step (objectstack#44660)', () => {
  it('is said once and does not hold the next submit', async () => {
    const ds = makeDataSource({});
    ds.create.mockRejectedValueOnce(
      Object.assign(new Error('Region is required'), {
        code: 'VALIDATION_FAILED',
        status: 400,
        fields: [{ field: 'region', code: 'required', message: 'Region is required' }],
      }),
    );
    wizard(ds, [['subject'], ['region'], ['notes']], { allowSkip: true });
    await drawn('subject');
    toIndicator(2);
    await drawn('notes');
    press(/Create/i);
    await waitFor(() => expect(document.body.textContent).toContain('Region is required'));
    press(/Create/i);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
  });
});
