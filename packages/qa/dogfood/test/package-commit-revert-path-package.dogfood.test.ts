// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0067 — the per-commit revert and the rollback act only on a commit of
// the package their path names, over the real showcase composition and
// through the REST doors.
//
// ## What was broken
//
// `POST /api/v1/packages/B/commits/COMMIT_OF_A/revert` read the commit id from
// the path and never read the package id beside it: it answered 200, reverted
// package A's items, and recorded a "Revert: …" commit in A's history.
// `POST /api/v1/packages/B/rollback` with `{ commitId: COMMIT_OF_A }` did the
// same through A's whole timeline.
//
// ## What these cases pin
//
// A commit of another package answers `404 COMMIT_NOT_FOUND` naming the
// commit as not in the path's package, and writes nothing: the items are
// untouched and the commit's own package keeps the history it had. An
// unknown package id answers the sibling doors' `404 Package 'ID' not found`.
// A package that was installed, committed to and then uninstalled is an
// unknown id too: its commits stay in the trail (`GET /:id/commits` still
// lists them), and its own revert and rollback paths answer that same 404
// and write nothing.
// Controls: the same revert and rollback through the commit's own package
// still answer 200 and record their commits; a member without
// `manage_metadata` is still refused 403 first.
//
// ## Read-only packages carry commits too, and what their revert may still do
//
// Measured on main: an environment overlay draft on a showcase item, bound to
// `com.example.showcase` (a booted code package, read-only) and published with
// `publish-drafts`, records an `apply` commit in the showcase's history, and
// reverting it through the showcase's own path removes the overlay. That is
// the undo of an ADR-0131 D6 customization, which `POST /packages/:id/revert`
// also answers for a read-only package (stored rows first), so the commit
// doors take no read-only guard.
//
// [#28905, ADR-0146 D1] That draft naming the read-only showcase itself is
// refused now (`403 NOT_OVERRIDABLE`, naming its `.custom` pair), so a fresh
// boot can no longer give the showcase such a commit. The commit doors still
// take no package-level read-only guard. The second-to-last case pins the
// refusal, then the same customization written where D1 puts it, the
// showcase's pair: its commit reverts through the pair's own path, and
// through no other.
//
// [#29390] A commit the showcase recorded before that close keeps its revert
// only where the revert REMOVES the row (an item the commit created). An item
// it edited is refused per item (`failed[]`, `NOT_OVERRIDABLE`, the rollback
// sentence naming the pair), as the per-item rollback of that row is:
// restoring it would write the row bound to the read-only base again. The
// last case pins both on such a commit, recorded with the close shadowed on
// the booted instance only (what a build before the close did).
//
// [#29414] A commit names its own package's rows. The pair's first publish
// beside such a base-bound row is recorded as a create (its plan used to read
// the base row's version), so its revert removes the pair's row and the base
// row is served again. A revert whose row was deleted since restores into the
// committing package's own row, never a package-less one, so the base's own
// commit is refused by the close naming the pair. Control: a writable
// package's edit commit restores its own row in place.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { declaredOverride, ensurePair, inPair } from './customization-pair.js';

const SHOWCASE = 'com.example.showcase';
const OVERLAY = 'showcase_task.default';
const A = 'app.cmtprobe-a';
const B = 'app.cmtprobe-b';
const GONE = 'app.cmtprobe-gone';

const object = (name: string, label: string) => ({
  name,
  label,
  sharingModel: 'public_read_write',
  fields: { name: { type: 'text', label: 'Name' } },
});

interface Commit { id: string; operation: string; message?: string }

/**
 * The limit of each case that publishes and then reverts package commits.
 * Vitest's default is 5000 ms; in 10 green merge-queue builds of 2026-12-22
 * the three ran for 1302 to 3094 ms.
 * It is a ceiling for a loaded machine, not a claim about how fast the doors are.
 */
const SLOW_CASE_LIMIT_MS = 60_000;

