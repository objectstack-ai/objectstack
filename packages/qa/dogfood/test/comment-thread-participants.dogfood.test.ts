// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39081 — a comment thread stores who took part in it, so "threads involving
// me" is ONE filter at the REST data door: `GET /data/sys_comment` with
// `parent_id` null and `participants` containing the reader, across every
// record the reader can open, with no `thread_id` in the filter (the form the
// list-page comment panel asks, #39084).
//
// ## What is pinned here, and only here
//
// The plugin-audit suites drive the engine; this file is the layer the card's
// first acceptance line names. The REST filter parse of `$contains` on the
// multi-value lookup, the answer by ELEMENT membership through the comment
// read gate without a thread to scope it, the gate still withholding a thread
// on a record the reader cannot open even though the reader is on its list,
// and a client-sent list never landing on create.
//
// ## The fixture
//
// The comments permission-matrix fixture (`fixtures/comments-fixture.ts`) with
// plugin-audit, org-bound. `cmt_open` is public read/write; `cmt_private` is
// owner-only. The admin (A) starts a thread on an open record, B replies
// mentioning C, D is in the org and reads the record but took no part. A also
// starts a thread on a private record mentioning C, which C cannot open.
//
// `@objectstack/plugin-audit` resolves through its BUILT output here.
// Fixtures are synthetic.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { commentsFixtureStack, cmtFixtureBaselineSet, commentManagerSet } from './fixtures/comments-fixture.js';

const SYS = { isSystem: true } as const;
const COMMENT = 'sys_comment';

type Answer = { status: number; json: any };
type Row = Record<string, any>;

describe('#39081 — "threads involving me" is one filter on sys_comment.participants at the REST data door', () => {
  let stack: VerifyStack;
  let ql: any;
  const token = { a: '', b: '', c: '', d: '' };
  const user = { a: '', b: '', c: '', d: '' };
  let openRoot = '';
  let privateRoot = '';

  const call = async (tok: string, method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(tok, method, path, body);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const rowsOf = (body: any): Row[] => body?.records ?? body?.data ?? (Array.isArray(body) ? body : []);
  const uid = async (email: string) => String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id);
  const commentOn = async (threadId: string, where: Row = {}) =>
    String((await ql.findOne(COMMENT, { where: { thread_id: threadId, ...where }, context: SYS }))?.id);

  /** The reader's "threads involving me", across records: no `thread_id` in the filter. */
  const involving = async (who: keyof typeof token): Promise<string[]> => {
    const filter = encodeURIComponent(JSON.stringify({ parent_id: { $null: true }, participants: { $contains: user[who] } }));
    const res = await call(token[who], 'GET', `/data/${COMMENT}?$filter=${filter}&$top=200`);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return rowsOf(res.json).map((r) => String(r.id)).sort();
  };

  beforeAll(async () => {
    stack = await bootStack(commentsFixtureStack as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, cmtFixtureBaselineSet, commentManagerSet],
        fallbackPermissionSet: cmtFixtureBaselineSet.name,
      }),
      extraPlugins: [new AuditPlugin()],
      orgContext: true,
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    token.a = await stack.signIn();
    user.a = await uid('admin@objectos.ai');
    for (const who of ['b', 'c', 'd'] as const) {
      const email = `ctpart-${who}@verify.test`;
      token[who] = await stack.signUp(email);
      user[who] = await uid(email);
    }

    // An open record: A starts (sending a forged list), B replies mentioning C.
    const open = await call(token.a, 'POST', '/data/cmt_open', { name: 'participants record' });
    expect(open.status, JSON.stringify(open.json)).toBeLessThan(300);
    const openThread = `cmt_open:${String(open.json.id ?? open.json.record?.id)}`;
    const started = await call(token.a, 'POST', `/data/${COMMENT}`, { thread_id: openThread, body: 'first', participants: [user.d] });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    openRoot = await commentOn(openThread, { parent_id: { $null: true } });
    const replied = await call(token.b, 'POST', `/data/${COMMENT}`, {
      thread_id: openThread, parent_id: openRoot, body: 'reply', mentions: JSON.stringify([user.c]),
    });
    expect(replied.status, JSON.stringify(replied.json)).toBeLessThan(300);

    // A private record only A opens: A starts a thread mentioning C.
    const privateId = String((await ql.insert('cmt_private', { name: 'admin only', owner_id: user.a }, { context: SYS })).id);
    const privateThread = `cmt_private:${privateId}`;
    const hidden = await call(token.a, 'POST', `/data/${COMMENT}`, { thread_id: privateThread, body: 'private', mentions: JSON.stringify([user.c]) });
    expect(hidden.status, JSON.stringify(hidden.json)).toBeLessThan(300);
    privateRoot = await commentOn(privateThread);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('A who started, B who replied and C mentioned in the reply each find the thread; D, who reads the record, does not', async () => {
    expect(await involving('a')).toEqual([openRoot, privateRoot].sort());
    expect(await involving('b')).toEqual([openRoot]);
    expect(await involving('d')).toEqual([]);
  });

  it('the read gate still decides: C is on the private thread\'s list, and is served only the thread on the record C can open', async () => {
    const stored = await ql.findOne(COMMENT, { where: { id: privateRoot }, context: SYS });
    expect(stored.participants).toContain(user.c);
    expect(await involving('c')).toEqual([openRoot]);
  });

  it('a client-sent list never lands: the first comment lists its author and the replier and the mention, not the forged id', async () => {
    const stored = await ql.findOne(COMMENT, { where: { id: openRoot }, context: SYS });
    expect(stored.participants).toEqual([user.a, user.b, user.c]);
    const read = await call(token.a, 'GET', `/data/${COMMENT}/${openRoot}`);
    expect(read.status, JSON.stringify(read.json)).toBe(200);
    expect((read.json.record ?? read.json).participants).toEqual([user.a, user.b, user.c]);
  });
});
