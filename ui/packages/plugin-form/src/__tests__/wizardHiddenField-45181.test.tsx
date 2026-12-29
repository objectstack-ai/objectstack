/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45181 — a wizard saves what the one-page form saves in the two
 * places it did not:
 *
 *   1. a lookup pick whose record says nothing about a yes/no field of a later
 *      step wrote `null` there, CEL could not negate it, and a rule reading the
 *      field held the save;
 *   2. an answer on another step that a later change hides was saved, because
 *      only the step on screen cleared what it hid.
 *
 * Every parity case runs the same acts through the one-page form and through a
 * wizard, and compares what `dataSource.create` / `update` was called with. A
 * step the person never opened still sends no key for an untouched field
 * (objectstack#44660), so the comparison is over the field the case is about.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { toast } from '@object-ui/components';
import { SchemaRendererProvider } from '@object-ui/react';
import { WizardForm } from '../WizardForm';
import { ObjectForm } from '../ObjectForm';

registerAllFields();

let toastError: ReturnType<typeof vi.spyOn>;
let toastWarning: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  toastError = vi.spyOn(toast, 'error').mockImplementation(() => 'id' as never);
  toastWarning = vi.spyOn(toast, 'warning').mockImplementation(() => 'id' as never);
  // Muted: a rule that faults warns once by design.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Props = Record<string, unknown>;
type Values = Record<string, unknown>;

const ACCOUNTS = [
  { id: 'a1', name: 'Yes Co', vip: true },
  { id: 'a2', name: 'Silent Co', vip: null },
];

const IN_EU: Props = { visibleWhen: "record.region == 'EU'" };
const UNLESS_VIP: Props = { visibleWhen: '!record.vip' };

/** The `case` object; `over` adds to its fields, `pair` to the account's autofill. */
function makeDataSource(over: Record<string, Props> = {}, { pair = {}, stored }: { pair?: Props; stored?: Values } = {}) {
  const fields: Record<string, Props> = {
    subject: { type: 'text', label: 'Subject' },
    region: { type: 'text', label: 'Region' },
    account: {
      type: 'lookup',
      label: 'Account',
      reference: 'account',
      lookupAutofill: [{ target: 'vip', source: 'vip', ...pair }],
    },
    vip: { type: 'boolean', label: 'VIP' },
    detail: { type: 'text', label: 'Detail' },
    amount: { type: 'number', label: 'Amount' },
    kind: {
      type: 'select',
      label: 'Kind',
      options: [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }],
    },
    memo: { type: 'text', label: 'Memo' },
    notes: { type: 'text', label: 'Notes' },
  };
  for (const [name, props] of Object.entries(over)) fields[name] = { ...fields[name], ...props };
  const objects: Record<string, unknown> = {
    case: { name: 'case', fields },
    account: {
      name: 'account',
      fields: { name: { type: 'text', label: 'Name' }, vip: { type: 'boolean', label: 'VIP' } },
    },
  };
  return {
    getObjectSchema: vi.fn(async (name: string) => objects[name]),
    find: vi.fn(async () => ({ data: ACCOUNTS.map((row) => ({ ...row })), total: ACCOUNTS.length })),
    findOne: vi.fn(async (object: string, id: string) =>
      object === 'case' ? { ...stored } : { ...ACCOUNTS.find((row) => row.id === id) }),
    create: vi.fn(async (_object: string, _data: Values) => ({ id: 'case-1' })),
    update: vi.fn(async (_object: string, _id: string, data: Values) => ({ ...stored, ...data })),
  };
}

type DS = ReturnType<typeof makeDataSource>;

const STEPS = [
  ['subject', 'account', 'region'],
  ['vip', 'detail', 'amount', 'kind'],
  ['memo', 'notes'],
];