describe('dogfood: package commit revert and rollback act only on a commit of the path\'s package (ADR-0067)', () => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;

  const call = async (method: string, path: string, body?: unknown, token = admin) => {
    const res = await stack.apiAs(token, method, path, body);
    const json: any = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };
  const commitsOf = async (pkg: string): Promise<Commit[]> => {
    const res = await call('GET', `/packages/${pkg}/commits`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return (res.json?.data?.commits ?? []) as Commit[];
  };
  const publishObject = async (pkg: string, name: string, label: string) => {
    const saved = await call('PUT', `/meta/object/${name}?mode=draft&package=${pkg}`, object(name, label));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    const published = await call('POST', `/packages/${pkg}/publish-drafts`, {});
    expect(published.status, JSON.stringify(published.json)).toBe(200);
  };
  const isServed = async (name: string) => (await call('GET', `/meta/object/${name}`)).status === 200;

  beforeAll(async () => {
    stack = await bootShowcase();
    admin = await stack.signIn();
    member = await stack.signUp('member.commit-revert@verify.test');
    for (const [id, ns] of [[A, 'cmtpa'], [B, 'cmtpb']] as const) {
      const created = await call('POST', '/packages', {
        manifest: { id, name: `Commit probe ${ns}`, version: '0.1.0', type: 'app', namespace: ns },
      });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
    }
    await publishObject(A, 'cmtpa_first', 'A first');
    await publishObject(A, 'cmtpa_second', 'A second');
    await publishObject(B, 'cmtpb_first', 'B first');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('the card: a commit of A reverted through B\'s path is 404 and writes nothing', async () => {
    const before = await commitsOf(A);
    const target = before.find((c) => c.operation === 'apply')!;
    const res = await call('POST', `/packages/${B}/commits/${target.id}/revert`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(404);
    expect(JSON.stringify(res.json)).toContain('COMMIT_NOT_FOUND');
    expect(await commitsOf(A)).toEqual(before);
    expect(await isServed('cmtpa_first')).toBe(true);
    expect(await isServed('cmtpa_second')).toBe(true);
  });

  it('a rollback of B to a commit of A is 404 and writes nothing', async () => {
    const before = await commitsOf(A);
    const oldest = before[before.length - 1];
    const res = await call('POST', `/packages/${B}/rollback`, { commitId: oldest.id });
    expect(res.status, JSON.stringify(res.json)).toBe(404);
    expect(JSON.stringify(res.json)).toContain('COMMIT_NOT_FOUND');
    expect(await commitsOf(A)).toEqual(before);
    expect(await commitsOf(B)).toHaveLength(1);
    expect(await isServed('cmtpa_second')).toBe(true);
  });

  it('an unknown package id answers the sibling doors\' package-not-found 404', async () => {
    const target = (await commitsOf(A))[0];
    const revert = await call('POST', `/packages/app.cmtprobe-nosuch/commits/${target.id}/revert`, {});
    expect(revert.status, JSON.stringify(revert.json)).toBe(404);
    expect(JSON.stringify(revert.json)).toContain("Package 'app.cmtprobe-nosuch' not found");
    const rollback = await call('POST', '/packages/app.cmtprobe-nosuch/rollback', { commitId: target.id });
    expect(rollback.status, JSON.stringify(rollback.json)).toBe(404);
    expect(JSON.stringify(rollback.json)).toContain("Package 'app.cmtprobe-nosuch' not found");
  });

  // The uninstalled package and its commit are this case's fixture, built in
  // the hook so the case's 5 s clock times the uninstall and the two refusals
  // it pins, never the package create and object publish before them (a cold
  // object publish is the costliest call this file makes).
  describe('an uninstalled package', () => {
    let before: Commit[];
    let target: Commit;
    beforeAll(async () => {
      const created = await call('POST', '/packages', {
        manifest: { id: GONE, name: 'Commit probe gone', version: '0.1.0', type: 'app', namespace: 'cmtpg' },
      });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      await publishObject(GONE, 'cmtpg_first', 'Gone first');
      before = await commitsOf(GONE);
      target = before.find((c) => c.operation === 'apply')!;
    }, 60_000);

    it('an uninstalled package\'s commit is refused 404 through its own revert and rollback path, and writes nothing', async () => {
      expect(target).toBeDefined();

      const uninstalled = await call('DELETE', `/packages/${GONE}`);
      expect(uninstalled.status, JSON.stringify(uninstalled.json)).toBe(200);
      expect(await isServed('cmtpg_first')).toBe(false);
      // The trail outlives the package's registry entry.
      expect(await commitsOf(GONE)).toEqual(before);

      const revert = await call('POST', `/packages/${GONE}/commits/${target.id}/revert`, {});
      expect(revert.status, JSON.stringify(revert.json)).toBe(404);
      expect(revert.json?.error?.code, JSON.stringify(revert.json)).toBe('RESOURCE_NOT_FOUND');
      expect(revert.json?.error?.message).toBe(`Package '${GONE}' not found`);
      const rollback = await call('POST', `/packages/${GONE}/rollback`, { commitId: target.id });
      expect(rollback.status, JSON.stringify(rollback.json)).toBe(404);
      expect(rollback.json?.error?.code, JSON.stringify(rollback.json)).toBe('RESOURCE_NOT_FOUND');
      expect(rollback.json?.error?.message).toBe(`Package '${GONE}' not found`);

      expect(await commitsOf(GONE)).toEqual(before);
      expect(await isServed('cmtpg_first')).toBe(false);
    });
  });

  it('control: a member without manage_metadata is refused 403 first', async () => {
    const target = (await commitsOf(A))[0];
    expect((await call('POST', `/packages/${B}/commits/${target.id}/revert`, {}, member)).status).toBe(403);
    expect((await call('POST', `/packages/${B}/rollback`, { commitId: target.id }, member)).status).toBe(403);
  });

  it('control: A\'s newest commit reverts through A\'s own path, as before', async () => {
    const before = await commitsOf(A);
    const newest = before[0];
    const res = await call('POST', `/packages/${A}/commits/${newest.id}/revert`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json?.data).toMatchObject({ success: true, revertedCount: 1, failedCount: 0 });
    const after = await commitsOf(A);
    expect(after).toHaveLength(before.length + 1);
    expect(after[0]).toMatchObject({ operation: 'revert', id: res.json.data.revertCommitId });
    expect(await isServed('cmtpa_second')).toBe(false);
  });

  it('control: B rolls back to its own first commit through B\'s path, as before', async () => {
    await publishObject(B, 'cmtpb_second', 'B second');
    const before = await commitsOf(B);
    const oldest = before[before.length - 1];
    const res = await call('POST', `/packages/${B}/rollback`, { commitId: oldest.id });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json?.data).toMatchObject({ success: true, revertedCommits: [before[0].id], failed: [] });
    expect(await commitsOf(B)).toHaveLength(before.length + 1);
    expect(await isServed('cmtpb_second')).toBe(false);
    expect(await isServed('cmtpb_first')).toBe(true);
  });

  it('control: the showcase\'s customization commit, in its pair, reverts through the pair\'s own path, and through no other', async () => {
    const view = {
      name: OVERLAY, object: 'showcase_task', viewKind: 'list', label: 'Overlay probe',
      config: { type: 'grid', columns: [{ field: 'title' }] },
    };
    // [#28905] The draft naming the read-only showcase itself is closed, naming its pair.
    const named = await call('PUT', `/meta/view/${OVERLAY}?mode=draft&package=${SHOWCASE}`, view);
    expect(named.status, JSON.stringify(named.json)).toBe(403);
    expect(JSON.stringify(named.json)).toContain(`?package=${SHOWCASE}.custom`);

    const pair = await ensurePair(stack, admin, SHOWCASE);
    const saved = await call('PUT', inPair(`/meta/view/${OVERLAY}?mode=draft`, SHOWCASE), declaredOverride(view, SHOWCASE, '0.1.0'));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    const published = await call('POST', `/packages/${pair}/publish-drafts`, {});
    expect(published.status, JSON.stringify(published.json)).toBe(200);
    const before = await commitsOf(pair);
    expect(before[0]).toMatchObject({ operation: 'apply', id: published.json?.data?.commitId });

    const cross = await call('POST', `/packages/${B}/commits/${before[0].id}/revert`, {});
    expect(cross.status, JSON.stringify(cross.json)).toBe(404);
    expect(await commitsOf(pair)).toEqual(before);

    const res = await call('POST', `/packages/${pair}/commits/${before[0].id}/revert`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json?.data).toMatchObject({
      success: true, revertedCount: 1, reverted: [{ type: 'view', name: OVERLAY, action: 'removed' }],
    });
    expect(await commitsOf(pair)).toHaveLength(before.length + 1);
  });

  it('[#29390] the showcase\'s commits recorded before the close: an edited item\'s revert is refused naming the pair, a created one\'s still removes it', async () => {
    const protocol = (stack.kernel as any).getService('protocol');
    const served = async () => (await call('GET', `/meta/view/${OVERLAY}`)).json?.item?.label;
    const shipped = await served();
    expect(typeof shipped).toBe('string');
    const view = (label: string) => ({
      name: OVERLAY, object: 'showcase_task', viewKind: 'list', label,
      config: { type: 'grid', columns: [{ field: 'title' }] },
    });
    const publishBeforeClose = async (label: string): Promise<string> => {
      protocol.namedBaseOverlayWriteRefusal = () => null;
      try {
        const saved = await call('PUT', `/meta/view/${OVERLAY}?mode=draft&package=${SHOWCASE}`, view(label));
        expect(saved.status, JSON.stringify(saved.json)).toBe(200);
        const published = await call('POST', `/packages/${SHOWCASE}/publish-drafts`, {});
        expect(published.status, JSON.stringify(published.json)).toBe(200);
        return published.json?.data?.commitId as string;
      } finally {
        delete protocol.namedBaseOverlayWriteRefusal;
      }
    };
    const created = await publishBeforeClose('Before close 1');
    const edited = await publishBeforeClose('Before close 2');
    expect((await call('PUT', `/meta/view/${OVERLAY}?mode=draft&package=${SHOWCASE}`, view('After close'))).status).toBe(403);
    expect(await served()).toBe('Before close 2');
    const expectRefused = (error: string) => {
      expect(error).toContain('a rollback of its row bound to the read-only base is closed');
      expect(error).toContain(`?package=${SHOWCASE}.custom`);
    };

    const revert = await call('POST', `/packages/${SHOWCASE}/commits/${edited}/revert`, {});
    expect(revert.status, JSON.stringify(revert.json)).toBe(200);
    expect(revert.json?.data).toMatchObject({ success: false, revertedCount: 0, failedCount: 1 });
    expect(revert.json?.data?.failed?.[0]).toMatchObject({ type: 'view', name: OVERLAY, code: 'NOT_OVERRIDABLE' });
    expectRefused(revert.json.data.failed[0].error);
    expect(await served()).toBe('Before close 2');

    const rollback = await call('POST', `/packages/${SHOWCASE}/rollback`, { commitId: created });
    expect(rollback.status, JSON.stringify(rollback.json)).toBe(200);
    expect(rollback.json?.data).toMatchObject({ success: false, revertedCommits: [edited] });
    expect(rollback.json?.data?.failed?.[0]?.commitId).toBe(edited);
    expectRefused(rollback.json.data.failed[0].error);
    expect(await served()).toBe('Before close 2');

    const removal = await call('POST', `/packages/${SHOWCASE}/commits/${created}/revert`, { laterEdits: 'replace' });
    expect(removal.status, JSON.stringify(removal.json)).toBe(200);
    expect(removal.json?.data).toMatchObject({
      success: true, revertedCount: 1, reverted: [{ type: 'view', name: OVERLAY, action: 'removed' }],
    });
    expect(await served()).toBe(shipped);
  }, SLOW_CASE_LIMIT_MS);

  // [#29414] The commit a package records names its OWN rows: the plan reads the
  // pre-publish state of the publishing package's row, and the revert removes or
  // restores that row and no other package's. Before, both read any package's
  // active row, so the pair's first publish beside a base-bound row was recorded
  // as an edit of the base row's version, and its revert addressed the base row.
  const view = (label: string) => ({
    name: OVERLAY, object: 'showcase_task', viewKind: 'list', label,
    config: { type: 'grid', columns: [{ field: 'title' }] },
  });
  const servedLabel = async () => (await call('GET', `/meta/view/${OVERLAY}`)).json?.item?.label;
  const publishBaseBound = async (label: string): Promise<string> => {
    const protocol = (stack.kernel as any).getService('protocol');
    protocol.namedBaseOverlayWriteRefusal = () => null;
    try {
      const saved = await call('PUT', `/meta/view/${OVERLAY}?mode=draft&package=${SHOWCASE}`, view(label));
      expect(saved.status, JSON.stringify(saved.json)).toBe(200);
      const published = await call('POST', `/packages/${SHOWCASE}/publish-drafts`, {});
      expect(published.status, JSON.stringify(published.json)).toBe(200);
      return published.json?.data?.commitId as string;
    } finally {
      delete protocol.namedBaseOverlayWriteRefusal;
    }
  };

  it('[#29414] a pair commit beside a base-bound row records the pair\'s own row, and its revert removes the pair row and serves the base row again', async () => {
    const shipped = await servedLabel();
    await publishBaseBound('Base-bound row');
    expect(await servedLabel()).toBe('Base-bound row');

    const pair = await ensurePair(stack, admin, SHOWCASE);
    const saved = await call('PUT', inPair(`/meta/view/${OVERLAY}?mode=draft`, SHOWCASE), declaredOverride(view('Pair override'), SHOWCASE, '0.1.0'));
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    const published = await call('POST', `/packages/${pair}/publish-drafts`, {});
    expect(published.status, JSON.stringify(published.json)).toBe(200);
    const commitId = published.json?.data?.commitId as string;
    expect(await servedLabel()).toBe('Pair override');

    const commit = (await commitsOf(pair)).find((c) => c.id === commitId) as any;
    expect(commit?.items, JSON.stringify(commit)).toEqual([
      expect.objectContaining({ type: 'view', name: OVERLAY, existedBefore: false, prevVersion: null }),
    ]);

    const res = await call('POST', `/packages/${pair}/commits/${commitId}/revert`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json?.data).toMatchObject({
      success: true, revertedCount: 1, failedCount: 0, reverted: [{ type: 'view', name: OVERLAY, action: 'removed' }],
    });
    expect(await servedLabel()).toBe('Base-bound row');

    // The base-bound row is cleared the one way the close leaves open: a delete naming the base.
    const cleared = await call('DELETE', `/meta/view/${OVERLAY}?package=${SHOWCASE}`);
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200);
    expect(await servedLabel()).toBe(shipped);
  }, SLOW_CASE_LIMIT_MS);

  it('[#29414] a commit that edited a base-bound row since deleted restores into the base\'s own row, so it is refused by the close naming the pair, and writes nothing', async () => {
    const shipped = await servedLabel();
    await publishBaseBound('Deleted later 1');
    const edited = await publishBaseBound('Deleted later 2');
    const cleared = await call('DELETE', `/meta/view/${OVERLAY}?package=${SHOWCASE}`);
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200);
    expect(await servedLabel()).toBe(shipped);

    const res = await call('POST', `/packages/${SHOWCASE}/commits/${edited}/revert`, { laterEdits: 'replace' });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json?.data).toMatchObject({ success: false, revertedCount: 0, failedCount: 1 });
    expect(res.json?.data?.failed?.[0]).toMatchObject({ type: 'view', name: OVERLAY, code: 'NOT_OVERRIDABLE' });
    expect(res.json.data.failed[0].error).toContain('a rollback of its row bound to the read-only base is closed');
    expect(res.json.data.failed[0].error).toContain(`?package=${SHOWCASE}.custom`);
    expect(await servedLabel()).toBe(shipped);
  }, SLOW_CASE_LIMIT_MS);

  // The edit commit is this case's fixture: its two object publishes (a create,
  // then the edit) run in the hook, so the case's 5 s clock times the revert it
  // pins, never the publishes that build the commit.
  describe('[#29414] a writable package\'s edit commit', () => {
    let edit: any;
    beforeAll(async () => {
      await publishObject(A, 'cmtpa_edited', 'A edited 1');
      await publishObject(A, 'cmtpa_edited', 'A edited 2');
      edit = (await commitsOf(A))[0];
    }, 60_000);

    it('[#29414] control: a writable package\'s edit commit restores its own row in place', async () => {
      expect(edit.items).toEqual([expect.objectContaining({ type: 'object', name: 'cmtpa_edited', existedBefore: true })]);
      const res = await call('POST', `/packages/${A}/commits/${edit.id}/revert`, {});
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.json?.data).toMatchObject({
        success: true, revertedCount: 1, reverted: [{ type: 'object', name: 'cmtpa_edited', action: 'restored' }],
      });
      expect((await call('GET', '/meta/object/cmtpa_edited')).json?.item?.label).toBe('A edited 1');
    });
  });
});
