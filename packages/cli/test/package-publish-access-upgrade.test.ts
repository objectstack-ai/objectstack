// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os package publish --install --confirm-access-upgrade <token>` against a
 * stubbed control plane that judges as cloud's publish door does (cloud#6072):
 * the access gate first, then the schema verdict, each refused 409 until its
 * token rides along, and nothing stored by a refused POST.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PackagePublish from '../src/commands/package/publish.js';
import { readDryRunAnswer } from '../src/utils/publish-dry-run.js';
import { readAccessUpgradeRefusal } from '../src/utils/publish-access-upgrade.js';

const ACCESS = {
  findings: [
    { kind: 're-enablement', describe: "permission 'crm_rep' is switched off in this system and the upgrade no longer ships it" },
    { kind: 'access-adjustment', describe: "The access adjustment of position 'crm_lead' would no longer take effect." },
  ],
  findingSet: 'security.access_upgrade:0123456789abcdef0123456789abcdef',
};
const SCHEMA = {
  findings: [{ kind: 'type_change', describe: 'crm_lead.score changes from text to number' }],
  findingSet: 'schema-upgrade:fedcba9876543210',
};

interface Plane { offers?: boolean; access?: boolean; schema?: boolean; unread?: boolean }

describe('os package publish --install — the access upgrade stop', () => {
  let dir = '';
  let path = '';
  let output: string[] = [];
  const previous: Record<string, string | undefined> = {};
  const ENV = ['OS_CLOUD_URL', 'OS_CLOUD_API_KEY', 'OS_ENVIRONMENT_ID'];
  const text = () => output.join('\n');

  beforeEach(async () => {
    for (const key of ENV) previous[key] = process.env[key];
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    delete process.env.OS_ENVIRONMENT_ID;
    dir = await mkdtemp(join(tmpdir(), 'package-publish-access-'));
    path = join(dir, 'objectstack.json');
    await writeFile(path, JSON.stringify({ manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [] }));
    output = [];
    for (const channel of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, channel).mockImplementation((...args: unknown[]) => { output.push(args.map(String).join(' ')); });
    }
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of ENV) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** Returns the bodies of the version POSTs that would store a version. */
  function stub(plane: Plane): { writes: any[]; all: any[] } {
    const writes: any[] = [];
    const all: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      all.push(body);
      const json = (status: number, payload: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => payload }) as any;
      const refuse = (code: string, stop: object) => json(409, { success: false, error: { code, message: code, httpStatus: 409, details: { manifest_id: 'com.acme.crm', ...stop } } });
      if (!url.endsWith('/versions')) return json(200, { success: true, data: { id: 'pkg_1', created: false } });
      if (body.version === undefined) {
        return plane.offers
          ? json(400, { success: false, error: { code: 'VALIDATION_ERROR', details: { field: 'install_env_id' } } })
          : json(400, { success: false, error: 'version is required (semver string)' });
      }
      if (body.dry_run === true) {
        return json(200, { success: true, data: {
          dry_run: true, manifest_id: 'com.acme.crm', previous_version: '1.1.0', version: body.version, plan: { fields: { added: [], removed: [] } },
          verdict: plane.schema ? { requires_confirmation: true, ...SCHEMA } : { requires_confirmation: false, findings: [] },
          access_verdict: plane.access ? { requires_confirmation: true, ...ACCESS } : { requires_confirmation: false, findingSet: null },
          ...(plane.unread ? { access_adjustments_unavailable: { reason: 'environment_unavailable' } } : {}),
          environment: {},
          permissions: { requires_reconsent: false },
        } });
      }
      writes.push(body);
      if (plane.access && body.confirm_access_upgrade !== ACCESS.findingSet) return refuse('ACCESS_UPGRADE_CONFIRMATION_REQUIRED', ACCESS);
      if (plane.schema && body.confirm_schema_upgrade !== SCHEMA.findingSet) return refuse('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', SCHEMA);
      return json(200, { success: true, data: { id: 'ver_1', version: body.version, installation: { environment_id: body.install_env_id } } });
    }));
    return { writes, all };
  }

  async function run(...args: string[]): Promise<number | undefined> {
    try {
      await PackagePublish.run([path, '--env', 'env_acme', ...args]);
      return undefined;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  it('refused: prints every finding and the exact retry, exit 1', async () => {
    const { writes } = stub({ access: true });
    expect(await run('--install')).toBe(1);
    expect(writes).toHaveLength(1);
    for (const finding of ACCESS.findings) expect(text()).toContain(finding.describe);
    expect(text()).toContain(`--install --env env_acme --confirm-access-upgrade ${ACCESS.findingSet}`);
  });

  it('confirmed: the token is sent as `confirm_access_upgrade`, and it installs', async () => {
    const { writes } = stub({ access: true });
    expect(await run('--install', '--confirm-access-upgrade', ACCESS.findingSet), text()).toBeUndefined();
    expect(writes).toHaveLength(1);
    expect(writes[0].confirm_access_upgrade).toBe(ACCESS.findingSet);
    expect(text()).toContain('Installed into environment');
  });

  it('both kinds: following each printed retry ends in one POST that carries both tokens', async () => {
    const { writes } = stub({ access: true, schema: true });
    expect(await run('--install')).toBe(1);
    expect(text()).not.toContain('--confirm-upgrade');
    expect(await run('--install', '--confirm-access-upgrade', ACCESS.findingSet)).toBe(1);
    expect(text()).toContain(`--confirm-access-upgrade ${ACCESS.findingSet} --confirm-upgrade ${SCHEMA.findingSet}`);
    expect(await run('--install', '--confirm-access-upgrade', ACCESS.findingSet, '--confirm-upgrade', SCHEMA.findingSet), text()).toBeUndefined();
    expect(writes.at(-1)).toMatchObject({ confirm_access_upgrade: ACCESS.findingSet, confirm_schema_upgrade: SCHEMA.findingSet });
  });

  it('CONTROL: an upgrade with no finding sends neither key', async () => {
    const { writes } = stub({ offers: true });
    expect(await run('--install'), text()).toBeUndefined();
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toHaveProperty('confirm_access_upgrade');
    expect(writes[0]).not.toHaveProperty('confirm_schema_upgrade');
  });

  it('a stale token is refused again, and the retry names only the current one', async () => {
    stub({ access: true });
    expect(await run('--install', '--confirm-access-upgrade', 'security.access_upgrade:stale')).toBe(1);
    expect(text()).toContain(`--confirm-access-upgrade ${ACCESS.findingSet}`);
    expect(text()).not.toContain('security.access_upgrade:stale');
  });

  it('the stop is read off the dry run where one is offered: no version POST until it is confirmed', async () => {
    const { writes } = stub({ offers: true, access: true, schema: true });
    expect(await run('--install')).toBe(1);
    expect(writes).toHaveLength(0);
    expect(text()).toContain(`--confirm-access-upgrade ${ACCESS.findingSet} --confirm-upgrade ${SCHEMA.findingSet}`);
    expect(await run('--install', '--confirm-access-upgrade', ACCESS.findingSet, '--confirm-upgrade', SCHEMA.findingSet), text()).toBeUndefined();
    expect(writes).toHaveLength(1);
  });

  it('--dry-run reports the access findings and does not read as clean', async () => {
    const { writes } = stub({ offers: true, access: true });
    expect(await run('--install', '--dry-run'), text()).toBeUndefined();
    expect(writes).toHaveLength(0);
    for (const finding of ACCESS.findings) expect(text()).toContain(finding.describe);
    expect(text()).toContain(`--confirm-access-upgrade ${ACCESS.findingSet}`);
    expect(text()).not.toContain('without asking');
  });

  it('--dry-run with access choices that could not be read does not claim the install goes ahead', async () => {
    stub({ offers: true, unread: true });
    expect(await run('--install', '--dry-run'), text()).toBeUndefined();
    expect(text()).toContain('Not every access choice made in the environment could be read');
    expect(text()).not.toContain('without asking');
  });

  it('without --install it is refused before any request', async () => {
    const { all } = stub({});
    expect(await run('--confirm-access-upgrade', ACCESS.findingSet)).toBe(1);
    expect(all).toHaveLength(0);
  });
});

describe('reading the access stop', () => {
  it('is only this code with a token', () => {
    const refusal = (code: string, details: object) => ({ error: { code, details } });
    expect(readAccessUpgradeRefusal(refusal('ACCESS_UPGRADE_CONFIRMATION_REQUIRED', ACCESS))).toEqual(ACCESS);
    expect(readAccessUpgradeRefusal(refusal('SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', ACCESS))).toBeUndefined();
    expect(readAccessUpgradeRefusal(refusal('ACCESS_UPGRADE_CONFIRMATION_REQUIRED', { findings: [] }))).toBeUndefined();
  });

  it('a control plane from before the gate answers no `access_verdict`: no stop is read', () => {
    expect(readDryRunAnswer({ data: { dry_run: true, plan: null, verdict: {} } })).toMatchObject({ accessStop: undefined, unavailable: [] });
  });
});
