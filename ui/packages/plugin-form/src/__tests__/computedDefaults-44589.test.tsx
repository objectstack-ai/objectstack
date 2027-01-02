/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A create form shows the default it can work out, and keeps it right while
 * the person fills the form (objectstack#44589).
 *
 * Pinned on every layout that creates a record: the value is there as the form
 * opens; it follows the fields it reads; what a person typed or cleared is
 * never written over; the save sends what the form shows; an untouched form is
 * not dirty; and an edit or view form computes nothing.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, act, screen } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { SchemaRendererContext } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '../ObjectForm';
import { ModalForm } from '../ModalForm';
import { DrawerForm } from '../DrawerForm';
import { FormDirtyReportContext } from '../formDirtyReport';

registerAllFields();

const cel = (source: string) => ({ dialect: 'cel', source });

const QUOTE = {
  name: 'quote',
  fields: {
    name: { type: 'text', label: 'Name' },
    months: { type: 'number', label: 'Months', defaultValue: 1 },
    quote_date: { type: 'date', label: 'Quote date', required: true, defaultValue: cel('today()') },
    valid_until: { type: 'date', label: 'Valid until', required: true, defaultValue: cel('addMonths(record.quote_date, record.months)') },
    code: { type: 'text', label: 'Code', defaultValue: cel("'Q-' + string(record.valid_until)") },
    sent_at: { type: 'datetime', label: 'Sent at', defaultValue: 'NOW()' },
    kind: { type: 'text', label: 'Kind', defaultValue: 'std' },
    note: { type: 'text', label: 'Note', defaultValue: cel("'note for ' + record.kind"), visibleWhen: "record.kind != 'plain'" },
  },
};
const NAMES = Object.keys(QUOTE.fields);

const makeDS = (objectSchema: unknown = QUOTE, record?: Record<string, unknown>) => ({
  getObjectSchema: vi.fn(async () => objectSchema),
  create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'q1', ...d })),
  update: vi.fn(async (_o: string, id: string, d: Record<string, unknown>) => ({ id, ...d })),
  find: vi.fn(async () => ({ data: [], total: 0 })),
  findOne: vi.fn(async () => record ?? null),
});

