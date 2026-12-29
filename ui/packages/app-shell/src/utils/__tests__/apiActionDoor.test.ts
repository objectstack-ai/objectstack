/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27611 — which `type: 'api'` click goes through the action door.
 *
 * `isSameOriginApiTarget` restates the server's predicate (`@objectstack/runtime`
 * `action-execution.ts#isSameOriginApiTarget`, ADR-0066 D4 as amended), so the
 * two answer alike on every spelling below. `findDeclaredApiAction` is the
 * lookup both api handlers ask before they send a click to the door.
 */

import { beforeAll, describe, it, expect, vi } from 'vitest';
import type { MockedFunction } from 'vitest';
import { findDeclaredApiAction, isSameOriginApiTarget } from '../apiActionDoor';
// Paid at collection, not inside the clocked `beforeAll` below (check:test-source-alias).
import '@object-ui/auth';

// The door reaches the organization hint only through the emit-only export;
// the emitter is `@object-ui/auth`-internal, so the door's calls are counted
// on that function. The `unit` project runs `isolate: false`: a sibling file in
// the same worker that imported `apiActionDoor` first leaves a cached copy
// bound to the REAL export, which a top-of-file import here reads through to
// (the door then calls the real function and the mock counts 0). So the door
// and the mocked export it calls are taken together, after `resetModules`, by
// a dynamic import below.
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/auth')>()),
  notifyActiveOrganizationMayHaveMoved: vi.fn(),
  notifyOrganizationDetailsMayHaveChanged: vi.fn(),
}));

describe('isSameOriginApiTarget — the server\'s predicate, restated', () => {
  it('admits a path on this origin', () => {
    expect(isSameOriginApiTarget('/api/v1/auth/admin/ban-user')).toBe(true);
    expect(isSameOriginApiTarget('/x')).toBe(true);
  });

  it('refuses another origin, a bare slash and a non-string', () => {
    expect(isSameOriginApiTarget('https://hooks.example.test/ping')).toBe(false);
    expect(isSameOriginApiTarget('//hooks.example.test/ping')).toBe(false);
    expect(isSameOriginApiTarget('/\\hooks.example.test/ping')).toBe(false);
    expect(isSameOriginApiTarget('/')).toBe(false);
    expect(isSameOriginApiTarget('api/v1/x')).toBe(false);
    expect(isSameOriginApiTarget('')).toBe(false);
    expect(isSameOriginApiTarget(undefined)).toBe(false);
  });
});

describe('findDeclaredApiAction — the click names a declared same-origin api action', () => {
  const BAN = { name: 'ban_user', type: 'api', target: '/api/v1/auth/admin/ban-user' };
  const ARCHIVE = { name: 'archive', type: 'api', target: '/api/v1/things/${ctx.recordId}/archive' };
  const PING = { name: 'ping', type: 'api', target: 'https://hooks.example.test/ping' };
  const RUN = { name: 'run', type: 'script', target: '/api/v1/auth/admin/ban-user' };
  const OBJECTS = [{ name: 'sys_user', actions: [BAN, ARCHIVE, PING, RUN] }];

  it('finds the declaration by object, name, type and target', () => {
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'ban_user', BAN.target)).toBe(BAN);
  });

  it('matches a target the runner already interpolated', () => {
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'archive', '/api/v1/things/rec%201/archive')).toBe(ARCHIVE);
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'archive', '/api/v1/things/a/b/archive')).toBeUndefined();
  });

  it('names nothing for an off-origin declaration, another type or another target', () => {
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'ping', PING.target)).toBeUndefined();
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'run', RUN.target)).toBeUndefined();
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', 'ban_user', '/api/v1/auth/admin/unban-user')).toBeUndefined();
  });

  it('names nothing without the object, the name or the object metadata', () => {
    expect(findDeclaredApiAction(OBJECTS, 'crm_lead', 'ban_user', BAN.target)).toBeUndefined();
    expect(findDeclaredApiAction(OBJECTS, undefined, 'ban_user', BAN.target)).toBeUndefined();
    expect(findDeclaredApiAction(OBJECTS, 'sys_user', undefined, BAN.target)).toBeUndefined();
    expect(findDeclaredApiAction(undefined, 'sys_user', 'ban_user', BAN.target)).toBeUndefined();
  });
});

