// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44083 — every object definition the provider hands on follows the
 * one rule about the company of a record: hidden until the organization is known
 * to have a second company, whichever door served the definition, and also when
 * the answer arrives after the definition is cached.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { setSeveralCompanies } from '@object-ui/core';
import { MetadataProvider, useMetadata } from '../MetadataProvider';

type Ctx = ReturnType<typeof useMetadata>;

const deal = () => ({
  name: 'deal',
  label: 'Deal',
  fields: structuredClone(injectedSystemColumnDefs({ name: 'deal', fields: {} })),
});

function mount() {
  const calls: string[] = [];
  const adapter = {
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
    getObjectSchema: async (name: string) => { calls.push(`one:${name}`); return deal(); },
    getClient: () => ({
      meta: {
        getItems: async (type: string) => { calls.push(`all:${type}`); return { type, items: type === 'object' ? [deal()] : [] }; },
        getItem: async (_type: string, name: string) => { calls.push(`one:${name}`); return { item: deal() }; },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
  const seen: { ctx: Ctx | null; renders: number } = { ctx: null, renders: 0 };
  function Probe() {
    seen.ctx = useMetadata();
    seen.renders += 1;
    return null;
  }
  render(<MetadataProvider adapter={adapter}><Probe /></MetadataProvider>);
  return { calls, seen };
}

const hidden = (item: any): boolean => item.fields.owning_company_id.hidden === true;

afterEach(() => setSeveralCompanies(undefined));

describe('the company column in the definitions MetadataProvider serves', () => {
  it.each([[undefined, true], [false, true], [true, false]])('answer %s: hidden is %s, by name and in the list', async (answer, expected) => {
    setSeveralCompanies(answer);
    const { seen } = mount();
    await waitFor(() => expect(seen.ctx).not.toBeNull());
    expect(hidden(await seen.ctx!.getItem('object', 'deal'))).toBe(expected);
    const [listed] = await seen.ctx!.ensureType('object');
    expect(hidden(listed)).toBe(expected);
    // Nothing else of the definition moves.
    expect(listed.fields.organization_id.hidden).toBe(true);
  });

  it('an answer that arrives later turns the cached definitions, tells the readers, and asks the server nothing', async () => {
    const { calls, seen } = mount();
    await waitFor(() => expect(seen.ctx).not.toBeNull());
    await act(async () => { await seen.ctx!.ensureType('object'); });
    expect(hidden((await seen.ctx!.ensureType('object'))[0])).toBe(true);

    const before = { calls: calls.length, renders: seen.renders };
    await act(async () => { setSeveralCompanies(true); });
    expect(seen.renders).toBeGreaterThan(before.renders);
    expect(hidden((await seen.ctx!.ensureType('object'))[0])).toBe(false);

    await act(async () => { setSeveralCompanies(false); });
    expect(hidden((await seen.ctx!.ensureType('object'))[0])).toBe(true);
    expect(calls).toHaveLength(before.calls);
  });
});
