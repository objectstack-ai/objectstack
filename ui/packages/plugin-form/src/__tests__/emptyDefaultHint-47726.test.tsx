/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47726 — "Set automatically when saved." is a promise, so a create
 * form makes it only while the server may still fill the field. A computed
 * default falls into one of three cases:
 *
 *   1. worked out, with a value: shown, no hint;
 *   2. it comes to nothing: worked out and empty, or the expression faults
 *      over this record. The save stores nothing either, so no hint;
 *   3. only the server can answer: the hint stays.
 *
 * `required` is judged as before in all three.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { PredicateScopeProvider, SchemaRendererContext } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '../ObjectForm';

registerAllFields();

const cel = (source: string) => ({ dialect: 'cel', source });
const IF_LEAD = "'lead' in current_user.positions ? current_user.id : null";

const CASE = {
  name: 'case',
  fields: {
    name: { type: 'text', label: 'Name' },
    // A default that depends on the reader, and a required one.
    coordinator: { type: 'text', label: 'Coordinator', defaultValue: cel(IF_LEAD) },
    approver: { type: 'text', label: 'Approver', required: true, defaultValue: cel(IF_LEAD) },
    // One that depends on another field, and one that is an empty text.
    region: { type: 'text', label: 'Region', defaultValue: cel("record.name == 'north' ? 'N' : null") },
    remark: { type: 'text', label: 'Remark', defaultValue: cel("''") },
    // One that faults while the name is no number: the server leaves it unset too.
    serial: { type: 'text', label: 'Serial', defaultValue: cel('string(int(record.name))') },
    // Only the server can answer these.
    sent_at: { type: 'datetime', label: 'Sent at', defaultValue: 'NOW()' },
    stamped: { type: 'text', label: 'Stamped', defaultValue: cel("now() != null ? 'x' : null") },
  },
};
const NAMES = Object.keys(CASE.fields);
const SECTIONS = [{ name: 'basics', label: 'Basics', fields: NAMES }];
const LAYOUTS: Array<[string, Record<string, unknown>]> = [
  ['flat', {}],
  ['sectioned', { sections: SECTIONS }],
  ['drawer', { formType: 'drawer', open: true, sections: SECTIONS }],
  ['modal', { formType: 'modal', open: true, sections: SECTIONS }],
  ['tabbed', { formType: 'tabbed', sections: SECTIONS }],
  ['wizard', { formType: 'wizard', sections: SECTIONS }],
];

const row = (name: string) => document.querySelector<HTMLElement>(`[data-field="${name}"]`);
const input = (name: string) => row(name)?.querySelector('input') as HTMLInputElement | null | undefined;
const hinted = () => NAMES.filter((name) => row(name)?.querySelector('[data-server-default-hint]'));
const type = (name: string, value: string) => {
  fireEvent.change(input(name)!, { target: { value } });
  fireEvent.blur(input(name)!);
};

const user = (positions: string[]) => ({ current_user: { id: 'u1', positions } });

const tree = (schema: Record<string, unknown>, scope: Record<string, unknown>, ds: unknown) => (
  <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC' } as any}>
    <PredicateScopeProvider scope={scope}>
      <SchemaRendererContext.Provider value={{ dataSource: ds } as any}>
        <ObjectForm
          schema={{ type: 'object-form', objectName: 'case', mode: 'create', ...schema } as any}
          dataSource={ds as any}
        />
      </SchemaRendererContext.Provider>
    </PredicateScopeProvider>
  </LocalizationProvider>
);

const open = async (schema: Record<string, unknown>, positions: string[]) => {
  const ds = {
    getObjectSchema: vi.fn(async () => CASE),
    create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'c1', ...d })),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
  };
  const result = render(tree(schema, user(positions), ds));
  await waitFor(() => expect(input('stamped')).toBeTruthy(), { timeout: 5000 });
  return { ds, ...result };
};

afterEach(() => cleanup());

describe.each(LAYOUTS)('%s create form — the "set on save" hint of a computed default (objectstack#47726)', (_name, layout) => {
  it('is not under a default worked out to nothing, and stays under one only the server can answer', async () => {
    await open(layout, []);
    expect(input('coordinator')!.value).toBe('');
    expect(hinted()).toEqual(['sent_at', 'stamped']);
  });

  it('CONTROL — a reader the default has a value for sees the value', async () => {
    await open(layout, ['lead']);
    expect(input('coordinator')!.value).toBe('u1');
    expect(hinted()).toEqual(['sent_at', 'stamped']);
  });
});

describe('the hint follows what the save would store (objectstack#47726)', () => {
  it('goes and comes with the value the default depends on', async () => {
    await open({}, []);
    type('name', 'north');
    await waitFor(() => expect(input('region')!.value).toBe('N'));
    // Cleared by hand: the save leaves the field out, and the server fills it.
    type('region', '');
    await waitFor(() => expect(hinted()).toEqual(['region', 'sent_at', 'stamped']));
    // The same empty field, once its default is empty too.
    type('name', 'south');
    await waitFor(() => expect(hinted()).toEqual(['sent_at', 'stamped']));
  });

  it('is not under a default that faults, and the default is shown once it evaluates', async () => {
    await open({}, []);
    type('name', 'north');
    await waitFor(() => expect(input('region')!.value).toBe('N'));
    expect(input('serial')!.value).toBe('');
    expect(hinted()).toEqual(['sent_at', 'stamped']);
    type('name', '12');
    await waitFor(() => expect(input('serial')!.value).toBe('12'));
    // Cleared by hand: the server would fill it, so the line is back.
    type('serial', '');
    await waitFor(() => expect(hinted()).toEqual(['serial', 'sent_at', 'stamped']));
    // The same empty field, once its default faults again.
    type('name', 'south');
    await waitFor(() => expect(hinted()).toEqual(['sent_at', 'stamped']));
  });

  it('is never drawn and then taken back while the form opens', async () => {
    const seen: string[][] = [];
    const observer = new MutationObserver(() => {
      if (input('stamped')) seen.push(hinted());
    });
    observer.observe(document.body, { childList: true, subtree: true });
    await open({}, []);
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    observer.disconnect();
    for (const names of seen) expect(names).toEqual(['sent_at', 'stamped']);
  });

  it('leaves a required field as it was judged: unmarked, and not refused on the form', async () => {
    const { ds } = await open({}, []);
    expect(row('approver')!.querySelector('[data-required-marker]')).toBeNull();
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).not.toHaveProperty('approver');
  });

  it("a caller's explicit blank keeps the hint only where the server would fill it", async () => {
    await open({ initialValues: { coordinator: null } }, []);
    expect(hinted()).toEqual(['sent_at', 'stamped']);
    cleanup();
    await open({ initialValues: { coordinator: null } }, ['lead']);
    expect(input('coordinator')!.value).toBe('');
    expect(hinted()).toEqual(['coordinator', 'sent_at', 'stamped']);
  });
});
