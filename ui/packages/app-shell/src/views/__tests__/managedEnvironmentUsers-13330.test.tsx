// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13330 — the read behind Setup → Users' 「未授权」 marker on a managed
 * environment: what "beyond the baseline" means, read from the server's grant
 * rows, and the cases where the answer is unknown and the user stays unmarked.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  ManagedUserRowMarkers,
  ROSTER_STATES_PATH,
  RosterStateLoader,
  rosterStateReadVia,
  rosterStatesFrom,
  UnauthorizedUserMarker,
  UserGrantLoader,
  isGrantActive,
  isManagedEnvironment,
  readUserGrantStates,
} from '../managedEnvironmentUsers';

const NOW = Date.UTC(2026, 9, 23, 12, 0, 0);

const POSITIONS = [
  { name: 'everyone', permissionSets: ['member_default', 'accepted_default'] },
  { name: 'guest', permissionSets: ['guest_read'] },
  { name: 'sales_rep', permissionSets: ['sales'] },
  { name: 'greeter', permissionSets: ['member_default'] },
  // Lists only a baseline set, and shares its name with a permission set `closer`.
  { name: 'closer', permissionSets: ['member_default'] },
];

function sourceOf(grants: unknown, assignments: unknown) {
  return {
    find: vi.fn(async (resource: string, _params?: Record<string, unknown>) =>
      resource === 'sys_user_permission_set' ? grants : assignments,
    ),
  };
}
const registry = {
  ensureType: vi.fn(async (type: string) => (type === 'position' ? POSITIONS : [])),
};

afterEach(() => cleanup());

describe('isManagedEnvironment', () => {
  it('is true only for a served `cloudManaged: true`', () => {
    expect(isManagedEnvironment({ cloudManaged: true })).toBe(true);
    for (const features of [undefined, null, {}, { cloudManaged: false }, { cloudManaged: 'true' }]) {
      expect(isManagedEnvironment(features as never)).toBe(false);
    }
  });
});

describe('isGrantActive — the half-open window the server enforces', () => {
  it('an open window is active', () => {
    expect(isGrantActive({}, NOW)).toBe(true);
  });
  it('a grant that starts later is not active yet; one that started at now is', () => {
    expect(isGrantActive({ valid_from: NOW + 1 }, NOW)).toBe(false);
    expect(isGrantActive({ valid_from: NOW }, NOW)).toBe(true);
  });
  it('a grant that ends at now has ended', () => {
    expect(isGrantActive({ valid_until: NOW }, NOW)).toBe(false);
    expect(isGrantActive({ valid_until: NOW + 1 }, NOW)).toBe(true);
  });
  it('a bound that does not parse reads as active (uncertain is not nothing)', () => {
    expect(isGrantActive({ valid_until: 'not a date' }, NOW)).toBe(true);
  });
});

