// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The deployment's public origin (ADR-0043, URL clause as amended
 * 2026-12-11): one resolver per kernel, read by every link that leaves the
 * Console.
 *
 *  - the answer is a registered origin, else the environment's address in the
 *    order `os serve` reads it, else none — never a guessed localhost;
 *  - every answer is normalised once, so two readers hand out the same bytes;
 *  - one deployment, one origin: a second registration naming another address
 *    is refused, and so is one that disagrees with the address a set, usable
 *    variable names (#40836, ruling B), or that arrives after an answer was
 *    handed out and would change it;
 *  - the kernel keeps one instance on the `public-origin` slot, whoever asks
 *    first.
 */

import { describe, it, expect } from 'vitest';
import { LiteKernel } from './lite-kernel';
import type { Plugin, PluginContext } from './types';
import {
  PUBLIC_ORIGIN_SERVICE,
  PublicOriginRegistrationError,
  createPublicOriginService,
  normalizePublicOrigin,
  publicOriginService,
  resolveEnvPublicOrigin,
  type PublicOriginService,
} from './public-origin';

/** What `register` threw, or `undefined` when it accepted the registration. */
function refusalOf(act: () => void): PublicOriginRegistrationError | undefined {
  try {
    act();
  } catch (err) {
    if (err instanceof PublicOriginRegistrationError) return err;
    throw err;
  }
  return undefined;
}

describe('normalizePublicOrigin', () => {
  it('reads an absolute http(s) URL as scheme, host and base path, with no trailing slash', () => {
    expect(normalizePublicOrigin('https://app.example.test')).toBe('https://app.example.test');
    expect(normalizePublicOrigin('  https://app.example.test///  ')).toBe('https://app.example.test');
    expect(normalizePublicOrigin('http://intranet.example.test:8080//')).toBe('http://intranet.example.test:8080');
    // A deployment served under a sub-path keeps it.
    expect(normalizePublicOrigin('https://app.example.test/crm/')).toBe('https://app.example.test/crm');
  });

  it('gives one spelling to one destination: host case and a default port do not make a second origin', () => {
    expect(normalizePublicOrigin('https://Approvals.Example.test:443/')).toBe('https://approvals.example.test');
    expect(normalizePublicOrigin('http://APP.example.test:80')).toBe('http://app.example.test');
  });

  it('carries the address only: no username, password, query or fragment', () => {
    expect(normalizePublicOrigin('https://ada:secret@app.example.test/base?x=1#top')).toBe('https://app.example.test/base');
  });

  it('refuses what is not an absolute http(s) URL', () => {
    for (const bad of ['', '   ', 'app.example.test', '/relative', 'ftp://files.example.test', 'javascript:alert(1)', 'https://']) {
      expect(normalizePublicOrigin(bad), bad).toBeUndefined();
    }
    expect(normalizePublicOrigin(undefined)).toBeUndefined();
  });
});

describe('resolveEnvPublicOrigin', () => {
  it('reads OS_AUTH_URL, then BETTER_AUTH_URL, then OS_BASE_URL', () => {
    const all = { OS_AUTH_URL: 'https://auth.example.test/', BETTER_AUTH_URL: 'https://legacy.example.test', OS_BASE_URL: 'https://base.example.test' };
    expect(resolveEnvPublicOrigin(all)).toEqual({ origin: 'https://auth.example.test', source: 'OS_AUTH_URL' });
    expect(resolveEnvPublicOrigin({ ...all, OS_AUTH_URL: undefined })).toEqual({ origin: 'https://legacy.example.test', source: 'BETTER_AUTH_URL' });
    expect(resolveEnvPublicOrigin({ OS_BASE_URL: 'https://base.example.test/app/' })).toEqual({ origin: 'https://base.example.test/app', source: 'OS_BASE_URL' });
  });

  it('a variable set to the empty string is a value, and an unusable one: the chain does not read past it', () => {
    const got = resolveEnvPublicOrigin({ OS_AUTH_URL: '', OS_BASE_URL: 'https://base.example.test' });
    expect(got).toMatchObject({ origin: undefined, source: 'none' });
    expect(got.problem).toContain('OS_AUTH_URL');
  });

  it('with nothing set there is no origin — never a guessed localhost — and the reason names the variables', () => {
    const got = resolveEnvPublicOrigin({ OS_PORT: '3000' });
    expect(got).toMatchObject({ origin: undefined, source: 'none' });
    // All three, the legacy name included: any of them would have been read.
    for (const name of ['OS_AUTH_URL', 'BETTER_AUTH_URL', 'OS_BASE_URL']) expect(got.problem).toContain(name);
  });

  it('a value that is not an absolute http(s) URL is refused, named by its variable and never repeated', () => {
    for (const bad of ['app.example.test', '/relative', 'ftp://files.example.test', 'javascript:alert(1)']) {
      const got = resolveEnvPublicOrigin({ OS_BASE_URL: bad });
      expect(got).toMatchObject({ origin: undefined, source: 'none' });
      expect(got.problem).toContain('OS_BASE_URL');
      expect(got.problem).not.toContain(bad);
    }
  });
});

describe('the public-origin service', () => {
  it('answers the registered origin, and says who registered it', () => {
    const origins = createPublicOriginService({ env: () => ({}) });
    origins.register('a host option', 'https://Opt.Example.test:443/');
    expect(origins.resolve()).toEqual({ origin: 'https://opt.example.test', source: 'registered', registrant: 'a host option' });
  });

  it('accepts a registration that names the variables\' own address, in any spelling', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_AUTH_URL: 'https://auth.example.test/', OS_BASE_URL: 'https://base.example.test' }) });
    expect(refusalOf(() => origins.register('a host option', 'https://AUTH.example.test:443'))).toBeUndefined();
    expect(origins.resolve()).toEqual({ origin: 'https://auth.example.test', source: 'registered', registrant: 'a host option' });
  });

  it('[#40836 F1] refuses a registration that disagrees with a set, usable variable, naming both settings and both addresses', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_AUTH_URL: 'https://auth.example.test', OS_BASE_URL: 'https://p.example.test' }) });
    const refusal = refusalOf(() => origins.register('@objectstack/plugin-approvals publicBaseUrl option', 'https://p.example.test/'));
    expect(refusal).toMatchObject({
      reason: 'environment',
      registrant: '@objectstack/plugin-approvals publicBaseUrl option',
      origin: 'https://p.example.test',
      standing: { origin: 'https://auth.example.test', source: 'OS_AUTH_URL' },
    });
    // The variable that wins the chain is the one named, not a later one that happens to agree.
    expect(refusal?.message).toContain('OS_AUTH_URL');
    expect(refusal?.message).toContain('https://auth.example.test');
    expect(refusal?.message).toContain('https://p.example.test');
    // Nothing was registered: the environment's address stands.
    expect(origins.resolve()).toEqual({ origin: 'https://auth.example.test', source: 'OS_AUTH_URL' });
  });

  it('a variable that names no usable address has nothing to disagree with: unset, empty or not absolute', () => {
    for (const env of [{}, { OS_AUTH_URL: '' }, { OS_AUTH_URL: 'auth.example.test' }]) {
      const origins = createPublicOriginService({ env: () => env });
      expect(refusalOf(() => origins.register('a host option', 'https://opt.example.test'))).toBeUndefined();
      expect(origins.resolve()).toMatchObject({ origin: 'https://opt.example.test', source: 'registered' });
    }
  });

  it('with nothing registered, answers the environment, read at the moment it is asked', () => {
    const env: Record<string, string | undefined> = {};
    const origins = createPublicOriginService({ env: () => env });
    expect(origins.resolve()).toMatchObject({ origin: undefined, source: 'none' });
    env.OS_BASE_URL = 'https://base.example.test';
    expect(origins.resolve()).toEqual({ origin: 'https://base.example.test', source: 'OS_BASE_URL' });
  });

  it('the same origin again, in another spelling or from another registrant, changes nothing', () => {
    const origins = createPublicOriginService({ env: () => ({}) });
    origins.register('first', 'https://app.example.test');
    expect(refusalOf(() => origins.register('first', 'https://app.example.test/'))).toBeUndefined();
    expect(refusalOf(() => origins.register('second', 'https://APP.example.test:443'))).toBeUndefined();
    expect(origins.resolve()).toEqual({ origin: 'https://app.example.test', source: 'registered', registrant: 'first' });
  });

  it('refuses a second registration naming another origin, and names both parties', () => {
    const origins = createPublicOriginService({ env: () => ({}) });
    origins.register('plugin A option', 'https://a.example.test');
    const refusal = refusalOf(() => origins.register('plugin B option', 'https://b.example.test'));
    expect(refusal).toMatchObject({
      reason: 'conflict',
      registrant: 'plugin B option',
      origin: 'https://b.example.test',
      standing: { origin: 'https://a.example.test', source: 'registered', registrant: 'plugin A option' },
    });
    // The first registration stands.
    expect(origins.resolve()).toMatchObject({ origin: 'https://a.example.test', registrant: 'plugin A option' });
  });

  it('refuses a value that is not an absolute http(s) URL, and registers nothing', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_BASE_URL: 'https://base.example.test' }) });
    const refusal = refusalOf(() => origins.register('a host option', 'app.example.test'));
    expect(refusal).toMatchObject({ reason: 'invalid', registrant: 'a host option', origin: undefined });
    expect(refusal?.message).not.toContain('app.example.test');
    expect(origins.resolve()).toEqual({ origin: 'https://base.example.test', source: 'OS_BASE_URL' });
  });

  it('refuses a registration that arrives after an answer was handed out and would change it', () => {
    // An answer read from a variable is guarded by the variable itself: the
    // disagreement is reported as the setting to fix, `environment`.
    const fromEnv = createPublicOriginService({ env: () => ({ OS_BASE_URL: 'https://base.example.test' }) });
    expect(fromEnv.resolve().origin).toBe('https://base.example.test');
    expect(refusalOf(() => fromEnv.register('a late plugin', 'https://other.example.test'))).toMatchObject({
      reason: 'environment',
      standing: { origin: 'https://base.example.test', source: 'OS_BASE_URL' },
    });
    // The answer already handed out stands.
    expect(fromEnv.resolve()).toEqual({ origin: 'https://base.example.test', source: 'OS_BASE_URL' });

    // "No origin" is an answer too: a reader that was told so built a relative link.
    const fromNothing = createPublicOriginService({ env: () => ({}) });
    expect(fromNothing.resolve().origin).toBeUndefined();
    expect(refusalOf(() => fromNothing.register('a late plugin', 'https://other.example.test'))).toMatchObject({
      reason: 'late',
      standing: { origin: undefined, source: 'none' },
    });
  });

  it('accepts a registration after a read when it names the origin already handed out', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_BASE_URL: 'https://base.example.test' }) });
    expect(origins.resolve().source).toBe('OS_BASE_URL');
    expect(refusalOf(() => origins.register('a late plugin', 'https://base.example.test/'))).toBeUndefined();
    expect(origins.resolve()).toEqual({ origin: 'https://base.example.test', source: 'registered', registrant: 'a late plugin' });
  });
});

