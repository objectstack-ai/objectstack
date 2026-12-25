// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0067 D3 (amendment of 2026-12-24): reverting one commit compares every
// item with the version the commit wrote, and when one was changed since it
// writes nothing and asks. Over the real showcase composition, through the
// REST doors.
//
// ## What was broken
//
// `POST /packages/:id/commits/:commitId/revert` restored each item to the version before the commit whatever
// had happened to it since: a colleague's later save, also one landing between the revert's read and its
// write, was overwritten and the answer was `200 success: true`.
//
// ## What these cases pin
//
// An item edited, deleted or created again since the commit refuses the whole
// revert `409 COMMIT_REVERT_CONFIRMATION_REQUIRED`, naming each such item
// (what, who, when) and writing nothing. `laterEdits: 'keep'` reverts the
// rest and names what it kept; `laterEdits: 'replace'` reverts everything and
// names what it replaced; a `findingSet` from an earlier answer makes the door
// ask again when something changed after it. The comparison is by content: a
// revert of the newest commit and then of the one before stays one call each,
// as does a commit whose item was deleted since it created it, an item with a
// draft pending, an app the publish marked published, and a row the platform's
// own stored-form migration rewrote. A commit recorded without the version it
// wrote is worked out from its event range where that gives one answer, and
// asks (`unknown`) where it does not. The rollback takes later edits back and
// names them. Each write is pinned to the row that was compared.
//
// The revert of a move into a package deletes the item (its own card): no
// case here pins what that revert writes.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { hashSpec } from '@objectstack/metadata-core';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true, positions: [], permissions: [] };
const P = 'app.rvsince';
const Q = 'app.rvsroll';
const CODE = 'COMMIT_REVERT_CONFIRMATION_REQUIRED';
const PEER_EMAIL = 'peer.revert-since@verify.test';

/** The limit of each case: a ceiling for a loaded machine, not a claim about how fast the doors are. */
const CASE_LIMIT_MS = 120_000;

interface Answer { status: number; json: any }
interface Finding { type: string; name: string; change: string; by: string | null; at: string | null; describe: string }

const dash = (name: string, label: string) => ({ name, label, widgets: [] });