describe('readUserGrantStates', () => {
  it('a direct grant of a set the anchor does not list is beyond the baseline', async () => {
    const states = await readUserGrantStates(
      sourceOf({ data: [{ user_id: 'u1', permission_set: 'sales' }] }, { data: [] }),
      registry,
      ['u1', 'u2'],
      NOW,
    );
    expect(states.get('u1')).toBe('beyond-baseline');
    expect(states.get('u2')).toBe('baseline-only');
  });

  it('a grant of a baseline set, or one whose window is not open now, is not', async () => {
    const states = await readUserGrantStates(
      sourceOf(
        {
          data: [
            { user_id: 'u1', permission_set: 'accepted_default' },
            { user_id: 'u2', permission_set: 'sales', valid_until: NOW - 1 },
            { user_id: 'u3', permission_set: 'sales', valid_from: NOW + 1 },
          ],
        },
        { data: [] },
      ),
      registry,
      ['u1', 'u2', 'u3'],
      NOW,
    );
    expect([...states.values()]).toEqual(['baseline-only', 'baseline-only', 'baseline-only']);
  });

  it('a position counts by the sets its registry definition lists; the anchors never do', async () => {
    const states = await readUserGrantStates(
      sourceOf(
        { data: [] },
        {
          data: [
            { user_id: 'u1', position: 'sales_rep' },
            { user_id: 'u2', position: 'greeter' },
            { user_id: 'u3', position: 'guest' },
            { user_id: 'u4', position: 'sales_rep', valid_until: NOW - 1 },
          ],
        },
      ),
      registry,
      ['u1', 'u2', 'u3', 'u4'],
      NOW,
    );
    expect(states.get('u1')).toBe('beyond-baseline');
    expect(states.get('u2')).toBe('baseline-only');
    // `guest` lists a set the `everyone` anchor does not, and still says nothing of the user.
    expect(states.get('u3')).toBe('baseline-only');
    expect(states.get('u4')).toBe('baseline-only');
  });

  it('a position grants nothing by sharing its name with a permission set; only its definition counts', async () => {
    registry.ensureType.mockClear();
    const states = await readUserGrantStates(
      sourceOf(
        { data: [] },
        { data: [{ user_id: 'u1', position: 'closer' }, { user_id: 'u2', position: 'sales_rep' }] },
      ),
      registry,
      ['u1', 'u2'],
      NOW,
    );
    // `closer` lists only a baseline set; the set named `closer` is not granted
    // to its holders (the position-name fold is retired, objectstack-ai/objectstack#24757).
    expect(states.get('u1')).toBe('baseline-only');
    // Control: a position whose definition lists a set beyond the baseline.
    expect(states.get('u2')).toBe('beyond-baseline');
    // The permission-set catalogue is not read: no set is judged by its name.
    expect(registry.ensureType.mock.calls.map(([type]) => type)).toEqual(['position']);
  });

  it('a position the registry does not define leaves its user unknown', async () => {
    const states = await readUserGrantStates(
      sourceOf({ data: [] }, { data: [{ user_id: 'u1', position: 'retired_position' }] }),
      registry,
      ['u1', 'u2'],
      NOW,
    );
    expect(states.get('u1')).toBe('unknown');
    expect(states.get('u2')).toBe('baseline-only');
  });

  it.each([
    ['hasMore', { data: [{ user_id: 'u1', permission_set: 'member_default' }], hasMore: true }],
    ['a total longer than the page', { data: [{ user_id: 'u1', permission_set: 'member_default' }], total: 1001 }],
  ])('a grant answer the server reports as cut short (%s) leaves every user it did not mark unknown', async (_l, grants) => {
    const states = await readUserGrantStates(
      sourceOf(grants, { data: [{ user_id: 'u3', position: 'sales_rep' }] }),
      registry,
      ['u1', 'u2', 'u3'],
      NOW,
    );
    expect(states.get('u1')).toBe('unknown');
    expect(states.get('u2')).toBe('unknown');
    // A grant it did read still counts.
    expect(states.get('u3')).toBe('beyond-baseline');
  });

  it('asks each object once, by user', async () => {
    const source = sourceOf({ data: [] }, { data: [] });
    await readUserGrantStates(source, registry, ['u1', 'u2'], NOW);
    expect(source.find.mock.calls.map(([r]) => r).sort()).toEqual(['sys_user_permission_set', 'sys_user_position']);
    for (const [, params] of source.find.mock.calls) {
      expect(params).toMatchObject({ $filter: { user_id: { $in: ['u1', 'u2'] } } });
    }
  });

  it('rejects when a read is refused', async () => {
    const source = { find: vi.fn(async () => { throw new Error('403'); }) };
    await expect(readUserGrantStates(source, registry, ['u1'], NOW)).rejects.toThrow('403');
  });
});

