// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The auth service's links are built under the deployment's public origin
 * (`publicOriginService`, `@objectstack/core`), ruling B′ on the origin fold:
 *
 *  - a configured, non-loopback `baseUrl` option REGISTERS that origin:
 *    it outranks `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`, and must
 *    agree with the approvals plugin's `publicBaseUrl`, or the boot fails
 *    naming both (F1); a loopback one (`http://localhost:PORT`, as the dev
 *    tooling fills it in) is not a declaration and registers nothing (ruling
 *    record 7880400551);
 *  - the links read the resolver, and only when it answers none fall back to
 *    the plugin's own reading of its option: loopback in development (F2), a
 *    bare host given `https://` (F3), a variable set empty (F4).
 *
 * Each row boots the real `AuthPlugin.init()` against a kernel-shaped context
 * whose `public-origin` slot holds a resolver over the row's own environment.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  PUBLIC_ORIGIN_SERVICE,
  PublicOriginRegistrationError,
  createPublicOriginService,
  type PublicOriginEnv,
  type PublicOriginService,
} from '@objectstack/core';
// The SSO discovery guard loads it inside a function body; paid at collection.
import '@objectstack/core/egress';
import { AuthPlugin, type AuthPluginOptions } from './auth-plugin';
import type { AuthManager } from './auth-manager';
import { invitationAcceptPath } from './invitation-link-action';
import { AUTH_BASE_URL_REGISTRANT, authCanonicalOrigin, registerAuthBaseUrl, repairAuthBaseUrl } from './auth-public-origin';

const SECRET = 'test-secret-at-least-32-chars-long';
const APPROVALS = '@objectstack/plugin-approvals publicBaseUrl option';

/** `AuthPlugin.init()` on a context whose resolver reads `env`; `before` runs on the resolver first (another plugin's init). */
async function initAuth(
  options: AuthPluginOptions,
  env: PublicOriginEnv,
  before?: (origins: PublicOriginService) => void,
): Promise<{ manager: AuthManager; origins: PublicOriginService; readsDuringInit: number }> {
  const origins = createPublicOriginService({ env: () => env });
  before?.(origins);
  const resolve = vi.spyOn(origins, 'resolve');
  const registered = new Map<string, unknown>([[PUBLIC_ORIGIN_SERVICE, origins]]);
  const ctx: any = {
    registerService: vi.fn((name: string, svc: unknown) => registered.set(name, svc)),
    getService: vi.fn((name: string) => {
      if (name === 'manifest') return { register: vi.fn() };
      if (name === 'data') return undefined;
      if (registered.has(name)) return registered.get(name);
      throw new Error(`Service not found: ${name}`);
    }),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn(),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  };
  await new AuthPlugin({ secret: SECRET, ...options }).init(ctx);
  const readsDuringInit = resolve.mock.calls.length;
  resolve.mockRestore();
  return { manager: registered.get('auth') as AuthManager, origins, readsDuringInit };
}

/** What `initAuth` threw, as a registration refusal. */
async function refusalOf(boot: Promise<unknown>): Promise<PublicOriginRegistrationError> {
  const err = await boot.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(PublicOriginRegistrationError);
  return err as PublicOriginRegistrationError;
}