const field = (name: string) => document.body.querySelector<HTMLElement>(`[data-field="${name}"]`);
const drawn = (name: string) => waitFor(() => expect(field(name)).toBeTruthy());
const undrawn = (name: string) => waitFor(() => expect(field(name)).toBeNull());
const inputOf = (name: string) => {
  const input = field(name)?.querySelector('input');
  if (!input) throw new Error(`field not rendered: ${name}`);
  return input;
};
const fill = (name: string, value: string): void => {
  fireEvent.change(inputOf(name), { target: { value } });
};
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const switchOf = (name: string) => field(name)!.querySelector<HTMLElement>('[role="switch"], [role="checkbox"]')!;
const tick = async (name: string) => {
  fireEvent.click(switchOf(name));
  await waitFor(() => expect(switchOf(name).getAttribute('aria-checked')).toBe('true'));
};

const accountTrigger = () => {
  const trigger = field('account')?.querySelector<HTMLElement>('[data-testid^="lookup-trigger-"]');
  if (!trigger) throw new Error('account not rendered');
  return trigger;
};
const pick = async (title: string) => {
  fireEvent.click(accountTrigger());
  const option = await waitFor(() => {
    const found = screen
      .getAllByRole('option')
      .find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(title));
    if (!found) throw new Error(`${title} not offered`);
    return found;
  });
  fireEvent.click(option);
  await waitFor(() => expect(accountTrigger().textContent).toContain(title));
};

/**
 * One form under test. `to(n)` opens step `n`: on the one-page form everything
 * is on screen, so it does nothing. `landmark` is a field the step always draws.
 */
interface Driver {
  to: (step: number, how?: 'next' | 'list') => Promise<void>;
}

const LANDMARKS = ['subject', 'vip', 'notes'];

async function openOnePage(ds: DS, extra: Props = {}): Promise<Driver> {
  render(
    <SchemaRendererProvider dataSource={ds as never}>
      <ObjectForm
        schema={{
          type: 'object-form', formType: 'simple', objectName: 'case', mode: 'create', fields: STEPS.flat(), ...extra,
        } as never}
        dataSource={ds as never}
      />
    </SchemaRendererProvider>,
  );
  await drawn('subject');
  return { to: async () => {} };
}

async function openWizard(ds: DS, extra: Props = {}, steps = STEPS, landmarks = LANDMARKS): Promise<Driver> {
  render(
    <SchemaRendererProvider dataSource={ds as never}>
      <WizardForm
        schema={{
          type: 'object-form',
          formType: 'wizard',
          objectName: 'case',
          mode: 'create',
          allowSkip: true,
          sections: steps.map((fields, i) => ({ name: `s${i}`, label: `Step ${i}`, fields })),
          ...extra,
        } as never}
        dataSource={ds as never}
      />
    </SchemaRendererProvider>,
  );
  await drawn('subject');
  return {
    to: async (step, how = 'list') => {
      if (how === 'next') press(/Next/i);
      else fireEvent.click(document.body.querySelector<HTMLElement>(`[data-testid="wizard-step:s${step}"]`)!);
      await drawn(landmarks[step]);
    },
  };
}

const saved = async (ds: DS): Promise<Values> => {
  press(/^(Create|Update)$/i);
  await waitFor(() => expect(ds.create.mock.calls.length + ds.update.mock.calls.length).toBe(1));
  return ds.create.mock.calls[0]?.[1] ?? ds.update.mock.calls[0][2];
};

/** What each form saves after the same `acts`. */
async function bothSave(
  make: () => DS,
  acts: (form: Driver) => Promise<void>,
  extra: Props = {},
): Promise<{ onePage: Values; wizard: Values }> {
  const first = make();
  await acts(await openOnePage(first, extra));
  const onePage = await saved(first);
  cleanup();
  const second = make();
  await acts(await openWizard(second, extra));
  return { onePage, wizard: await saved(second) };
}