const input = (name: string) => document.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;
/** What the control reads; a date control's en-US text as its day. */
const shown = (name: string) => input(name)?.value.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2');
/** Type into the control and leave it, as a person does. */
const type = (name: string, value: string) => {
  fireEvent.change(input(name)!, { target: { value: value.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$2/$3/$1') } });
  fireEvent.blur(input(name)!);
};
const hint = (name: string) => document.querySelector(`[data-field="${name}"]`)?.textContent?.includes('Set automatically when saved.');
const refusal = (name: string) => !!document.querySelector(`[data-field="${name}"]`)?.textContent?.includes('is required');
/** The required mark, as the control tells it. */
const marked = (name: string) => input(name)?.getAttribute('aria-required') === 'true';
const submit = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

/** Every "unsaved changes" verdict a form reported, by whichever channel its layout has. */
let dirtyReports: boolean[] = [];
const report = (dirty: boolean) => { dirtyReports.push(dirty); };
/** Does the drawer or modal hold the page against an unload? Only a dirty one does. */
const holdsUnload = () => {
  const evt = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(evt);
  return evt.defaultPrevented;
};

const mount = (schema: Record<string, unknown> = {}, ds: any = makeDS(), timezone: string | null = 'UTC', Form: React.ComponentType<any> = ObjectForm) => {
  const result = render(
    <LocalizationProvider value={{ locale: 'en-US', timezone: timezone ?? undefined } as any}>
      <SchemaRendererContext.Provider value={{ dataSource: ds } as any}>
        <FormDirtyReportContext.Provider value={report}>
          <Form schema={{ type: 'object-form', objectName: 'quote', mode: 'create', ...schema }} dataSource={ds} />
        </FormDirtyReportContext.Provider>
      </SchemaRendererContext.Provider>
    </LocalizationProvider>,
  );
  return { ds, ...result };
};

const SECTIONS = [{ name: 'basics', label: 'Basics', fields: NAMES }];
const LAYOUTS: Array<[string, Record<string, unknown>]> = [
  ['flat', {}],
  ['sectioned', { sections: SECTIONS }],
  ['drawer', { formType: 'drawer', open: true, sections: SECTIONS }],
  ['modal', { formType: 'modal', open: true, sections: SECTIONS }],
  ['tabbed', { formType: 'tabbed', sections: SECTIONS }],
  ['wizard', { formType: 'wizard', sections: SECTIONS }],
];

beforeEach(() => {
  dirtyReports = [];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00.000Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe.each(LAYOUTS)('%s create form', (_name, layout) => {
  const opened = async (schema: Record<string, unknown> = {}, ds?: any) => {
    const result = mount({ ...layout, ...schema }, ds);
    await waitFor(() => expect(input('name')).toBeTruthy(), { timeout: 5000 });
    return result;
  };

  it('shows computed defaults as it opens, a chain of them included, and keeps the hint for NOW()', async () => {
    await opened();
    expect(shown('quote_date')).toBe('2026-12-24');
    expect(shown('valid_until')).toBe('2027-01-24');
    expect(shown('code')).toBe('Q-2027-01-24');
    expect(hint('quote_date')).toBe(false);
    expect(hint('sent_at')).toBe(true);
  });

  it('works them out again when a field they read changes', async () => {
    await opened();
    type('months', '3');
    await waitFor(() => expect(shown('valid_until')).toBe('2027-03-24'));
    expect(shown('code')).toBe('Q-2027-03-24');
    type('quote_date', '2027-01-31');
    await waitFor(() => expect(shown('valid_until')).toBe('2027-04-30'));
    expect(shown('quote_date')).toBe('2027-01-31');
  });

  it('never writes over a typed value, nor over one cleared on purpose', async () => {
    await opened();
    type('valid_until', '2027-06-01');
    type('code', '');
    type('months', '6');
    await waitFor(() => expect(shown('months')).toBe('6'));
    expect(shown('valid_until')).toBe('2027-06-01');
    expect(shown('code')).toBe('');
    expect(hint('code')).toBe(true);
  });

  it('saves what it shows, and leaves out what it does not show', async () => {
    const { ds } = await opened();
    type('months', '2');
    await waitFor(() => expect(shown('valid_until')).toBe('2027-02-24'));
    type('code', '');
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    const sent = ds.create.mock.calls[0][1];
    expect(sent).toMatchObject({ quote_date: '2026-12-24', valid_until: '2027-02-24' });
    expect(sent).not.toHaveProperty('sent_at');
    expect(sent).not.toHaveProperty('code');
  });
});

describe('an untouched create form', () => {
  // The wizard has no channel a create form's dirtiness leaves by; its step
  // form is the one the others render.
  it.each(LAYOUTS.filter(([name]) => name !== 'wizard'))('%s: is not dirty until somebody types', async (name, layout) => {
    // The overlays guard their own close; mounted as the console mounts them.
    const Overlay = name === 'drawer' ? DrawerForm : name === 'modal' ? ModalForm : undefined;
    const dirty = () => (Overlay ? holdsUnload() : dirtyReports.at(-1));
    mount(layout, makeDS(), 'UTC', Overlay);
    await waitFor(() => expect(shown('valid_until')).toBe('2027-01-24'), { timeout: 5000 });
    expect(dirty()).toBe(false);
    expect(dirtyReports).not.toContain(true);
    type('quote_date', '2027-01-01');
    await waitFor(() => expect(dirty()).toBe(true));
    // Back to the value it opened with, the default that follows it too.
    type('quote_date', '2026-12-24');
    await waitFor(() => expect(shown('valid_until')).toBe('2027-01-24'));
    await waitFor(() => expect(dirty()).toBe(false));
  });

  it('left open past midnight it is still not dirty, and it saves the day it shows', async () => {
    const { ds } = mount();
    await waitFor(() => expect(shown('quote_date')).toBe('2026-12-24'));
    vi.setSystemTime(new Date('2026-12-25T09:00:00.000Z'));
    await act(async () => {});
    expect(shown('quote_date')).toBe('2026-12-24');
    expect(dirtyReports).not.toContain(true);
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ quote_date: '2026-12-24', valid_until: '2027-01-24' });
  });

  it('opens on its computed defaults again after a save in a page', async () => {
    const { ds } = mount();
    await waitFor(() => expect(shown('quote_date')).toBe('2026-12-24'));
    type('quote_date', '2027-05-05');
    type('code', '');
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shown('quote_date')).toBe('2026-12-24'));
    expect(shown('valid_until')).toBe('2027-01-24');
    expect(shown('code')).toBe('Q-2027-01-24');
    expect(dirtyReports.at(-1)).toBe(false);
  });
});

describe('the organization decides the day', () => {
  // 23:30 UTC on the 24th, the browser's own zone in this suite.
  beforeEach(() => vi.setSystemTime(new Date('2026-12-24T23:30:00.000Z')));

  it.each([
    ['Asia/Shanghai', '2026-12-25'],
    ['America/New_York', '2026-12-24'],
  ])('in %s the form opens on %s', async (zone, day) => {
    mount({}, makeDS(), zone);
    await waitFor(() => expect(shown('quote_date')).toBe(day));
  });

  it('keeps the hint while the zone is not known, and works out what does not read the day', async () => {
    const { ds } = mount({}, makeDS(), null);
    await waitFor(() => expect(input('quote_date')).toBeTruthy());
    expect(shown('quote_date')).toBe('');
    expect(hint('quote_date')).toBe(true);
    expect(hint('valid_until')).toBe(true);
    type('quote_date', '2026-03-31');
    await waitFor(() => expect(shown('valid_until')).toBe('2026-04-30'));
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
  });
});

describe('what a computed default is not', () => {
  it("never replaces the caller's value, and leaves a caller's explicit null blank", async () => {
    mount({ initialValues: { quote_date: '2020-02-02', code: null } });
    await waitFor(() => expect(shown('quote_date')).toBe('2020-02-02'));
    expect(shown('valid_until')).toBe('2020-03-02');
    expect(shown('code')).toBe('');
    expect(hint('code')).toBe(true);
  });

  it('empties, with the hint back, when its input is gone', async () => {
    mount();
    await waitFor(() => expect(shown('valid_until')).toBe('2027-01-24'));
    type('kind', 'x');
    await waitFor(() => expect(shown('note')).toBe('note for x'));
    type('quote_date', '');
    // The server gives the emptied quote date its default, so the dates after it stand on that day.
    await waitFor(() => expect(shown('quote_date')).toBe(''));
    expect(shown('valid_until')).toBe('2027-01-24');
  });

  it('is not reported as cleared when a rule hides its field, and the save sends the same value', async () => {
    const { ds } = mount();
    await waitFor(() => expect(input('kind')).toBeTruthy());
    type('kind', 'x');
    await waitFor(() => expect(shown('note')).toBe('note for x'));
    type('kind', 'plain');
    await waitFor(() => expect(input('note')).toBeNull());
    expect(document.body.textContent).not.toContain('cleared');
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1].note).toBe('note for plain');
  });

  it.each([
    ['edit', { mode: 'edit', recordId: 'q1' }],
    ['view', { mode: 'view', recordId: 'q1' }],
  ])('an %s form computes nothing over the stored record', async (_mode, schema) => {
    mount(schema, makeDS(QUOTE, { id: 'q1', name: 'Stored', quote_date: null, valid_until: null }));
    await waitFor(() => expect(document.body.textContent + (shown('name') ?? '')).toContain('Stored'));
    expect(shown('quote_date') ?? '').toBe('');
    expect(document.body.textContent).not.toContain('2026-12-24');
  });

  it('two defaults that read each other leave the form usable and empty', async () => {
    const schema = {
      name: 'quote',
      fields: {
        name: { type: 'text', label: 'Name' },
        a: { type: 'text', label: 'A', defaultValue: cel("record.b + 'a'") },
        b: { type: 'text', label: 'B', defaultValue: cel("record.a + 'b'") },
      },
    };
    mount({}, makeDS(schema));
    await waitFor(() => expect(input('a')).toBeTruthy());
    expect([shown('a'), shown('b')]).toEqual(['', '']);
    type('b', 'x');
    await waitFor(() => expect(shown('a')).toBe('xa'));
    expect(shown('b')).toBe('x');
  });
});

