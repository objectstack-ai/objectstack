// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { createPublicOriginService, PublicOriginRegistrationError } from '@objectstack/core';
import { consolePageLink, PUBLIC_BASE_URL_REGISTRANT, registerPublicBaseUrlOption } from './public-base-url.js';

/**
 * [#30509, #35844] The plugin's `publicBaseUrl` option is one REGISTRANT of the
 * deployment's public origin, not a source of its own: it registers with the
 * resolver every link that leaves the Console reads, so the approval e-mail
 * and the Slack DM are built under the same origin.
 *
 * The chain behind an unregistered resolver — `OS_AUTH_URL`, legacy
 * `BETTER_AUTH_URL`, then `OS_BASE_URL`, never a guessed `localhost`, a
 * set-but-unusable variable refused with a reason — was pinned here while this
 * plugin owned it; those pins moved with the chain to
 * `packages/core/src/public-origin.test.ts` (`resolveEnvPublicOrigin`).
 */
describe('registerPublicBaseUrlOption', () => {
  const noEnv = () => createPublicOriginService({ env: () => ({}) });

  it('a usable option becomes the origin every reader is answered, under this plugin\'s name, normalised', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_AUTH_URL: 'https://opt.example.test', OS_BASE_URL: 'https://base.example.test' }) });
    expect(registerPublicBaseUrlOption(origins, ' https://Opt.Example.test/ ')).toBeUndefined();
    expect(origins.resolve()).toEqual({ origin: 'https://opt.example.test', source: 'registered', registrant: PUBLIC_BASE_URL_REGISTRANT });
  });

  it('a usable option that disagrees with the environment\'s address is refused, naming the variable: it does not outrank it', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_AUTH_URL: 'https://auth.example.test' }) });
    expect(() => registerPublicBaseUrlOption(origins, 'https://opt.example.test')).toThrow(PublicOriginRegistrationError);
    expect(origins.resolve()).toEqual({ origin: 'https://auth.example.test', source: 'OS_AUTH_URL' });
  });

  it('no option, or a blank one, registers nothing: the deployment\'s configured address stands', () => {
    for (const option of [undefined, '', '   ']) {
      const origins = createPublicOriginService({ env: () => ({ OS_BASE_URL: 'http://intranet.example.test:8080//' }) });
      expect(registerPublicBaseUrlOption(origins, option)).toBeUndefined();
      expect(origins.resolve()).toEqual({ origin: 'http://intranet.example.test:8080', source: 'OS_BASE_URL' });
    }
  });

  it('an option that is not an absolute http(s) URL registers nothing and says why, without repeating the value', () => {
    for (const bad of ['app.example.test', '/relative', 'ftp://files.example.test', 'javascript:alert(1)']) {
      const origins = noEnv();
      const problem = registerPublicBaseUrlOption(origins, bad);
      expect(problem).toMatch(/publicBaseUrl option is not an absolute http\(s\) URL/);
      expect(problem).not.toContain(bad);
      // Nothing was registered: the resolver answers what the deployment configured — here, nothing.
      expect(origins.resolve()).toMatchObject({ origin: undefined, source: 'none' });
    }
  });

  it('an unusable option does not stand in the way of the deployment\'s configured address', () => {
    const origins = createPublicOriginService({ env: () => ({ OS_BASE_URL: 'https://base.example.test' }) });
    expect(registerPublicBaseUrlOption(origins, 'app.example.test')).toBeDefined();
    expect(origins.resolve()).toEqual({ origin: 'https://base.example.test', source: 'OS_BASE_URL' });
  });

  it('another registrant naming a different origin is refused out loud, naming both settings', () => {
    const origins = noEnv();
    origins.register('host setting', 'https://host.example.test');
    let thrown: unknown;
    try { registerPublicBaseUrlOption(origins, 'https://opt.example.test'); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(PublicOriginRegistrationError);
    expect((thrown as PublicOriginRegistrationError).reason).toBe('conflict');
    expect(String((thrown as Error).message)).toContain('host setting');
    expect(String((thrown as Error).message)).toContain(PUBLIC_BASE_URL_REGISTRANT);
    // The standing registration is untouched.
    expect(origins.resolve()).toMatchObject({ origin: 'https://host.example.test', registrant: 'host setting' });
  });

  it('the same origin registered twice, in another spelling, is not a conflict', () => {
    const origins = noEnv();
    origins.register('host setting', 'https://app.example.test');
    expect(registerPublicBaseUrlOption(origins, 'HTTPS://APP.example.test:443/')).toBeUndefined();
    expect(origins.resolve()).toMatchObject({ origin: 'https://app.example.test', registrant: 'host setting' });
  });
});

/**
 * [#34862] A Console page's link: the approval links' base, the Console's mount
 * read from the auth service's composer, then the page.
 */
describe('consolePageLink', () => {
  const at = (base: string, uiBasePath: string) => (path: string) => `${base}${uiBasePath.replace(/\/$/, '')}${path}`;

  it('takes the mount from the composer and keeps its own origin', () => {
    expect(consolePageLink('https://app.example.test', at('https://app.example.test', '/_console'), '/system/approvals'))
      .toBe('https://app.example.test/_console/system/approvals');
    // The composer's origin is not taken: only its path is.
    expect(consolePageLink('https://mail.example.test', at('http://localhost:3000', '/_console'), '/system/approvals'))
      .toBe('https://mail.example.test/_console/system/approvals');
  });

  it('a Console served at the root has no mount', () => {
    expect(consolePageLink('https://app.example.test', at('https://app.example.test', '/'), '/system/approvals'))
      .toBe('https://app.example.test/system/approvals');
  });

  it('a base path the two share is not prefixed twice', () => {
    expect(consolePageLink('https://app.example.test/crm', at('https://app.example.test/crm', '/_console'), '/system/approvals'))
      .toBe('https://app.example.test/crm/_console/system/approvals');
  });

  it('with no base the link is relative, still under the mount', () => {
    expect(consolePageLink('', at('http://localhost:3000', '/_console'), '/system/approvals'))
      .toBe('/_console/system/approvals');
  });

  it('no composer, one that answers nothing, one that throws, or one that answers no URL: no mount', () => {
    const page = '/system/approvals';
    expect(consolePageLink('https://app.example.test', undefined, page)).toBe(`https://app.example.test${page}`);
    expect(consolePageLink('https://app.example.test', () => undefined, page)).toBe(`https://app.example.test${page}`);
    expect(consolePageLink('https://app.example.test', () => { throw new Error('no auth'); }, page)).toBe(`https://app.example.test${page}`);
    expect(consolePageLink('https://app.example.test', () => '/_console/', page)).toBe(`https://app.example.test${page}`);
  });
});