describe('a pick whose record says nothing about a yes/no field (objectstack#45181)', () => {
  it.each([
    ['without `overwrite`', {}, {}],
    ['with `overwrite: true`', { overwrite: true }, {}],
    ['with `overwrite: true`, over a default of `true`', { overwrite: true }, { defaultValue: true }],
  ])('does not hold the save, and "no" is saved: %s', async (_what, pair, vip) => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ memo: UNLESS_VIP, vip }, { pair }),
      async (form) => {
        fill('subject', 'Outage');
        await pick('Silent Co');
        await form.to(2);
        await drawn('memo');
        fill('memo', 'call back');
      },
    );
    expect(onePage).toMatchObject({ account: 'a2', vip: false, memo: 'call back' });
    expect(wizard).toMatchObject({ account: 'a2', vip: false, memo: 'call back' });
    expect(toastError).not.toHaveBeenCalled();
  });

  it('replaces a filled `true` that is already an answer of the wizard', async () => {
    const ds = makeDataSource({ memo: UNLESS_VIP }, { pair: { overwrite: true } });
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await pick('Yes Co');
    await form.to(1, 'next');
    await form.to(0);
    await pick('Silent Co');
    await form.to(1, 'next');
    await form.to(2);
    await drawn('memo');
    expect(await saved(ds)).toMatchObject({ account: 'a2', vip: false });
  });

  it.each([
    ['at once', async () => {}],
    ['after its step was walked through', async (form: Driver) => {
      await form.to(1, 'next');
      await form.to(2, 'next');
      await form.to(0);
    }],
  ])('leaves the field empty for a later pick, made %s', async (_when, between) => {
    const ds = makeDataSource();
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await pick('Silent Co');
    await between(form);
    await pick('Yes Co');
    await form.to(1, 'next');
    await form.to(2);
    expect(await saved(ds)).toMatchObject({ account: 'a1', vip: true });
  });

  it('a "no" the person gave after the pick is theirs: a later pick keeps it', async () => {
    const ds = makeDataSource();
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await pick('Silent Co');
    await form.to(1, 'next');
    await tick('vip');
    fireEvent.click(switchOf('vip'));
    await waitFor(() => expect(switchOf('vip').getAttribute('aria-checked')).toBe('false'));
    await form.to(2, 'next');
    await form.to(0);
    await pick('Yes Co');
    await form.to(1, 'next');
    await form.to(2);
    expect(await saved(ds)).toMatchObject({ account: 'a1', vip: false });
  });

  it('a yes/no field the server fills on insert is still left to the server', async () => {
    const ds = makeDataSource({ vip: { defaultValue: { dialect: 'cel', source: 'true' } } }, { pair: { overwrite: true } });
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await pick('Silent Co');
    await form.to(2);
    expect(await saved(ds)).not.toHaveProperty('vip');
  });
});