describe('a wizard', () => {
  const STEPS = [
    { name: 's1', label: 'One', fields: ['name', 'quote_date', 'valid_until'] },
    { name: 's2', label: 'Two', fields: ['months', 'code'] },
  ];
  const next = () => fireEvent.click(screen.getByRole('button', { name: /next/i }));

  it('keeps a default of an earlier step following a field of a later one', async () => {
    const { ds } = mount({ formType: 'wizard', sections: STEPS });
    await waitFor(() => expect(shown('valid_until')).toBe('2027-01-24'));
    next();
    await waitFor(() => expect(shown('code')).toBe('Q-2027-01-24'));
    type('months', '3');
    await waitFor(() => expect(shown('code')).toBe('Q-2027-03-24'));
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ valid_until: '2027-03-24', code: 'Q-2027-03-24' });
  });

  it('keeps a value typed over a default, and one cleared on purpose, across a step boundary', async () => {
    const optionalDate = { ...QUOTE, fields: { ...QUOTE.fields, quote_date: { ...QUOTE.fields.quote_date, required: false } } };
    const { ds } = mount({ formType: 'wizard', sections: STEPS }, makeDS(optionalDate));
    await waitFor(() => expect(shown('valid_until')).toBe('2027-01-24'));
    type('quote_date', '');
    type('valid_until', '2027-09-09');
    next();
    await waitFor(() => expect(input('months')).toBeTruthy());
    type('months', '3');
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    const sent = ds.create.mock.calls[0][1];
    expect(sent.valid_until).toBe('2027-09-09');
    expect(sent).not.toHaveProperty('quote_date');
  });

  it('refuses at the end a required default emptied on a step left without its check (objectstack#47129)', async () => {
    const { ds } = mount({ formType: 'wizard', allowSkip: true, sections: STEPS });
    await waitFor(() => expect(shown('quote_date')).toBe('2026-12-24'));
    type('quote_date', '');
    fireEvent.click(screen.getByRole('button', { name: /two/i }));
    await waitFor(() => expect(input('months')).toBeTruthy());
    submit();
    await waitFor(() => expect(input('quote_date')).toBeTruthy());
    expect([shown('quote_date'), marked('quote_date')]).toEqual(['', true]);
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('CONTROL: does not ask for the default of a step nobody opened', async () => {
    const steps = [{ name: 's1', label: 'One', fields: ['name'] }, { name: 's2', label: 'Two', fields: ['quote_date'] }, { name: 's3', label: 'Three', fields: ['months'] }];
    const { ds } = mount({ formType: 'wizard', allowSkip: true, sections: steps });
    await waitFor(() => expect(input('name')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /three/i }));
    await waitFor(() => expect(input('months')).toBeTruthy());
    submit();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
  });
});

