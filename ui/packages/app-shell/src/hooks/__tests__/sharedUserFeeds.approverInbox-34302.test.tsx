/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#34302 — the approvals feed asks for the caller's own inbox.
 *
 * The feed used to send a client-built identity list (`approverIdentities`:
 * id, email, `position:<p>` per session position; objectui#5424 and
 * objectui#11455 pinned its spelling here). The session never carries the
 * platform administrators' slot, so a platform administrator's badge,
 * Approvals tab and Home To-do left out every request routed to
 * `platform_admin:*`. Ruling 7626577500 (letter A) moved the reading to the
 * server: an `approverId` naming the caller's own id is folded there to every
 * address the caller acts under, the slot included while they hold platform
 * standing, across organizations.
 *
 * The pins read the wire: exactly one `approverId`, the user's own id, for a
 * platform administrator and (CONTROL) for an ordinary user with positions.
 * No email, no `position:`, no `role:`, and never a client-side
 * `platform_admin:*` guess. The served `total` is what the badge counts, so a
 * platform-administered request the server lists is counted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { act, renderHook } from '@testing-library/react';

/** The signed-in session under test; swapped per case. */
let userFixture: Record<string, unknown> | null = null;
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: userFixture }),
}));

/** The UI language of the session under test. */
let languageFixture = 'en';
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => key, language: languageFixture }),
}));

/** Nothing here reads the adapter; stubbed so the module graph stays cheap. */
vi.mock('../../providers/AdapterProvider', () => ({
  useAdapter: () => ({ find: async () => ({ data: [] }), getClient: () => undefined }),
}));

vi.mock('../../utils/authToken', () => ({ bearerAuthHeaders: () => ({}) }));

import {
  useSharedPendingApprovalsCount,
  useSharedPendingApprovalRequests,
  __resetSharedUserFeeds,
  __markFirstPainted,
} from '../sharedUserFeeds';

/** Every approvals request this case issued, as parsed URLs. */
let requested: URL[] = [];
/** What the approvals route answers in this case. */
let served: Record<string, unknown> = { data: [] };

/** The `approverId` the server was given, split on commas, off the last request. */
function sentIdentities(): string[] {
  const last = requested[requested.length - 1];
  if (!last) return [];
  return (last.searchParams.get('approverId') ?? '').split(',').filter(Boolean);
}

const mount = async () => {
  const rendered = renderHook(() => useSharedPendingApprovalsCount());
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return rendered;
};

beforeEach(() => {
  requested = [];
  served = { data: [] };
  userFixture = null;
  // Module-scoped feeds outlive any one render tree, so cases would otherwise
  // inherit each other's key, rows and in-flight state.
  __resetSharedUserFeeds();
  // objectui#12980 — these cases start past the console's first paint.
  __markFirstPainted();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      requested.push(new URL(url, 'http://localhost'));
      return Promise.resolve(
        new Response(JSON.stringify(served), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  __resetSharedUserFeeds();
  // objectui#12980 — these cases start past the console's first paint.
  __markFirstPainted();
});

const PLATFORM_ADMIN = {
  id: 'u_admin',
  email: 'admin@example.com',
  role: 'user',
  positions: ['manager', 'platform_admin'],
  isPlatformAdmin: true,
};

describe('objectstack#34302 — the approvals feed asks for the caller\'s own inbox', () => {
  it('a platform administrator sends only their own id: no identity list, no slot guess', async () => {
    userFixture = PLATFORM_ADMIN;
    await mount();
    expect(requested).toHaveLength(1);
    expect(requested[0].searchParams.getAll('approverId')).toEqual(['u_admin']);
    expect(sentIdentities()).toEqual(['u_admin']);
  });

  it('counts what the server serves, a platform-administered request of another organization included', async () => {
    userFixture = PLATFORM_ADMIN;
    // The server folds the own id to `platform_admin:*` for a caller in
    // standing and serves organization B's slot request with its `total`.
    served = {
      data: [{ id: 'req_b', organization_id: 'org_b', pending_approvers: ['platform_admin:*'] }],
      total: 1,
    };
    const { result } = await mount();
    expect(result.current).toBe(1);
  });

  it('carries the organization name the server serves on a row outside the reader\'s organization, and none on their own', async () => {
    userFixture = PLATFORM_ADMIN;
    served = {
      data: [
        { id: 'req_b', organization_id: 'org_b', organization_name: 'Bravo Logistics' },
        { id: 'req_a', organization_id: 'org_a' },
      ],
      total: 2,
    };
    const rendered = renderHook(() => useSharedPendingApprovalRequests());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const byId = new Map(rendered.result.current.value.requests.map((r) => [r.id, r]));
    expect(byId.get('req_b')?.organizationName).toBe('Bravo Logistics');
    expect(byId.get('req_a')?.organizationName).toBeUndefined();
  });

  it('CONTROL: an ordinary user with positions sends the same shape, their own id only', async () => {
    userFixture = { id: 'u_1', email: 'a@b.c', role: 'user', positions: ['manager'] };
    await mount();
    expect(sentIdentities()).toEqual(['u_1']);
    expect(sentIdentities().some((i) => i.includes(':') || i.includes('@'))).toBe(false);
  });

  it('CONTROL: a session with no id at all asks nothing and answers 0', async () => {
    // `user?.id` is the sign-in gate: no id, no key, no request.
    userFixture = { positions: ['manager'], email: 'a@b.c' };
    const { result } = await mount();
    expect(requested).toEqual([]);
    expect(result.current).toBe(0);
  });
});

/**
 * objectstack#47411 — the server writes a request's texts in the language the
 * read states, and the store outlives the console's language remount: a switch
 * reads again, and rows read in the old language are never shown in the new.
 */
describe('objectstack#47411 — a language switch reads the approvals again', () => {
  const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
  const page = (label: string) => ({ data: [{ id: 'req_1', process_label: label }], total: 1 });

  beforeEach(() => {
    userFixture = PLATFORM_ADMIN;
    languageFixture = 'en';
  });
  afterEach(() => {
    languageFixture = 'en';
  });

  it('asks once more, for the same inbox, and shows only the new answer', async () => {
    served = page('Expense sign-off');
    const { result, rerender } = renderHook(() => useSharedPendingApprovalRequests());
    await flush();
    expect(JSON.stringify(result.current.value)).toContain('Expense sign-off');

    served = page('费用签批');
    languageFixture = 'zh-Hans';
    rerender();
    expect(JSON.stringify(result.current.value)).not.toContain('Expense sign-off');
    await flush();
    expect(JSON.stringify(result.current.value)).toContain('费用签批');
    expect(requested).toHaveLength(2);
    expect(sentIdentities()).toEqual(['u_admin']);
  });

  it('an answer still out under the old language is dropped, and the new one is asked for', async () => {
    const answers: Array<(body: unknown) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      answers.push((body) => resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })));
    })));
    const { result, rerender } = renderHook(() => useSharedPendingApprovalRequests());
    await flush();
    languageFixture = 'zh-Hans';
    rerender();
    await flush();
    expect(answers).toHaveLength(1);

    answers[0](page('Expense sign-off'));
    await flush();
    expect(result.current.value.requests).toEqual([]);
    expect(answers).toHaveLength(2);

    answers[1](page('费用签批'));
    await flush();
    expect(JSON.stringify(result.current.value)).toContain('费用签批');
    expect(result.current.status).toBe('ready');
  });
});