describe('publicOriginService — one resolver per kernel', () => {
  /** The service registry's two doors as a kernel serves them: an empty slot throws, a second registration throws. */
  function registry() {
    const services = new Map<string, unknown>();
    return {
      services,
      getService<T>(name: string): T {
        if (!services.has(name)) throw new Error(`[Kernel] Service '${name}' not found`);
        return services.get(name) as T;
      },
      registerService(name: string, service: unknown): void {
        if (services.has(name)) throw new Error(`[Kernel] Service '${name}' already registered`);
        services.set(name, service);
      },
    };
  }

  it('registers the resolver on the slot the first time anyone asks, and answers that instance after', () => {
    const host = registry();
    const first = publicOriginService(host);
    expect(host.services.get(PUBLIC_ORIGIN_SERVICE)).toBe(first);
    expect(publicOriginService(host)).toBe(first);
  });

  it('a slot held by something else is the kernel\'s to refuse, not worked around', () => {
    const host = registry();
    host.services.set(PUBLIC_ORIGIN_SERVICE, { not: 'a resolver' });
    expect(() => publicOriginService(host)).toThrow(/already registered/);
  });

  it('on a real kernel: an origin one plugin registers in init() is what another reads from start() on', async () => {
    const read: Array<ReturnType<PublicOriginService['resolve']>> = [];
    // The reader is added FIRST, so its init() runs before the registrant's:
    // nothing it could read there is final, and it reads in start().
    const reader: Plugin = {
      name: 'test.public-origin.reader',
      async init() { /* reads nothing here */ },
      async start(ctx: PluginContext) { read.push(publicOriginService(ctx).resolve()); },
    };
    const registrant: Plugin = {
      name: 'test.public-origin.registrant',
      async init(ctx: PluginContext) { publicOriginService(ctx).register('the registrant plugin', 'https://app.example.test/'); },
    };
    const kernel = new LiteKernel();
    kernel.use(reader);
    kernel.use(registrant);
    await kernel.bootstrap();
    try {
      expect(read).toEqual([{ origin: 'https://app.example.test', source: 'registered', registrant: 'the registrant plugin' }]);
    } finally {
      await kernel.shutdown();
    }
  });

  it('on a real kernel: two plugins registering different origins fail the boot, naming both', async () => {
    const plugin = (name: string, origin: string): Plugin => ({
      name,
      async init(ctx: PluginContext) { publicOriginService(ctx).register(`${name} option`, origin); },
    });
    const kernel = new LiteKernel();
    kernel.use(plugin('test.origin.a', 'https://a.example.test'));
    kernel.use(plugin('test.origin.b', 'https://b.example.test'));
    let failure: unknown;
    try {
      await kernel.bootstrap();
    } catch (err) {
      failure = err;
    } finally {
      await kernel.shutdown().catch(() => undefined);
    }
    expect(failure).toBeInstanceOf(PublicOriginRegistrationError);
    expect(failure).toMatchObject({
      reason: 'conflict',
      registrant: 'test.origin.b option',
      standing: { registrant: 'test.origin.a option', origin: 'https://a.example.test' },
    });
  });
});