describe('an answer on another step that a later change hides (objectstack#45181)', () => {
  const CASES: Array<[string, string, () => void | Promise<void>, Props]> = [
    ['a text field', 'detail', () => fill('detail', 'typed'), {}],
    ['a number field', 'amount', () => fill('amount', '7'), {}],
    ['a yes/no field', 'vip', () => tick('vip'), {}],
    // Opened with its value: how a select is chosen is not this file's subject.
    ['a select field', 'kind', () => {}, { initialValues: { kind: 'a', region: 'EU' } }],
  ];

  it.each(CASES)('%s is cleared, as the one-page form clears it', async (_what, name, answer, extra) => {
    const over = { [name]: IN_EU };
    const landmark = name === 'vip' ? 'detail' : 'vip';
    const acts = async (form: Driver) => {
      fill('subject', 'Outage');
      fill('region', 'EU');
      await form.to(1, 'next');
      await drawn(name);
      await answer();
      await form.to(2, 'next');
      await form.to(0);
      fill('region', 'US');
      await form.to(2);
    };
    const first = makeDataSource(over);
    await acts(await openOnePage(first, extra));
    const onePage = await saved(first);
    cleanup();
    toastWarning.mockClear();
    const second = makeDataSource(over);
    await acts(await openWizard(second, extra, STEPS, ['subject', landmark, 'notes']));
    const wizard = await saved(second);

    expect(onePage[name]).toBeNull();
    expect(wizard[name]).toBeNull();
    expect(wizard.region).toBe('US');
    // Named to the person, as on the one-page form.
    expect(toastWarning).toHaveBeenCalledTimes(1);
  });

  it('also when no step was left through Next, so the wizard itself held nothing yet', async () => {
    const ds = makeDataSource({ detail: IN_EU });
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    fill('region', 'EU');
    await form.to(1);
    await drawn('detail');
    fill('detail', 'typed');
    await form.to(0);
    fill('region', 'US');
    await form.to(2);
    expect(await saved(ds)).toMatchObject({ region: 'US', detail: null });
  });

  it('a change made before a jump is kept when the next step opens a yes/no field nobody answered', async () => {
    const ds = makeDataSource({ detail: IN_EU });
    const steps = [['subject', 'region'], ['detail'], ['vip'], ['notes']];
    const form = await openWizard(ds, {}, steps, ['subject', 'subject', 'vip', 'notes']);
    fill('subject', 'Outage');
    fill('region', 'EU');
    press(/Next/i);
    await drawn('detail');
    fill('detail', 'typed');
    press(/Next/i);
    await drawn('vip');
    await form.to(0);
    fill('region', 'US');
    await form.to(2);
    await form.to(3);
    expect(await saved(ds)).toMatchObject({ region: 'US', detail: null });
  });

  it('a clear that hides a second field clears that one too', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ detail: IN_EU, memo: { visibleWhen: "record.detail == 'typed'" } }),
      async (form) => {
        fill('subject', 'Outage');
        fill('region', 'EU');
        await form.to(1, 'next');
        await drawn('detail');
        fill('detail', 'typed');
        await form.to(2, 'next');
        await drawn('memo');
        fill('memo', 'dependent');
        await form.to(0);
        fill('region', 'US');
        await form.to(2);
        await undrawn('memo');
      },
    );
    expect(onePage).toMatchObject({ detail: null, memo: null });
    expect(wizard).toMatchObject({ detail: null, memo: null });
  });

  it('a cleared yes/no field is read as "no" by another rule, and does not hold the save', async () => {
    const over = { vip: IN_EU, memo: UNLESS_VIP };
    const acts = async (form: Driver) => {
      fill('subject', 'Outage');
      fill('region', 'EU');
      await form.to(1, 'next');
      await drawn('vip');
      await tick('vip');
      await form.to(0);
      fill('region', 'US');
      await form.to(2);
      await drawn('memo');
      fill('memo', 'call back');
    };
    const first = makeDataSource(over);
    await acts(await openOnePage(first));
    const onePage = await saved(first);
    cleanup();
    const second = makeDataSource(over);
    await acts(await openWizard(second, {}, STEPS, ['subject', 'detail', 'notes']));
    expect(await saved(second)).toMatchObject({ vip: onePage.vip, memo: 'call back' });
    expect(onePage.vip).toBeNull();
  });

  it('a value in a field that was never shown stays, also when its step is walked through', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ detail: { ...IN_EU, defaultValue: 'preset' } }),
      async (form) => {
        fill('subject', 'Outage');
        await form.to(1, 'next');
        await form.to(2, 'next');
      },
    );
    expect(onePage.detail).toBe('preset');
    expect(wizard.detail).toBe('preset');
  });
});