describe('a configured baseUrl registers the deployment origin, and the links follow the resolver', () => {
  it('the configured address and the variable agree: links on it, registered under the auth option', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'https://Crm.Example.com/' }, { OS_AUTH_URL: 'https://crm.example.com' });
    expect(origins.resolve()).toEqual({ origin: 'https://crm.example.com', source: 'registered', registrant: AUTH_BASE_URL_REGISTRANT });
    expect(manager.getConsoleUrl(invitationAcceptPath('inv_1'))).toBe(`https://crm.example.com/_console${invitationAcceptPath('inv_1')}`);
  });

  it('[F1] the approvals option registered another address first: the boot fails naming both settings', async () => {
    const refusal = await refusalOf(initAuth({ baseUrl: 'https://crm.example.com' }, {}, (o) => o.register(APPROVALS, 'https://approvals.example.com')));
    expect(refusal).toMatchObject({
      reason: 'conflict',
      registrant: AUTH_BASE_URL_REGISTRANT,
      origin: 'https://crm.example.com',
      standing: { registrant: APPROVALS, origin: 'https://approvals.example.com' },
    });
  });

  it('[B′] a configured address outranks a process-wide variable that names another (one kernel of a multi-tenant host)', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'https://tenant.example.com' }, { OS_BASE_URL: 'https://control.example.com' });
    expect(origins.resolve()).toMatchObject({ origin: 'https://tenant.example.com', source: 'registered' });
    expect(manager.getConsoleUrl('/login')).toBe('https://tenant.example.com/_console/login');
  });

  it('nothing is read in init(): both route tables read the origin when a request comes, and a later registrant is not `late`', async () => {
    const { manager, readsDuringInit, origins } = await initAuth({ baseUrl: 'http://localhost:3000', baseUrlDefaulted: true }, {});
    expect(readsDuringInit).toBe(0);
    // A plugin whose init() runs after auth's still registers.
    origins.register(APPROVALS, 'https://approvals.example.com');
    expect(manager.getConsoleUrl('/login')).toBe('https://approvals.example.com/_console/login');
  });

  it('only the approvals option set: the auth links follow it, where they used to say localhost', async () => {
    const { manager } = await initAuth(
      { baseUrl: 'http://localhost:3000', baseUrlDefaulted: true },
      {},
      (o) => o.register(APPROVALS, 'https://approvals.example.com'),
    );
    expect(manager.getConsoleUrl('/login')).toBe('https://approvals.example.com/_console/login');
  });

  it('[F2] nothing configured: no registration, and the links keep the loopback fallback', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'http://localhost:3000', baseUrlDefaulted: true }, {});
    expect(origins.resolve()).toMatchObject({ origin: undefined, source: 'none' });
    expect(manager.getConsoleUrl('/login')).toBe('http://localhost:3000/_console/login');
  });

  it('[B′ loopback] a configured loopback address is not a declaration: nothing registered, the loopback stays the fallback', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'http://localhost:4000' }, {});
    expect(origins.resolve()).toMatchObject({ origin: undefined, source: 'none' });
    expect(manager.getConsoleUrl('/login')).toBe('http://localhost:4000/_console/login');
  });

  it('[B′ loopback] beside a registered publicBaseUrl a loopback baseUrl does not conflict: the boot succeeds and the links follow the registration', async () => {
    const { manager, origins } = await initAuth(
      { baseUrl: 'http://localhost:4000' },
      {},
      (o) => o.register(APPROVALS, 'https://approvals.example.com'),
    );
    expect(origins.resolve()).toMatchObject({ origin: 'https://approvals.example.com', source: 'registered', registrant: APPROVALS });
    expect(manager.getConsoleUrl('/login')).toBe('https://approvals.example.com/_console/login');
  });

  it('[B′ loopback] the dev tooling\'s auto-filled localhost:PORT (no baseUrlDefaulted) does not outrank OS_BASE_URL', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'http://127.0.0.1:5173' }, { OS_BASE_URL: 'https://base.example.com' });
    expect(origins.resolve()).toMatchObject({ origin: 'https://base.example.com', source: 'OS_BASE_URL' });
    expect(manager.getConsoleUrl('/login')).toBe('https://base.example.com/_console/login');
  });

  it('[F3] a bare host is given https:// and registered, so every reader names the same absolute address', async () => {
    const { manager, origins } = await initAuth({ baseUrl: 'cloud.example.com' }, { OS_AUTH_URL: 'cloud.example.com' });
    expect(origins.resolve()).toMatchObject({ origin: 'https://cloud.example.com', source: 'registered' });
    expect(manager.getConsoleUrl('/login')).toBe('https://cloud.example.com/_console/login');
  });

  it('[F4] a variable set empty (serve hands the empty value on): no registration, the loopback fallback', async () => {
    const { manager, origins } = await initAuth({ baseUrl: '' }, { OS_AUTH_URL: '', OS_BASE_URL: 'https://base.example.com' });
    expect(origins.resolve()).toMatchObject({ origin: undefined, source: 'none' });
    expect(manager.getConsoleUrl('/login')).toBe('http://localhost:3000/_console/login');
  });
});

describe('the helpers', () => {
  it('repairAuthBaseUrl is the plugin\'s reading of its option, unchanged', () => {
    expect(repairAuthBaseUrl(undefined)).toBe('http://localhost:3000');
    expect(repairAuthBaseUrl(' https://App.example.com/ ')).toBe('https://App.example.com');
    expect(repairAuthBaseUrl('cloud.example.com')).toBe('https://cloud.example.com');
  });

  it('authCanonicalOrigin without a resolver is that reading alone', () => {
    expect(authCanonicalOrigin(undefined, 'cloud.example.com')).toBe('https://cloud.example.com');
    expect(authCanonicalOrigin(() => createPublicOriginService({ env: () => ({}) }), 'cloud.example.com')).toBe('https://cloud.example.com');
  });

  it('registerAuthBaseUrl registers nothing for a host-defaulted value', () => {
    const origins = createPublicOriginService({ env: () => ({}) });
    registerAuthBaseUrl(origins, 'https://crm.example.com', true);
    expect(origins.resolve().source).toBe('none');
  });

  it('registerAuthBaseUrl registers nothing for a loopback value, configured or not', () => {
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:8080', 'http://[::1]:4000', 'http://app.localhost']) {
      const origins = createPublicOriginService({ env: () => ({}) });
      registerAuthBaseUrl(origins, url, false);
      expect(origins.resolve().source).toBe('none');
    }
  });
});