describe('a required field whose default the form works out (objectstack#47129)', () => {
  const FIELDS = {
    name: { type: 'text', label: 'Name' },
    base: { type: 'text', label: 'Base', defaultValue: 'b' },
    ready: { type: 'text', label: 'Ready' },
    req: { type: 'text', label: 'Req', required: true, defaultValue: cel("'x-' + record.base") },
    req_when: { type: 'text', label: 'Req when', requiredWhen: "record.ready == 'yes'", defaultValue: cel("'w-' + record.base") },
    optional: { type: 'text', label: 'Optional', defaultValue: cel("'o-' + record.base") },
    empty: { type: 'text', label: 'Empty', required: true, defaultValue: cel("record.base == 'full' ? 'e' : null") },
    stamp: { type: 'datetime', label: 'Stamp', required: true, defaultValue: 'NOW()' },
  };
  const SCHEMA = { name: 'quote', fields: FIELDS };
  const sections = [{ name: 'all', label: 'All', fields: Object.keys(FIELDS) }];

  describe.each(LAYOUTS)('%s create form', (_name, layout) => {
    const open = async (schema: Record<string, unknown> = {}) => {
      const result = mount({ ...layout, ...('sections' in layout ? { sections } : {}), ...schema }, makeDS(SCHEMA));
      await waitFor(() => expect(shown('optional')).toBe('o-b'), { timeout: 5000 });
      return result;
    };

    it('is marked, and a save with it emptied is refused; the value it opened with saves', async () => {
      const { ds } = await open();
      expect(marked('req')).toBe(true);
      type('req', '');
      expect(marked('req')).toBe(true);
      expect(hint('req')).toBe(false);
      submit();
      await waitFor(() => expect(refusal('req')).toBe(true));
      expect(ds.create).not.toHaveBeenCalled();
      type('req', 'mine');
      expect(marked('req')).toBe(true);
      submit();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ req: 'mine' });
    });

    it('follows `requiredWhen` the same way', async () => {
      const { ds } = await open();
      expect(marked('req_when')).toBe(false);
      type('ready', 'yes');
      await waitFor(() => expect(marked('req_when')).toBe(true));
      type('req_when', '');
      submit();
      await waitFor(() => expect(refusal('req_when')).toBe(true));
      expect(ds.create).not.toHaveBeenCalled();
      type('ready', 'no');
      await waitFor(() => expect(refusal('req_when')).toBe(false));
    });

    it('CONTROL: optional, worked out to nothing, or the server\'s: not marked, left out of the save', async () => {
      const { ds } = await open();
      type('optional', '');
      expect([marked('optional'), marked('empty'), marked('stamp')]).toEqual([false, false, false]);
      expect([hint('optional'), hint('empty'), hint('stamp')]).toEqual([true, false, true]);
      submit();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      const sent = ds.create.mock.calls[0][1];
      expect(sent).toMatchObject({ req: 'x-b' });
      for (const name of ['optional', 'empty', 'stamp']) expect(sent).not.toHaveProperty(name);
    });
  });

  it('keeps the mark over a value the caller opened the form with', async () => {
    mount({ initialValues: { req: 'theirs' } }, makeDS(SCHEMA));
    await waitFor(() => expect(shown('req')).toBe('theirs'));
    expect(marked('req')).toBe(true);
  });

  it('takes the refusal back when the default can no longer be worked out', async () => {
    const { ds } = mount({}, makeDS({ name: 'quote', fields: { base: FIELDS.base, req: { ...FIELDS.req, defaultValue: cel("record.base == 'b' ? 'x' : null") } } }));
    await waitFor(() => expect(shown('req')).toBe('x'));
    type('req', '');
    submit();
    await waitFor(() => expect(refusal('req')).toBe(true));
    type('base', 'c');
    await waitFor(() => expect(refusal('req')).toBe(false));
    expect(marked('req')).toBe(false);
    expect(ds.create).not.toHaveBeenCalled();
  });

  it('keeps the rule a form view restates over an optional field', async () => {
    const { ds } = mount({ sections: [{ name: 'all', fields: ['name', { field: 'optional', required: true }, 'base'] }] }, makeDS(SCHEMA));
    await waitFor(() => expect(shown('optional')).toBe('o-b'));
    expect(marked('optional')).toBe(true);
    type('optional', '');
    submit();
    await waitFor(() => expect(refusal('optional')).toBe(true));
    expect(ds.create).not.toHaveBeenCalled();
  });
});