describe('UnauthorizedUserMarker', () => {
  async function mountMarkers(source: { find: (...a: any[]) => Promise<unknown> }, ids: string[]) {
    const loader = new UserGrantLoader(source, registry);
    const t = (key: string, opts?: Record<string, unknown>) => String(opts?.defaultValue ?? key);
    render(
      <>
        {ids.map((id) => (
          <div key={id} data-testid={`row-${id}`}>
            <UnauthorizedUserMarker loader={loader} userId={id} t={t} />
          </div>
        ))}
      </>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('draws 「未授权」 for a user with nothing beyond the baseline, and nothing for one with a grant', async () => {
    const source = {
      find: vi.fn(async (resource: string) =>
        resource === 'sys_user_permission_set' ? { data: [{ user_id: 'u2', permission_set: 'sales' }] } : { data: [] },
      ),
    };
    await mountMarkers(source, ['u1', 'u2']);
    expect(screen.getByTestId('row-u1')).toHaveTextContent('Not authorized');
    expect(screen.getByTestId('row-u2')).toBeEmptyDOMElement();
    // Every marker the render committed is answered by one read per object.
    expect(source.find).toHaveBeenCalledTimes(2);
  });

  it('draws nothing when the read is refused: unknown is never "not authorized"', async () => {
    const source = { find: vi.fn(async () => { throw new Error('403'); }) };
    await mountMarkers(source, ['u1']);
    expect(screen.getByTestId('row-u1')).toBeEmptyDOMElement();
  });
});

// ─── objectstack#41302 — the roster state the hosting cloud reports ─────────

describe('[#41302] rosterStatesFrom — ⛔ a state that cannot be read is no state', () => {
  it('reads the two names, and every other shape as none', () => {
    const states = rosterStatesFrom(
      {
        u1: { state: 'invitation_lapsed', since: '2026-12-14T00:00:00Z' },
        u2: { state: 'removed_from_organization', since: '2026-12-14T00:00:00Z' },
        u3: { state: 'removed' },
        u4: 'removed_from_organization',
        u5: { state: 'REMOVED_FROM_ORGANIZATION' },
      },
      ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
    );
    expect(Object.fromEntries(states)).toEqual({
      u1: 'invitation_lapsed',
      u2: 'removed_from_organization',
      u3: 'none',
      u4: 'none',
      u5: 'none',
      u6: 'none',
    });
    for (const answer of [undefined, null, 'x', ['u1'], 7]) {
      expect(rosterStatesFrom(answer, ['u1']).get('u1')).toBe('none');
    }
  });

  it('an entry that throws when read is none, and the rest still read', () => {
    const answer = {
      u1: { state: 'invitation_lapsed', since: '2026-12-14T00:00:00Z' },
      get u2(): never {
        throw new Error('getter exploded');
      },
    };
    expect(Object.fromEntries(rosterStatesFrom(answer, ['u1', 'u2']))).toEqual({ u1: 'invitation_lapsed', u2: 'none' });
  });
});

describe('[#41302] ManagedUserRowMarkers', () => {
  const t = (key: string, opts?: Record<string, unknown>) => String(opts?.defaultValue ?? key);
  /** Every user beyond the baseline, so 「未授权」 never draws unless asserted. */
  const granted = {
    find: vi.fn(async (resource: string, params?: any) =>
      resource === 'sys_user_permission_set'
        ? { data: (params?.$filter?.user_id?.$in ?? []).map((id: string) => ({ user_id: id, permission_set: 'sales' })) }
        : { data: [] },
    ),
  };

  async function mountRows(read: (ids: readonly string[]) => Promise<unknown>, rows: Array<Record<string, unknown>>) {
    const grantLoader = new UserGrantLoader(granted, registry);
    const rosterLoader = new RosterStateLoader(read);
    render(
      <>
        {rows.map((row) => (
          <div key={String(row.id)} data-testid={`row-${row.id}`}>
            <ManagedUserRowMarkers grantLoader={grantLoader} rosterLoader={rosterLoader} row={row} t={t} />
          </div>
        ))}
      </>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('draws each reported state, with one read for the page of rows', async () => {
    const read = vi.fn(async (_ids: readonly string[]) => ({
      lapsed: { state: 'invitation_lapsed', since: '2026-12-14T00:00:00Z' },
      removed: { state: 'removed_from_organization', since: '2026-12-14T00:00:00Z' },
      kept: { state: 'removed_from_organization', since: '2026-12-14T00:00:00Z' },
      sqlRow: { state: 'removed_from_organization', since: '2026-12-14T00:00:00Z' },
    }));
    await mountRows(read, [
      { id: 'lapsed', banned: false },
      { id: 'removed', banned: true },
      // The last-admin exception, or a row reactivated whose invitation is
      // not yet accepted: the host keeps the state, the row is active.
      { id: 'kept', banned: false },
      // A SQL store answers the boolean as 1 (L2 N5).
      { id: 'sqlRow', banned: 1 },
      { id: 'plain', banned: false },
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    expect([...read.mock.calls[0]![0]].sort()).toEqual(['kept', 'lapsed', 'plain', 'removed', 'sqlRow']);
    expect(screen.getByTestId('row-lapsed')).toHaveTextContent('Invitation lapsed');
    expect(screen.getByTestId('row-removed')).toHaveTextContent('Removed from organization · Deactivated');
    expect(screen.getByTestId('row-sqlRow')).toHaveTextContent('Removed from organization · Deactivated');
    expect(screen.getByTestId('row-plain')).toBeEmptyDOMElement();
  });

  it('L2 N3: a removed_from_organization row that is not deactivated draws no 「已移出组织」 (the 「未授权」 rule decides)', async () => {
    await mountRows(async () => ({ kept: { state: 'removed_from_organization', since: '2026-12-14T00:00:00Z' } }), [
      { id: 'kept', banned: false },
      { id: 'unset' },
    ]);
    expect(screen.queryAllByTestId('managed-users-roster-state')).toHaveLength(0);
    expect(screen.getByTestId('row-kept')).toBeEmptyDOMElement();
  });

  it('⛔ a failed or unreadable read draws no state, never 「已移出组织」', async () => {
    await mountRows(async () => { throw new Error('503'); }, [{ id: 'a', banned: true }]);
    expect(screen.getByTestId('row-a')).toBeEmptyDOMElement();
    cleanup();
    await mountRows(async () => ({ a: { state: 'deactivation_deferred' } }), [{ id: 'a', banned: true }]);
    expect(screen.getByTestId('row-a')).toBeEmptyDOMElement();
  });

  it('a row with no state still draws 「未授权」 when the grant read says baseline only', async () => {
    const grantLoader = new UserGrantLoader({ find: vi.fn(async () => ({ data: [] })) }, registry);
    render(
      <div data-testid="row-u">
        <ManagedUserRowMarkers grantLoader={grantLoader} rosterLoader={new RosterStateLoader(async () => ({}))} row={{ id: 'u' }} t={t} />
      </div>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByTestId('row-u')).toHaveTextContent('Not authorized');
  });

  it('rosterStateReadVia posts the ids to the door and rejects a refused answer', async () => {
    const authFetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ success: true, data: { states: { u1: { state: 'invitation_lapsed' } } } }), { status: 200 }),
    );
    const read = rosterStateReadVia(authFetch, 'https://env.example');
    expect(await read(['u1'])).toEqual({ u1: { state: 'invitation_lapsed' } });
    expect(authFetch.mock.calls[0]![0]).toBe(`https://env.example${ROSTER_STATES_PATH}`);
    expect(JSON.parse(String(authFetch.mock.calls[0]![1]!.body))).toEqual({ userIds: ['u1'] });
    const refused = rosterStateReadVia(async () => new Response('{}', { status: 403 }), '');
    await expect(refused(['u1'])).rejects.toThrow('403');
  });
});