describe('dogfood: reverting one commit stops and asks when an item was changed since (ADR-0067 D3)', () => {
  let stack: VerifyStack;
  let admin: string;
  let peer: string;
  let peerId: string;
  let ql: any;
  let protocol: any;

  const call = async (method: string, path: string, body?: unknown, token = admin): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const ok = (res: Answer, what: string) => expect(res.status, `${what}: ${JSON.stringify(res.json)}`).toBeLessThan(300);
  const commitsOf = async (pkg = P): Promise<any[]> => (await call('GET', `/packages/${pkg}/commits`)).json?.data?.commits ?? [];
  const newest = async (pkg = P): Promise<string> => (await commitsOf(pkg))[0].id;
  const publish = async (items: Array<[string, unknown]>, type = 'dashboard', pkg = P): Promise<string> => {
    for (const [name, body] of items) ok(await call('PUT', `/meta/${type}/${name}?mode=draft&package=${pkg}`, body), `draft ${name}`);
    ok(await call('POST', `/packages/${pkg}/publish-drafts`, {}), 'publish');
    return newest(pkg);
  };
  /** `base` published in one commit, `edited` in the next: the id of the second. */
  const two = async (name: string): Promise<string> => {
    await publish([[name, dash(name, 'base')]]);
    return publish([[name, dash(name, 'edited')]]);
  };
  const save = async (name: string, label: string, token = peer, pkg = P) =>
    ok(await call('PUT', `/meta/dashboard/${name}?package=${pkg}`, dash(name, label), token), `save ${name}`);
  const remove = async (name: string) => ok(await call('DELETE', `/meta/dashboard/${name}?package=${P}`, undefined, peer), `delete ${name}`);
  const revert = (id: string, body: unknown = {}, pkg = P) => call('POST', `/packages/${pkg}/commits/${id}/revert`, body);
  const liveRow = async (name: string, type = 'dashboard'): Promise<any> =>
    (await ql.find('sys_metadata', { where: { type, name, state: 'active' }, context: SYS }))[0] ?? null;
  const label = async (name: string, type = 'dashboard'): Promise<string | null> => {
    const row = await liveRow(name, type);
    return row ? JSON.parse(row.metadata).label : null;
  };
  /** The refusal's details, after asserting the answer is the refusal. */
  const asked = (res: Answer): { commitId: string; findings: Finding[]; findingSet: string; confirmWith: string } => {
    expect(res.status, JSON.stringify(res.json)).toBe(409);
    expect(res.json?.error?.code, JSON.stringify(res.json)).toBe(CODE);
    const details = res.json.error.details;
    expect(details.confirmWith).toBe('laterEdits');
    expect(details.findingSet).toMatch(/^commit-revert:[0-9a-f]{32}$/);
    return details;
  };
  const reverted = (res: Answer) => {
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json.data;
  };
  /** A commit as an earlier release recorded it: the plan without the version it wrote. */
  const asOlderCommit = async (id: string) => {
    const [row] = await ql.find('sys_metadata_commit', { where: { id }, context: SYS });
    const plan = JSON.parse(row.items).map(({ writtenVersion: _written, ...item }: any) => item);
    await ql.update('sys_metadata_commit', { id, items: JSON.stringify(plan) }, { context: SYS });
  };

  beforeAll(async () => {
    stack = await bootShowcase();
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    protocol = await stack.kernel.getServiceAsync<any>('protocol');
    admin = await stack.signIn();
    peer = await stack.signUp(PEER_EMAIL);
    peerId = (await ql.find('sys_user', { where: { email: PEER_EMAIL }, context: SYS }))[0].id;
    for (const [id, ns] of [[P, 'rvs'], [Q, 'rvq']] as const) {
      ok(await call('POST', '/packages', { manifest: { id, name: `Revert since ${ns}`, version: '0.1.0', type: 'app', namespace: ns } }), 'package');
    }
    ok(await call('PUT', `/meta/permission/rvs_author?package=${P}`, {
      name: 'rvs_author', label: 'Author', objects: {}, systemPermissions: ['manage_metadata', 'studio.access'],
    }), 'permission set');
    await ql.insert('sys_user_permission_set', { user_id: peerId, permission_set: 'rvs_author' }, { context: SYS });
    await publish([['rvs_thing', { name: 'rvs_thing', label: 'Thing', sharingModel: 'public_read_write', fields: { status: { type: 'text', label: 'Status' } } }]], 'object');
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('an item a colleague saved since: the revert asks and writes nothing, then keeps or replaces by choice', async () => {
    const c = await two('rvs_a');
    await save('rvs_a', 'later');
    const before = await commitsOf();
    const details = asked(await revert(c));
    expect(details.commitId).toBe(c);
    expect(details.findings).toHaveLength(1);
    const [finding] = details.findings;
    expect(finding).toMatchObject({ type: 'dashboard', name: 'rvs_a', change: 'edited', by: peerId });
    expect(Number.isNaN(Date.parse(String(finding.at)))).toBe(false);
    expect(finding.describe).toContain('rvs_a');
    expect(await label('rvs_a')).toBe('later');
    expect(await commitsOf()).toEqual(before);

    const refused = await revert(c, { laterEdits: 'sometimes' });
    expect(refused.status, JSON.stringify(refused.json)).toBe(400);

    const kept = reverted(await revert(c, { laterEdits: 'keep', findingSet: details.findingSet }));
    expect(kept).toMatchObject({ success: true, revertedCount: 0, reverted: [], failed: [], kept: [{ type: 'dashboard', name: 'rvs_a', change: 'edited' }] });
    expect(kept).not.toHaveProperty('revertCommitId');
    expect(kept).not.toHaveProperty('replaced');
    expect(await label('rvs_a')).toBe('later');
    expect(await commitsOf()).toEqual(before);

    const replaced = reverted(await revert(c, { laterEdits: 'replace' }));
    expect(replaced).toMatchObject({ success: true, reverted: [{ name: 'rvs_a', action: 'restored' }], replaced: [{ type: 'dashboard', name: 'rvs_a', change: 'edited' }] });
    expect(replaced).not.toHaveProperty('kept');
    expect(await label('rvs_a')).toBe('base');
  }, CASE_LIMIT_MS);

  it('one item of the commit changed since and one not: nothing is written until the caller chooses', async () => {
    await publish([['rvs_b1', dash('rvs_b1', 'base')], ['rvs_b2', dash('rvs_b2', 'base')]]);
    const c = await publish([['rvs_b1', dash('rvs_b1', 'edited')], ['rvs_b2', dash('rvs_b2', 'edited')]]);
    await save('rvs_b1', 'later');
    const first = asked(await revert(c));
    expect(first.findings.map((f) => f.name)).toEqual(['rvs_b1']);
    expect([await label('rvs_b1'), await label('rvs_b2')]).toEqual(['later', 'edited']);

    // A newer edit after the answer: the token the caller holds no longer names what stands.
    await save('rvs_b1', 'later again');
    const again = asked(await revert(c, { laterEdits: 'replace', findingSet: first.findingSet }));
    expect(again.findingSet).not.toBe(first.findingSet);
    expect([await label('rvs_b1'), await label('rvs_b2')]).toEqual(['later again', 'edited']);

    const kept = reverted(await revert(c, { laterEdits: 'keep', findingSet: again.findingSet }));
    expect(kept).toMatchObject({ success: true, reverted: [{ name: 'rvs_b2', action: 'restored' }], kept: [{ name: 'rvs_b1', change: 'edited' }] });
    expect(typeof kept.revertCommitId).toBe('string');
    expect([await label('rvs_b1'), await label('rvs_b2')]).toEqual(['later again', 'base']);
  }, CASE_LIMIT_MS);

  it('an item deleted since, and one deleted and created again with the same content', async () => {
    const deleted = await two('rvs_c');
    await remove('rvs_c');
    expect(asked(await revert(deleted)).findings).toMatchObject([{ name: 'rvs_c', change: 'deleted', by: peerId }]);
    expect(reverted(await revert(deleted, { laterEdits: 'keep' }))).toMatchObject({ success: true, reverted: [], kept: [{ name: 'rvs_c', change: 'deleted' }] });
    expect(await liveRow('rvs_c')).toBeNull();
    expect(reverted(await revert(deleted, { laterEdits: 'replace' }))).toMatchObject({ success: true, replaced: [{ name: 'rvs_c', change: 'deleted' }] });
    expect(await label('rvs_c')).toBe('base');

    const recreated = await two('rvs_d');
    await remove('rvs_d');
    await save('rvs_d', 'edited');
    expect(asked(await revert(recreated)).findings).toMatchObject([{ name: 'rvs_d', change: 'recreated', by: peerId }]);
    expect(await label('rvs_d')).toBe('edited');
  }, CASE_LIMIT_MS);

  it('an item the commit created: edited since asks, deleted since has nothing to lose', async () => {
    const edited = await publish([['rvs_e', dash('rvs_e', 'new')]]);
    await save('rvs_e', 'later');
    expect(asked(await revert(edited)).findings).toMatchObject([{ name: 'rvs_e', change: 'edited', by: peerId }]);
    expect(await label('rvs_e')).toBe('later');
    expect(reverted(await revert(edited, { laterEdits: 'replace' }))).toMatchObject({ success: true, reverted: [{ name: 'rvs_e', action: 'removed' }] });
    expect(await liveRow('rvs_e')).toBeNull();

    const gone = await publish([['rvs_f', dash('rvs_f', 'new')]]);
    await remove('rvs_f');
    const answer = reverted(await revert(gone));
    expect(answer.success).toBe(true);
    expect(answer).not.toHaveProperty('kept');
    expect(answer).not.toHaveProperty('replaced');
  }, CASE_LIMIT_MS);

  it('no change since stays one call: an unchanged publish, a published app, a pending draft', async () => {
    await publish([['rvs_g', dash('rvs_g', 'base')]]);
    const unchanged = await publish([['rvs_g', dash('rvs_g', 'base')]]);
    expect(reverted(await revert(unchanged)).success).toBe(true);
    const unchangedThenEdited = await publish([['rvs_g', dash('rvs_g', 'base')]]);
    await save('rvs_g', 'later');
    expect(asked(await revert(unchangedThenEdited)).findings).toMatchObject([{ name: 'rvs_g', change: 'edited' }]);

    const app = (text: string) => ({
      name: 'rvs_app', label: text, _unpublished: true,
      navigation: [{ id: 'nav_thing', type: 'object', label: 'Things', objectName: 'rvs_thing' }],
    });
    await publish([['rvs_app', app('One')]], 'app');
    const published = await publish([['rvs_app', app('Two')]], 'app');
    expect(JSON.parse((await liveRow('rvs_app', 'app')).metadata)._unpublished).not.toBe(true);
    expect(reverted(await revert(published))).toMatchObject({ success: true, reverted: [{ name: 'rvs_app', action: 'restored' }] });
    expect(await label('rvs_app', 'app')).toBe('One');

    const drafted = await two('rvs_h');
    ok(await call('PUT', `/meta/dashboard/rvs_h?mode=draft&package=${P}`, dash('rvs_h', 'my draft'), peer), 'draft');
    expect(reverted(await revert(drafted))).toMatchObject({ success: true, reverted: [{ name: 'rvs_h', action: 'restored' }] });
    const rows = await ql.find('sys_metadata', { where: { name: 'rvs_h' }, context: SYS });
    expect(rows.map((r: any) => [r.state, JSON.parse(r.metadata).label]).sort()).toEqual([['active', 'base'], ['draft', 'my draft']]);
  }, CASE_LIMIT_MS);

  it('a revert of a revert, and two commits taken back newest first, stay one call each; older first asks', async () => {
    const c = await two('rvs_i');
    expect(reverted(await revert(c)).success).toBe(true);
    expect(reverted(await revert(await newest())).success).toBe(true);
    expect(await label('rvs_i')).toBe('edited');
    expect(reverted(await revert(await newest())).success).toBe(true);
    expect(await label('rvs_i')).toBe('base');

    await publish([['rvs_j', dash('rvs_j', 'one')]]);
    const second = await publish([['rvs_j', dash('rvs_j', 'two')]]);
    const third = await publish([['rvs_j', dash('rvs_j', 'three')]]);
    expect(reverted(await revert(third)).success).toBe(true);
    expect(reverted(await revert(second)).success).toBe(true);
    expect(await label('rvs_j')).toBe('one');

    await publish([['rvs_k', dash('rvs_k', 'one')]]);
    const older = await publish([['rvs_k', dash('rvs_k', 'two')]]);
    const newer = await publish([['rvs_k', dash('rvs_k', 'three')]]);
    expect(asked(await revert(older)).findings).toMatchObject([{ name: 'rvs_k', change: 'edited' }]);
    expect(await label('rvs_k')).toBe('three');
    expect(reverted(await revert(newer)).success).toBe(true);
    expect(await label('rvs_k')).toBe('two');
  }, CASE_LIMIT_MS);

  it('a rollback over two commits takes later edits back and names them; an item saved without a commit stays', async () => {
    const base = await publish([['rvq_x', dash('rvq_x', 'x1')], ['rvq_y', dash('rvq_y', 'y1')]], 'dashboard', Q);
    await save('rvq_y', 'y saved without a commit', admin, Q);
    await publish([['rvq_x', dash('rvq_x', 'x2')]], 'dashboard', Q);
    await save('rvq_x', 'x saved between', admin, Q);
    await publish([['rvq_x', dash('rvq_x', 'x3')]], 'dashboard', Q);
    await save('rvq_x', 'x saved last', admin, Q);
    const res = await call('POST', `/packages/${Q}/rollback`, { commitId: base });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.data).toMatchObject({ success: true, failed: [] });
    expect(res.json.data.revertedCommits).toHaveLength(2);
    expect(res.json.data.replaced.map((r: any) => [r.commitId, r.name, r.change])).toEqual([
      [res.json.data.revertedCommits[0], 'rvq_x', 'edited'],
      [res.json.data.revertedCommits[1], 'rvq_x', 'edited'],
    ]);
    expect([await label('rvq_x'), await label('rvq_y')]).toEqual(['x1', 'y saved without a commit']);
  }, CASE_LIMIT_MS);

  it('every new commit records the version it wrote; an older commit is worked out from its range, or asks', async () => {
    const applied = await two('rvs_l');
    const versionOf = async (name: string) => (await liveRow(name)).version;
    expect((await commitsOf())[0].items).toMatchObject([{ name: 'rvs_l', writtenVersion: await versionOf('rvs_l') }]);

    // A publish commit of an earlier release: its event range names the one version it wrote.
    await asOlderCommit(applied);
    expect(reverted(await revert(applied)).success).toBe(true);
    const restoring = (await commitsOf())[0];
    expect(restoring).toMatchObject({ operation: 'revert', items: [{ name: 'rvs_l', writtenVersion: await versionOf('rvs_l') }] });
    const olderEdited = await two('rvs_m');
    await save('rvs_m', 'later');
    await asOlderCommit(olderEdited);
    expect(asked(await revert(olderEdited)).findings).toMatchObject([{ name: 'rvs_m', change: 'edited', by: peerId }]);

    // A revert commit of an earlier release stores no range: the door cannot tell, and says so.
    await asOlderCommit(restoring.id);
    expect(asked(await revert(restoring.id)).findings).toMatchObject([{ name: 'rvs_l', change: 'unknown' }]);
    expect(await label('rvs_l')).toBe('base');
    expect(reverted(await revert(restoring.id, { laterEdits: 'replace' }))).toMatchObject({ success: true, replaced: [{ name: 'rvs_l', change: 'unknown' }] });
    expect(await label('rvs_l')).toBe('edited');

    // …and so does a move into the package.
    const now = new Date().toISOString();
    await ql.insert('sys_metadata', {
      type: 'dashboard', name: 'rvs_loose', package_id: null, state: 'active', version: 1, checksum: null,
      created_at: now, updated_at: now, metadata: JSON.stringify(dash('rvs_loose', 'loose')),
    }, { context: SYS });
    ok(await call('POST', `/packages/${P}/move-in`, { items: [{ type: 'dashboard', name: 'rvs_loose' }] }), 'move-in');
    const moved = (await commitsOf())[0];
    expect(moved.items).toMatchObject([{ name: 'rvs_loose', writtenVersion: await versionOf('rvs_loose') }]);
    await asOlderCommit(moved.id);
    expect(asked(await revert(moved.id)).findings).toMatchObject([{ name: 'rvs_loose', change: 'unknown' }]);
    expect(await label('rvs_loose')).toBe('loose');
  }, CASE_LIMIT_MS);

  it('the platform\'s own stored-form migration is no change since; beside a person\'s edit it is', async () => {
    const dataset = (name: string, text: string, measure: Record<string, unknown> = {}) => ({
      name, label: text, object: 'rvs_thing',
      dimensions: [{ name: 'status', field: 'status' }], measures: [{ name: 'cnt', aggregate: 'count', ...measure }],
    });
    /** The live row and its history row rewritten to the stored form an earlier release wrote. */
    const storeOldForm = async (name: string, text: string) => {
      const row = await liveRow(name, 'dataset');
      const old = dataset(name, text, { field: '' });
      const stored = { metadata: JSON.stringify(old), checksum: hashSpec(old, 'dataset') };
      await ql.update('sys_metadata', { id: row.id, ...stored }, { context: SYS });
      const [snapshot] = await ql.find('sys_metadata_history', { where: { type: 'dataset', name, version: row.version }, context: SYS });
      await ql.update('sys_metadata_history', { id: snapshot.id, ...stored }, { context: SYS });
    };
    const migrate = async (name: string) => {
      ok(await call('POST', '/meta/_migrate-stored', { apply: true }), 'migrate');
      const rows = await ql.find('sys_metadata_history', { where: { type: 'dataset', name }, context: SYS });
      expect(rows.map((r: any) => r.source)).toContain('migrate-stored');
    };

    await publish([['rvs_ds', dataset('rvs_ds', 'base')]], 'dataset');
    const alone = await publish([['rvs_ds', dataset('rvs_ds', 'edited')]], 'dataset');
    await storeOldForm('rvs_ds', 'edited');
    await migrate('rvs_ds');
    expect(reverted(await revert(alone))).toMatchObject({ success: true, reverted: [{ name: 'rvs_ds', action: 'restored' }] });
    expect(await label('rvs_ds', 'dataset')).toBe('base');

    // A draft pending under the rewrite is no step of the live row either: one call.
    await publish([['rvs_dp', dataset('rvs_dp', 'base')]], 'dataset');
    const pending = await publish([['rvs_dp', dataset('rvs_dp', 'edited')]], 'dataset');
    ok(await call('PUT', `/meta/dataset/rvs_dp?mode=draft&package=${P}`, dataset('rvs_dp', 'my draft'), peer), 'draft');
    await storeOldForm('rvs_dp', 'edited');
    await migrate('rvs_dp');
    expect(reverted(await revert(pending))).toMatchObject({ success: true, reverted: [{ name: 'rvs_dp', action: 'restored' }] });

    await publish([['rvs_dt', dataset('rvs_dt', 'base')]], 'dataset');
    const beside = await publish([['rvs_dt', dataset('rvs_dt', 'edited')]], 'dataset');
    ok(await call('PUT', `/meta/dataset/rvs_dt?package=${P}`, dataset('rvs_dt', 'later'), peer), 'save');
    await storeOldForm('rvs_dt', 'later');
    await migrate('rvs_dt');
    expect(asked(await revert(beside)).findings).toMatchObject([{ type: 'dataset', name: 'rvs_dt', change: 'edited', by: peerId }]);
    expect(await label('rvs_dt', 'dataset')).toBe('later');

    // A draft that holds the commit's content, saved after the person's edit, is no step of the live row: still asked.
    await publish([['rvs_du', dataset('rvs_du', 'base')]], 'dataset');
    const drafted = await publish([['rvs_du', dataset('rvs_du', 'edited')]], 'dataset');
    ok(await call('PUT', `/meta/dataset/rvs_du?package=${P}`, dataset('rvs_du', 'later'), peer), 'save');
    ok(await call('PUT', `/meta/dataset/rvs_du?mode=draft&package=${P}`, dataset('rvs_du', 'edited'), peer), 'draft');
    await storeOldForm('rvs_du', 'later');
    await migrate('rvs_du');
    expect(asked(await revert(drafted)).findings).toMatchObject([{ type: 'dataset', name: 'rvs_du', change: 'edited', by: peerId }]);
    expect(await label('rvs_du', 'dataset')).toBe('later');
  }, CASE_LIMIT_MS);

  it('a save between the comparison and the write is refused for that item, on both kinds of write', async () => {
    const repo = Object.getPrototypeOf(protocol.getOverlayRepo('env'));
    /** Runs `act` with a colleague's save of `name` landing right before the repository's first `method` call for it. */
    const withSaveBefore = async (method: 'restoreVersion' | 'delete', name: string, act: () => Promise<Answer>) => {
      const original = repo[method];
      let hits = 0;
      repo[method] = async function (this: unknown, ...args: any[]) {
        if (args[0]?.name === name && hits++ === 0) await save(name, 'saved in between');
        return original.apply(this, args);
      };
      try { return { answer: await act(), hits }; } finally { repo[method] = original; }
    };

    const restore = await two('rvs_n');
    const restored = await withSaveBefore('restoreVersion', 'rvs_n', () => revert(restore));
    expect(restored.hits).toBeGreaterThan(0);
    expect(reverted(restored.answer)).toMatchObject({ success: false, reverted: [], failed: [{ name: 'rvs_n', code: 'METADATA_CONFLICT' }] });
    expect(await label('rvs_n')).toBe('saved in between');

    const created = await publish([['rvs_o', dash('rvs_o', 'new')]]);
    const removed = await withSaveBefore('delete', 'rvs_o', () => revert(created));
    expect(removed.hits).toBeGreaterThan(0);
    expect(reverted(removed.answer)).toMatchObject({ success: false, reverted: [], failed: [{ name: 'rvs_o', code: 'METADATA_CONFLICT' }] });
    expect(await label('rvs_o')).toBe('saved in between');
  }, CASE_LIMIT_MS);

  it('a save that lands between a restore and its read-back is not recorded as the version the revert wrote', async () => {
    const repo = Object.getPrototypeOf(protocol.getOverlayRepo('env'));
    const original = repo.restoreVersion;
    const c = await two('rvs_p');
    let hits = 0;
    repo.restoreVersion = async function (this: unknown, ...args: any[]) {
      const written = await original.apply(this, args);
      if (args[0]?.name === 'rvs_p' && hits++ === 0) await save('rvs_p', 'saved right after');
      return written;
    };
    let first: Answer;
    try { first = await revert(c); } finally { repo.restoreVersion = original; }
    expect(hits).toBe(1);
    const taken = reverted(first);
    expect(taken.reverted).toMatchObject([{ name: 'rvs_p', action: 'restored' }]);
    // The revert's own commit does not claim the colleague's version as the one it wrote…
    expect((await commitsOf())[0].items).toMatchObject([{ name: 'rvs_p', existedBefore: true }]);
    expect((await commitsOf())[0].items[0]).not.toHaveProperty('writtenVersion');
    // …so reverting that revert asks, and the colleague's save stands.
    expect(asked(await revert(taken.revertCommitId)).findings).toMatchObject([{ name: 'rvs_p', change: 'unknown' }]);
    expect(await label('rvs_p')).toBe('saved right after');
  }, CASE_LIMIT_MS);

  it('an item created again after a revert took it back: by a person it asks, put back by a revert it stays one call', async () => {
    const created = await publish([['rvs_q', dash('rvs_q', 'new')]]);
    expect(reverted(await revert(created))).toMatchObject({ success: true, reverted: [{ name: 'rvs_q', action: 'removed' }] });
    await save('rvs_q', 'new');
    expect(asked(await revert(created)).findings).toMatchObject([{ name: 'rvs_q', change: 'recreated', by: peerId }]);
    expect(await label('rvs_q')).toBe('new');

    const again = await publish([['rvs_r', dash('rvs_r', 'new')]]);
    const takenBack = reverted(await revert(again));
    expect(reverted(await revert(takenBack.revertCommitId))).toMatchObject({ success: true, reverted: [{ name: 'rvs_r', action: 'restored' }] });
    expect(await label('rvs_r')).toBe('new');
    expect(reverted(await revert(again))).toMatchObject({ success: true, reverted: [{ name: 'rvs_r', action: 'removed' }] });
    expect(await liveRow('rvs_r')).toBeNull();
  }, CASE_LIMIT_MS);

  it('a form is not taken back while a view row its commit edited is kept', async () => {
    const view = (text: string) => ({
      name: 'rvs_thing.all', object: 'rvs_thing', viewKind: 'list', label: text, config: { type: 'grid', columns: [{ field: 'status' }] },
    });
    const form = {
      name: 'rvs_thing.contact', object: 'rvs_thing', type: 'simple', title: 'Contact', label: 'Contact',
      sections: [{ name: 'main', label: 'Main', fields: [{ field: 'status' }] }],
    };
    await publish([['rvs_thing.all', view('base')]], 'view');
    ok(await call('PUT', `/meta/view/rvs_thing.all?mode=draft&package=${P}`, view('edited')), 'view draft');
    const c = await publish([['rvs_thing.contact', form]], 'form');
    expect((await commitsOf())[0].items.map((i: any) => i.type).sort()).toEqual(['form', 'view']);
    ok(await call('PUT', `/meta/view/rvs_thing.all?package=${P}`, view('later'), peer), 'view save');

    expect(asked(await revert(c)).findings).toMatchObject([{ type: 'view', name: 'rvs_thing.all', change: 'edited', by: peerId }]);
    const kept = reverted(await revert(c, { laterEdits: 'keep' }));
    expect(kept).toMatchObject({ success: false, reverted: [], kept: [{ type: 'view', name: 'rvs_thing.all' }], failed: [{ type: 'form', name: 'rvs_thing.contact' }] });
    expect(await label('rvs_thing.all', 'view')).toBe('later');
    expect(await liveRow('rvs_thing.contact', 'form')).not.toBeNull();
  }, CASE_LIMIT_MS);

  // The set's restore is refused while the object it grants on is gone, and the same revert brings the object back first.
  it.each(['none', 'keep', 'replace'] as const)('a restore that an earlier item of the same revert makes possible is asked about: %s', async (choice) => {
    const [obj, set] = [`rvs_deal_${choice}`, `rvs_reader_${choice}`];
    const reader = (text: string, grant: boolean) => ({ name: set, label: text, objects: grant ? { [obj]: { allowRead: true } } : {} });
    await publish([[set, reader('base', false)]], 'permission');
    ok(await call('PUT', `/meta/object/${obj}?mode=draft&package=${P}`, { name: obj, label: 'Deal', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } }), 'object draft');
    const undone = reverted(await revert(await publish([[set, reader('base', true)]], 'permission'))).revertCommitId;
    ok(await call('PUT', `/meta/permission/${set}?package=${P}`, reader('later', false), peer), 'save');
    const standing = async () => [(await liveRow(obj, 'object')) !== null, await label(set, 'permission')];

    if (choice === 'none') {
      expect(asked(await revert(undone)).findings).toMatchObject([{ type: 'permission', name: set, change: 'edited' }]);
      return expect(await standing()).toEqual([false, 'later']);
    }
    const answer = reverted(await revert(undone, { laterEdits: choice }));
    expect(answer).toMatchObject({ success: true, failed: [], [choice === 'keep' ? 'kept' : 'replaced']: [{ type: 'permission', name: set, change: 'edited' }] });
    expect(await standing()).toEqual([true, choice === 'keep' ? 'later' : 'base']);
    if (choice === 'replace') expect(JSON.parse((await liveRow(set, 'permission')).metadata).objects).toHaveProperty(obj);
  }, CASE_LIMIT_MS);

  it('a rollback over a commit that edited a set before the object it grants on takes both back', async () => {
    const reader = (text: string, objects: unknown = { rvq_deal: { allowRead: true } }) => ({ name: 'rvq_reader', label: text, objects });
    const deal = (text: string) => ({ name: 'rvq_deal', label: text, sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } });
    await publish([['rvq_deal', deal('one')]], 'object', Q);
    const base = await publish([['rvq_reader', reader('one')]], 'permission', Q);
    ok(await call('PUT', `/meta/permission/rvq_reader?mode=draft&package=${Q}`, reader('two')), 'set draft');
    await publish([['rvq_deal', deal('two')]], 'object', Q);
    ok(await call('PUT', `/meta/permission/rvq_reader?package=${Q}`, reader('later', {})), 'save');
    ok(await call('DELETE', `/meta/object/rvq_deal?package=${Q}`), 'delete');
    const res = await call('POST', `/packages/${Q}/rollback`, { commitId: base });
    expect(res.json?.data, JSON.stringify(res.json)).toMatchObject({ success: true, failed: [] });
    expect(res.json.data.replaced.map((r: any) => [r.name, r.change]).sort()).toEqual([['rvq_deal', 'deleted'], ['rvq_reader', 'edited']]);
    expect([await label('rvq_deal', 'object'), await label('rvq_reader', 'permission')]).toEqual(['one', 'one']);
  }, CASE_LIMIT_MS);
});