describe('an edit wizard clears as the one-page edit form does (objectstack#45181)', () => {
  const STORED = { id: 'case-1', subject: 'Outage', vip: false, notes: '', detail: 'stored' };
  const EDIT = { mode: 'edit', recordId: 'case-1' };
  const ready = () => waitFor(() => expect(inputOf('subject').value).toBe('Outage'));

  it('a stored value on a skipped step that the edit hides is overwritten with null', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ detail: IN_EU }, { stored: { ...STORED, region: 'EU' } }),
      async (form) => {
        await ready();
        fill('region', 'US');
        await form.to(2);
      },
      EDIT,
    );
    expect(onePage).toEqual({ region: 'US', detail: null });
    expect(wizard).toEqual(onePage);
  });

  it('a stored value that was hidden from the start stays, also when its step is walked through', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ detail: IN_EU }, { stored: { ...STORED, region: 'US' } }),
      async (form) => {
        await ready();
        await form.to(1, 'next');
        await form.to(2, 'next');
        fill('notes', 'followed up');
      },
      EDIT,
    );
    expect(onePage).toEqual({ notes: 'followed up' });
    expect(wizard).toEqual(onePage);
  });

  it('a field locked on the record keeps its stored value', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource(
        { detail: { ...IN_EU, readonlyWhen: "record.subject == 'Outage'" } },
        { stored: { ...STORED, region: 'EU' } },
      ),
      async (form) => {
        await ready();
        fill('region', 'US');
        await form.to(2);
      },
      EDIT,
    );
    expect(onePage).toEqual({ region: 'US' });
    expect(wizard).toEqual(onePage);
  });
});

/** Dropping an answer is worse than keeping it: nothing is cleared on a verdict the form cannot reach. */
describe('a rule the form cannot judge clears nothing (objectstack#45181)', () => {
  const formula = (expression: string): Props => ({ type: 'formula', label: 'In EU', expression });
  const EU_FORMULA = formula("record.region == 'EU'");

  const answerThenMove = async (form: Driver) => {
    fill('subject', 'Outage');
    fill('region', 'EU');
    await form.to(1, 'next');
    await drawn('detail');
    fill('detail', 'typed');
    await form.to(2, 'next');
    await form.to(0);
    fill('region', 'US');
    await form.to(2);
  };

  it('CONTROL — a formula the form computes is judged on its live value, and the answer is cleared', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ in_eu: EU_FORMULA, detail: { visibleWhen: 'record.in_eu == true' } }),
      answerThenMove,
    );
    expect(onePage.detail).toBeNull();
    expect(wizard.detail).toBeNull();
  });

  it('a formula the form cannot compute: the answer is kept, as the one-page form keeps it', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({
        in_eu: formula("record.account.region == 'EU'"),
        detail: { visibleWhen: 'record.in_eu == true' },
      }),
      answerThenMove,
    );
    expect(onePage.detail).toBe('typed');
    expect(wizard).toMatchObject({ region: 'US', detail: 'typed' });
  });

  it('a broken rule: the save is refused, and its step still holds the answer', async () => {
    const ds = makeDataSource({ detail: { visibleWhen: "record.no_such_field == record.region" } });
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await form.to(1);
    await drawn('detail');
    fill('detail', 'typed');
    await form.to(0);
    fill('region', 'US');
    await form.to(2);
    press(/^Create$/i);
    await drawn('detail');
    expect(ds.create).not.toHaveBeenCalled();
    expect(inputOf('detail').value).toBe('typed');
  });

  it('formulas that land after the form opened clear no opening value', async () => {
    const { onePage, wizard } = await bothSave(
      () => makeDataSource({ in_eu: EU_FORMULA, detail: { visibleWhen: 'record.in_eu == true', defaultValue: 'preset' } }),
      async (form) => {
        fill('subject', 'Outage');
        await form.to(1, 'next');
        await undrawn('detail');
        await form.to(2, 'next');
      },
    );
    expect(onePage.detail).toBe('preset');
    expect(wizard.detail).toBe('preset');
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it('a broken rule of another step does not hold Next', async () => {
    const ds = makeDataSource({ detail: { visibleWhen: "record.no_such_field == 'x'" } });
    const form = await openWizard(ds);
    fill('subject', 'Outage');
    await form.to(1, 'next');
    await drawn('detail');
  });
});