describe('sendApiActionThroughDoor — a declared organization move raises the organization hint (objectstack#41383)', () => {
  // The door's request is `POST /api/v1/actions/OBJECT/ACTION`, which the data
  // lane's URL-keyed hint never matches; the door raises it from the declared
  // target instead, so `AuthProvider` rereads the session as it does for a
  // direct call to the same endpoint.
  const okFetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: {} }) }));
  const refusedFetch = vi.fn(async () => ({
    ok: false,
    status: 403,
    json: async () => ({ success: false, error: { code: 'PERMISSION_DENIED', message: 'no' } }),
  }));

  let sendApiActionThroughDoor: typeof import('../apiActionDoor').sendApiActionThroughDoor;
  let notify: MockedFunction<() => void>;
  let notifyDetails: MockedFunction<() => void>;

  beforeAll(async () => {
    vi.resetModules();
    ({ sendApiActionThroughDoor } = await import('../apiActionDoor'));
    // The same fresh graph, so this is the very function the door just bound.
    const auth = await import('@object-ui/auth');
    expect(vi.isMockFunction(auth.notifyActiveOrganizationMayHaveMoved)).toBe(true);
    notify = vi.mocked(auth.notifyActiveOrganizationMayHaveMoved);
    expect(vi.isMockFunction(auth.notifyOrganizationDetailsMayHaveChanged)).toBe(true);
    notifyDetails = vi.mocked(auth.notifyOrganizationDetailsMayHaveChanged);
  });

  async function hintsFor(action: Record<string, unknown>, fetch: unknown = okFetch, subject: { objectName?: string; recordId?: unknown } = {}): Promise<number> {
    notify.mockClear();
    notifyDetails.mockClear();
    await sendApiActionThroughDoor({
      fetch: fetch as never,
      baseUrl: '',
      action: action as never,
      objectName: 'sys_organization',
      recordId: 'org_a',
      params: {},
      ...subject,
    });
    return notify.mock.calls.length;
  }

  it('a successful Leave Organization (declared target /auth/organization/leave) raises it once', async () => {
    expect(await hintsFor({ name: 'leave_organization', type: 'api', target: '/api/v1/auth/organization/leave' })).toBe(1);
  });

  it('a successful Set Active (declared target /auth/organization/set-active) raises it once', async () => {
    expect(await hintsFor({ name: 'set_active', type: 'api', target: '/api/v1/auth/organization/set-active' })).toBe(1);
  });

  it('an unrelated declared target raises nothing', async () => {
    expect(await hintsFor({ name: 'update_organization', type: 'api', target: '/api/v1/auth/organization/update' })).toBe(0);
    expect(await hintsFor({ name: 'ban_user', type: 'api', target: '/api/v1/auth/admin/ban-user' })).toBe(0);
  });

  it('a successful Rename Organization raises the details hint once and not the move hint (objectstack#43980)', async () => {
    const rename = { name: 'rename_organization', type: 'api', target: '/api/v1/auth/organization/update' };
    expect(await hintsFor(rename)).toBe(0);
    expect(notifyDetails).toHaveBeenCalledTimes(1);

    await hintsFor(rename, refusedFetch);
    expect(notifyDetails).not.toHaveBeenCalled();
    await hintsFor({ name: 'leave_organization', type: 'api', target: '/api/v1/auth/organization/leave' });
    expect(notifyDetails).not.toHaveBeenCalled();
    await hintsFor({ name: 'ban_user', type: 'api', target: '/api/v1/auth/admin/ban-user' });
    expect(notifyDetails).not.toHaveBeenCalled();
  });

  it('an action that refreshes the organization record it ran on raises it whatever route it calls (objectstack#43980)', async () => {
    const own = { name: 'rename', type: 'api', target: '/api/v1/cloud/organizations/org_a/rename', refreshAfter: true };
    const details = async (...args: Parameters<typeof hintsFor>) => {
      expect(await hintsFor(...args)).toBe(0);
      return notifyDetails.mock.calls.length;
    };
    expect(await details(own)).toBe(1);

    // Each part of the rule on its own.
    expect(await details({ ...own, refreshAfter: false })).toBe(0);
    expect(await details({ ...own, refreshAfter: undefined })).toBe(0);
    expect(await details({ ...own, method: 'GET' })).toBe(0);
    expect(await details(own, refusedFetch)).toBe(0);
    expect(await details(own, okFetch, { objectName: 'crm_lead' })).toBe(0);
    expect(await details(own, okFetch, { recordId: undefined })).toBe(0);
    // An auth endpoint is judged by its path: an invitation renames nothing.
    expect(await details({ ...own, target: '/api/v1/auth/organization/invite-member' })).toBe(0);
  });

  it('a refused door call raises nothing, and a declared GET never does', async () => {
    expect(await hintsFor({ name: 'leave_organization', type: 'api', target: '/api/v1/auth/organization/leave' }, refusedFetch)).toBe(0);
    expect(await hintsFor({ name: 'leave_organization', type: 'api', target: '/api/v1/auth/organization/leave', method: 'GET' })).toBe(0);
  });
});
