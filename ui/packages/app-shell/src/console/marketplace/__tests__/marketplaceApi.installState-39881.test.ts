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

vi.mock('../../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // A hosted environment's console: the cloud is another origin, so the read is the same-origin probe.
  getCloudBase: () => 'https://cloud.objectos.ai',
}));

import { getCloudInstallationInfo } from '../marketplaceApi';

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

beforeEach(() => { requested = []; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('getCloudInstallationInfo — the copy answer (objectstack#39881)', () => {
  it('with the listing\'s manifest id: sends it as manifest_id and answers { copy }', async () => {
    stubProbe(COPY_ANSWER);
    const info = await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter');
    expect(info).toEqual({ copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } });
    expect(requested).toHaveLength(1);
    expect(requested[0]!.pathname).toBe('/api/v1/cloud-connection/installation');
    expect(requested[0]!.searchParams.get('package_id')).toBe('pkg_rec_1');
    expect(requested[0]!.searchParams.get('manifest_id')).toBe('com.example.starter');
  });

  it('without a manifest id: the same copy answer reads null, never a managed install', async () => {
    stubProbe(COPY_ANSWER);
    expect(await getCloudInstallationInfo('com.example.starter', 'env_1')).toBeNull();
    expect(requested[0]!.searchParams.has('manifest_id')).toBe(false);
  });

  it('a manifest id equal to the route id is not sent twice', async () => {
    stubProbe(COPY_ANSWER);
    const info = await getCloudInstallationInfo('com.example.starter', 'env_1', 'com.example.starter');
    expect(info).toEqual({ copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } });
    expect(requested[0]!.searchParams.has('manifest_id')).toBe(false);
  });

  it('a copy answer that names no base reads null', async () => {
    stubProbe({ installed: true, installMode: 'unmanaged', copy: {} });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toBeNull();
  });
});

describe('CONTROLS — the managed answer and nothing installed read as before', () => {
  it('a managed answer reads the same with and without a manifest id', async () => {
    stubProbe(MANAGED_ANSWER);
    const expected = { installationId: 'inst_1', version: '1.3.0', withSampleData: true };
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toEqual(expected);
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toEqual(expected);
  });

  it('installed: false reads null', async () => {
    stubProbe({ installed: false });
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1', 'com.example.starter')).toBeNull();
    expect(await getCloudInstallationInfo('pkg_rec_1', 'env_1')).toBeNull();
  });
});
