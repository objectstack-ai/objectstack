// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Console's reader of the installed-state probe (objectstack#39881):
 * `getCloudInstallationInfo` over the hosted environment's same-origin
 * `GET /api/v1/cloud-connection/installation`, with only `fetch` stubbed.
 *
 * The probe answers an unmanaged copy as `installMode: 'unmanaged'` with a
 * `copy`. The reader hands it back as `{ copy }` only to a caller that sent
 * the listing's manifest id; every other caller (the install dialog's
 * per-environment annotation, the post-install refresh) reads `null`, as
 * before, never a managed install. A managed answer reads as it always did.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A hosted environment's console by default: the cloud is another origin, so the read is the same-origin probe.
// Empty is the control plane's own console.
const HOSTED = 'https://cloud.objectos.ai';
const cloudBase = vi.hoisted(() => ({ url: '' }));
vi.mock('../../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getCloudBase: () => cloudBase.url,
}));

/**
 * The reader, imported FRESH under this file's mock (the precedent is
 * `cloudConsoleUrl-7253.test.ts`): the `unit` project runs with
 * `isolate: false`, so a sibling file in the same worker that imported
 * `marketplaceApi` leaves a cached copy bound to ITS `getCloudBase` (the real
 * one, or its own mock), and a top-of-file import here reads through to it.
 * `resetModules` + a dynamic import inside the test re-evaluates it here.
 */
async function reader(): Promise<typeof import('../marketplaceApi').getCloudInstallationInfo> {
  vi.resetModules();
  return (await import('../marketplaceApi')).getCloudInstallationInfo;
}

let requested: URL[] = [];

function stubProbe(data: unknown) {
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      requested.push(new URL(String(input), 'http://env.test'));
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
}

const COPY_ANSWER = { installed: true, installMode: 'unmanaged', copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } };
const MANAGED_ANSWER = { installed: true, installationId: 'inst_1', version: '1.3.0', withSampleData: true };

beforeEach(() => { requested = []; cloudBase.url = HOSTED; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('getCloudInstallationInfo — the copy answer (objectstack#39881)', () => {
  it('with the listing\'s manifest id: sends it as manifest_id and answers { copy }', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe(COPY_ANSWER);
    const info = await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter');
    expect(info).toEqual({ copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } });
    expect(requested).toHaveLength(1);
    expect(requested[0]!.pathname).toBe('/api/v1/cloud-connection/installation');
    expect(requested[0]!.searchParams.get('package_id')).toBe('pkg_rec_1');
    expect(requested[0]!.searchParams.get('manifest_id')).toBe('com.example.starter');
  });

  it('without a manifest id: the same copy answer reads null, never a managed install', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe(COPY_ANSWER);
    expect(await getCloudInstallationInfo('com.example.starter', 'env_1')).toBeNull();
    expect(requested[0]!.searchParams.has('manifest_id')).toBe(false);
  });

  it('a manifest id equal to the route id is not sent twice', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe(COPY_ANSWER);
    const info = await getCloudInstallationInfo('com.example.starter', 'env_1', 'com.example.starter');
    expect(info).toEqual({ copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } });
    expect(requested[0]!.searchParams.has('manifest_id')).toBe(false);
  });

  it('a copy answer that names no base reads null', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe({ installed: true, installMode: 'unmanaged', copy: {} });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toBeNull();
  });
});

describe('CONTROLS — the managed answer and nothing installed read as before', () => {
  it('a managed answer reads the same with and without a manifest id', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe(MANAGED_ANSWER);
    const expected = { installationId: 'inst_1', version: '1.3.0', withSampleData: true };
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toEqual(expected);
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toEqual(expected);
  });

  it('installed: false reads null', async () => {
    const getCloudInstallationInfo = await reader();
    stubProbe({ installed: false });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toBeNull();
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toBeNull();
  });
});

/** objectstack#43811 — `openAddresses` reaches the page as the control plane answered it, on both reads and on the install. */
describe('openAddresses crosses the reader (objectstack#43811)', () => {
  const INTAKE = { kind: 'endpoint', method: 'POST', path: '/api/v1/apps/starter/intake', name: 'starter_intake', packageId: 'com.example.starter' };

  it.each([
    ['a list', { openAddresses: [INTAKE] }],
    ['null, which is not the same as no key', { openAddresses: null }],
    ['no key', {}],
  ])('the hosted environment\'s read: %s', async (_name, carried) => {
    const getCloudInstallationInfo = await reader();
    stubProbe({ ...MANAGED_ANSWER, ...carried });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toStrictEqual({
      installationId: 'inst_1', version: '1.3.0', withSampleData: true, ...carried,
    });
  });

  it.each([
    ['a list', { openAddresses: [INTAKE] }],
    ['null', { openAddresses: null }],
    ['no key', {}],
  ])('the control plane\'s own read: %s', async (_name, carried) => {
    cloudBase.url = '';
    const getCloudInstallationInfo = await reader();
    stubProbe({ ...MANAGED_ANSWER, ...carried });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toStrictEqual({
      installationId: 'inst_1', version: '1.3.0', withSampleData: true, ...carried,
    });
    expect(requested[0]!.pathname).toBe('/api/v1/cloud/environments/env_1/installations/pkg_rec_1');
  });

  it.each([
    ['the hosted environment\'s door', HOSTED, '/api/v1/cloud-connection/install'],
    ['the control plane\'s own door', '', '/api/v1/actions/sys_package/install_package'],
  ])('CONTROL: the install answer is not narrowed on %s', async (_name, url, path) => {
    cloudBase.url = url;
    vi.resetModules();
    const { installPackage } = await import('../marketplaceApi');
    for (const openAddresses of [[{ ...INTAKE, new: true }], null]) {
      stubProbe({ installation: { id: 'inst_1' }, openAddresses });
      expect((await installPackage({ packageId: 'pkg_rec_1', environmentId: 'env_1' })).openAddresses).toStrictEqual(openAddresses);
      expect(requested[0]!.pathname).toBe(path);
    }
  });
});
