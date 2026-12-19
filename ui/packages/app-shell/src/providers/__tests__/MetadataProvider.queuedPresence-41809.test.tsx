// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41809 — the presence read's names leave together, and an object
 * read joins the presence read rather than asking by name.
 *
 * Measured on the dev CRM: a record route asked its lookup targets in one
 * `?names=` read and the account menu's names in another, on the same
 * landing; and the owner lookup cell asked `GET /meta/object/sys_user` beside
 * the `?names=` read that served the same definition.
 *
 * Pinned through the REAL `MetadataProvider`, with a client double that
 * records each call as its URL would read:
 *  - two presence asks in one task leave in ONE `?names=` request;
 *  - `getItem('object', name)` for a name that read is still asking waits for
 *    it and answers its served definition: no by-name read;
 *  - a name that read left out (absent) is read by name, as before.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MetadataProvider, useMetadata } from '../MetadataProvider';

type Ctx = ReturnType<typeof useMetadata>;
type Def = { name: string; nameField?: string; fields?: Record<string, unknown> };

const OBJECTS: Def[] = [
  { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' } } },
  { name: 'sys_session', fields: { token: { type: 'text' } } },
  { name: 'sys_audit_log', fields: { actor: { type: 'text' } } },
];

function makeAdapter(calls: string[], hold: { names: boolean; release: () => void }) {
  const held: Array<() => void> = [];
  hold.release = () => held.splice(0).forEach((go) => go());
  return {
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
    getObjectSchema: (name: string) => {
      calls.push(`object/${name}`);
      const item = OBJECTS.find((o) => o.name === name);
      return item ? Promise.resolve(structuredClone(item)) : Promise.reject(Object.assign(new Error('nf'), { httpStatus: 404 }));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          if (options?.names) {
            calls.push(`${type}?names=${options.names.join(',')}`);
            const named = type === 'object' ? OBJECTS.filter((o) => options.names!.includes(o.name)) : [];
            const answer = { type, items: structuredClone(named) };
            return hold.names ? new Promise((resolve) => held.push(() => resolve(answer))) : Promise.resolve(answer);
          }
          calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          return Promise.resolve({ type, items: [] });
        },
        getItem: (type: string, name: string) => {
          calls.push(`${type}/${name}`);
          return Promise.reject(Object.assign(new Error('nf'), { httpStatus: 404 }));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

function mount() {
  const calls: string[] = [];
  const hold = { names: false, release: () => {} };
  let latest: Ctx | null = null;
  function Probe() {
    latest = useMetadata();
    return null;
  }
  render(
    <MetadataProvider adapter={makeAdapter(calls, hold)}>
      <Probe />
    </MetadataProvider>,
  );
  return { calls, hold, ctx: () => latest as unknown as Ctx };
}

const objectCalls = (calls: string[]) => calls.filter((c) => c.startsWith('object?') || c.startsWith('object/') || c === 'object');
const presence = (ctx: Ctx, names: string[]) => ctx.readObjectScope!({ names, views: false, batch: true } as never);

afterEach(() => cleanup());

describe('objectstack#41809 — the presence read leaves once per task, and object reads join it', () => {
  it('two presence asks in one task leave in ONE `?names=` request', async () => {
    const { calls, ctx } = mount();
    await waitFor(() => expect(ctx()).not.toBeNull());
    act(() => {
      presence(ctx(), ['sys_user', 'sys_audit_log']);
      presence(ctx(), ['sys_session']);
    });
    await waitFor(() => expect(objectCalls(calls).length).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(objectCalls(calls)).toEqual(['object?names=sys_user,sys_audit_log,sys_session']);
  });

  it('an object read of a name the presence read is asking waits for it, and asks nothing by name', async () => {
    const { calls, hold, ctx } = mount();
    await waitFor(() => expect(ctx()).not.toBeNull());
    hold.names = true;
    act(() => { presence(ctx(), ['sys_user']); });
    let read: Promise<unknown> | null = null;
    act(() => { read = ctx().getItem('object', 'sys_user'); });
    await waitFor(() => expect(objectCalls(calls)).toEqual(['object?names=sys_user']));

    act(() => hold.release());
    const item = (await read) as Def | null;
    expect(item?.name).toBe('sys_user');
    expect(item?.nameField).toBe('name');
    expect(objectCalls(calls)).toEqual(['object?names=sys_user']);
  });

  it('CONTROL: a name the presence read left out is read by name', async () => {
    const { calls, ctx } = mount();
    await waitFor(() => expect(ctx()).not.toBeNull());
    act(() => { presence(ctx(), ['sys_gone']); });
    await waitFor(() => expect(objectCalls(calls)).toEqual(['object?names=sys_gone']));
    await act(async () => { await ctx().getItem('object', 'sys_gone').catch(() => null); });
    expect(objectCalls(calls)).toContain('object/sys_gone');
  });
});
