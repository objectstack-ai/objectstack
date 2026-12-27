// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32062, ADR-0153 D1–D4] A mapping that names a source is judged where it is
 * saved, on a real booted stack: every door that makes one active refuses what
 * `defineStack` refuses, in its words, and says what it cannot judge yet.
 *
 * The rules themselves are pinned against the build, one by one, in
 * `packages/lint/src/validate-sourced-mapping.test.ts`. This file proves the
 * doors reach them, the rollback included: it activates a stored version
 * without parsing it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const HOST = 'com.dogfood.syncdoor';
const PKG = 'com.dogfood.syncdoor.pulls';

const object = (name: string, more: Record<string, unknown> = {}) => ({
  name: `sdoor_${name}`, label: name, sharingModel: 'public_read_write',
  fields: { external_id: { type: 'text', label: 'External' }, note: { type: 'text', label: 'Note' } },
  ...more,
});
const mapping = (name: string, more: Record<string, unknown> = {}) => ({
  name, label: name, targetObject: 'sdoor_copy', mode: 'upsert', upsertKey: ['external_id'],
  fieldMapping: [{ source: 'id', target: 'external_id' }],
  connectorSource: { connector: 'sdoor_api', action: 'request', recordsPath: 'body.rows' },
  ...more,
});

interface Answer { status: number; body: any }
let stack: VerifyStack;
let token = '';
const call = async (method: string, path: string, body?: unknown, as = token): Promise<Answer> => {
  const res = await stack.apiAs(as, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const data = (answer: Answer) => answer.body?.data ?? answer.body;
const save = (item: { name: string }, query = '') => call('PUT', `/meta/mapping/${item.name}?package=${PKG}${query}`, item);
const NOT_SYNCED = /is not managedBy: 'synced'/;
/** One env read by the metadata protocol per write: how a version older than the rule is stored here. */
const asBeforeTheRule = async (write: () => Promise<Answer>): Promise<Answer> => {
  process.env.OS_ALLOW_UNLINTED_METADATA_WRITES = '1';
  try { return await write(); } finally { delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES; }
};

async function boot(options: Record<string, unknown> = {}): Promise<void> {
  stack = await bootStack({
    manifest: { id: HOST, namespace: 'sdoor', version: '0.0.0', type: 'app', name: 'Sync mapping door' },
    objects: [object('copy', { managedBy: 'synced' }), object('plain')],
    mappings: [mapping('sdoor_packaged')],
  } as never, { automation: true, ...options } as never);
  token = await stack.signIn();
  const created = await call('POST', '/packages', {
    id: PKG, name: 'pulls', namespace: 'sdoor', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
}

beforeAll(() => boot(), 180_000);
afterAll(async () => { await stack?.stop(); });

describe('every door that makes a mapping active', () => {
  it('save: refused 422 in the build\'s words, and nothing is stored', async () => {
    const refused = await save(mapping('m_save', { targetObject: 'sdoor_plain' }));
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(JSON.stringify(refused.body)).toMatch(NOT_SYNCED);
    expect((await call('GET', `/meta/mapping/m_save?package=${PKG}`)).status).toBe(404);
    expect((await save(mapping('m_save'))).status).toBe(200);
  });

  it('publish: the draft is kept, its publish is refused', async () => {
    expect((await save(mapping('m_draft', { upsertKey: ['note'] }), '&mode=draft')).status).toBe(200);
    const refused = await call('POST', `/meta/mapping/m_draft/publish?package=${PKG}`, {});
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(JSON.stringify(refused.body)).toContain("upsertKey 'note', but no fieldMapping entry writes it");
    expect((await call('DELETE', `/meta/mapping/m_draft?package=${PKG}&state=draft`)).status).toBeLessThan(300);
  });

  it('package publish: a target drafted beside the mapping resolves, and a wrong one refuses the batch by name', async () => {
    const drafted = async (n: string, more: Record<string, unknown>) => {
      expect((await call('PUT', `/meta/object/sdoor_${n}?package=${PKG}&mode=draft`, object(n, more))).status).toBe(200);
      expect((await save(mapping(`m_${n}`, { targetObject: `sdoor_${n}` }), '&mode=draft')).status).toBe(200);
      return call('POST', `/packages/${PKG}/publish-drafts`, {});
    };
    const good = await drafted('later', { managedBy: 'synced' });
    expect(data(good).failed ?? [], JSON.stringify(good.body)).toEqual([]);
    const bad = await drafted('wrong', {});
    expect(JSON.stringify(bad.body)).toMatch(NOT_SYNCED);
    expect((await call('GET', `/meta/mapping/m_wrong?package=${PKG}`)).status).toBe(404);
  });

  it.each([
    ['a target that is not synced', { targetObject: 'sdoor_plain' }, NOT_SYNCED],
    ['no upsertKey', { upsertKey: [] }, /needs `upsertKey`/],
  ])('rollback: a stored version with %s is not made active again', async (_what, defect, says) => {
    const name = `m_back_${'targetObject' in defect ? 'target' : 'key'}`;
    // The parse refuses the second one at a save, so its version is stored as valid and then aged in place.
    const parses = 'targetObject' in defect;
    const first = await asBeforeTheRule(() => save(mapping(name, parses ? defect : { label: 'first' })));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    if (!parses) {
      const engine = await stack.kernel.getServiceAsync('objectql') as any;
      const [version] = await engine.find('sys_metadata_history', { where: { name }, context: { isSystem: true } });
      const body = typeof version.metadata === 'string' ? JSON.parse(version.metadata) : version.metadata;
      const aged = JSON.stringify({ ...body, ...defect });
      await engine.getDriver('sys_metadata_history').update('sys_metadata_history', version.id, { metadata: aged });
    }
    expect((await save(mapping(name, { label: 'second' }))).status).toBe(200);
    const history = data(await call('GET', `/meta/mapping/${name}/history?package=${PKG}`));
    const oldest = Math.min(...history.events.map((e: { version: number }) => e.version));
    const refused = await call('POST', `/meta/mapping/${name}/rollback?package=${PKG}`, { toVersion: oldest });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(JSON.stringify(refused.body)).toMatch(says);
    expect(data(await call('GET', `/meta/mapping/${name}?package=${PKG}`)).item.label).toBe('second');
  });
});

describe('what a door cannot judge is said on the 200', () => {
  const notices = (answer: Answer): Array<{ rule: string; message: string }> => data(answer).advisories ?? [];

  it('a target nobody has published yet', async () => {
    const saved = await save(mapping('m_early', { targetObject: 'sdoor_tomorrow' }));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(notices(saved)).toEqual([expect.objectContaining({ rule: 'sourced-mapping-run-refused', message: expect.stringContaining("'sdoor_tomorrow'") })]);
  });

  it('a customization of a packaged mapping: the packaged job keeps the packaged mapping', async () => {
    const pair = `${HOST}.custom`;
    const made = await call('POST', '/packages', { id: pair, name: 'pair', namespace: 'sdoor_custom', version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const saved = await call('PUT', `/meta/mapping/sdoor_packaged?package=${pair}`, {
      ...mapping('sdoor_packaged', { label: 'ours' }), overrides: { package: HOST, basedOn: '0.0.0' },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(notices(saved).map((n) => n.rule)).toEqual(['sourced-mapping-override-not-pulled']);
  });
});

describe('who may change a stored mapping under a wall', () => {
  const posture = process.env.OS_TENANCY_POSTURE;
  afterAll(() => {
    if (posture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = posture;
  });

  it('only the platform operator: an organization\'s metadata author who saves over the operator\'s mapping gets 403, and it is unchanged', async () => {
    await stack.stop();
    process.env.OS_TENANCY_POSTURE = 'isolated';
    await boot({ multiTenant: 'posture-only' });
    const name = 'm_operator';
    const path = `/meta/mapping/${name}?package=${PKG}`;
    expect((await save(mapping(name, { label: 'operator' }))).status).toBe(200);
    const before = data(await call('GET', path)).item;

    const author = await stack.signUp('author@syncdoor.test');
    const org = await call('POST', '/auth/organization/create', { name: 'Plant', slug: 'plant' }, author);
    expect(org.status, JSON.stringify(org.body)).toBe(200);
    expect((await call('POST', '/auth/organization/set-active', { organizationSlug: 'plant' }, author)).status).toBe(200);
    const set = await call('PUT', `/meta/permission/sdoor_author?package=${PKG}`, { name: 'sdoor_author', label: 'Author', objects: {}, systemPermissions: ['manage_metadata'] });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const engine = await stack.kernel.getServiceAsync('objectql') as any;
    const system = { context: { isSystem: true, positions: [], permissions: [] } };
    const [user] = await engine.find('sys_user', { where: { email: 'author@syncdoor.test' }, ...system });
    await engine.insert('sys_user_permission_set', { user_id: user.id, permission_set: 'sdoor_author', organization_id: org.body.id }, system);

    // A mapping the rules accept, so the only reason left to refuse it is who saves it.
    const theirs = mapping(name, { label: 'plant' });
    for (const [method, at, body] of [
      ['PUT', path, theirs],
      ['PUT', `${path}&mode=draft`, theirs],
      ['PUT', `/meta/mapping/${name}`, theirs],
      ['DELETE', path, undefined],
    ] as const) {
      const refused = await call(method, at, body, author);
      expect(refused.status, `${method} ${at}: ${JSON.stringify(refused.body)}`).toBe(403);
      expect(JSON.stringify(refused.body)).toContain('requires the platform operator');
    }
    expect(data(await call('GET', path)).item).toEqual(before);
    expect((await save(mapping(name, { label: 'operator again' }))).status).toBe(200);
  }, 180_000);
});
