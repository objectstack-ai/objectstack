// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22578] `ApprovalService.handleActionPage` — the ADR-0043 action page from
 * a web-standard `Request`, for a host with no raw app (segment 4 of ruling A
 * on #22438). The member's one caller is the runtime HTTP dispatcher's
 * `/approvals/act` domain; the plugin's self-hosted raw-app mount stays as it
 * is and is not a caller.
 *
 * Driven on a real `ObjectKernel` — `ObjectQLPlugin`, the real
 * `ApprovalsServicePlugin`, and `@objectstack/driver-sql` over in-memory
 * better-sqlite3 — so the member is read off the STARTED `approvals` slot and
 * the mount is the plugin's own `mountActionPages`, registered on a real Hono
 * app at `kernel:ready`. Both doors therefore sit on one token store.
 *
 * What this pins:
 *  1. the member renders (`GET`) and redeems (`POST`) from a `Request`: a live
 *     token's confirm page; a redemption that decides as the bound approver;
 *     a dead link told on the page with `200`; and `GET` never decides;
 *  2. parity: for the same token and method the member answers the mount's
 *     status, headers and body, byte for byte;
 *  3. one token store: a token one door consumed is dead at the other, and
 *     consumed is consumed through the member twice over;
 *  4. the token is the only credential: no cookie or `Authorization` read;
 *  5. the composition: the member is on the started service, the mount is
 *     registered once where a raw app exists, and its absence is logged;
 *  6. [#42846] the confirm page names the approver at both doors, and shows no
 *     user id and no e-mail address, a reader of the page having no session.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import { ObjectKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import type { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import type { ApprovalService } from './approval-service.js';
import { REJECT_REASON_REQUIRED_COPY, UNNAMED_APPROVER_COPY, renderConfirmPage, renderResultPage } from './action-link-pages.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
// Clocked windows measure behaviour, never loading. On an `ObjectKernel` the
// core `i18n` fallback is present, so the plugin's `kernel:ready` hook imports
// `./translations/index.js`, which loads `@objectstack/platform-objects/apps`
// from `dist/` cold. Paid inside whichever case boots first, that load took
// ~0.7 s of a 1.0 s case on an idle 4-vCPU box and pushed the case to
// 5.7-6.2 s on loaded Test Core shards, past the 5000 ms `testTimeout`.
// Loaded here, it is paid during collection, which no timeout clocks.
import './translations/index.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = { userId: 'u_submitter', positions: [], permissions: [] } as any;
const APPROVER = 'u_approver';
const ACT_PATH = '/api/v1/approvals/act';
const ORIGIN = 'http://approvals.test';

const leaveRequest = {
  name: 'crm_leave_request',
  label: 'Leave Request',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
  },
};

/**
 * The host half a self-hosted stack gets from `plugin-hono-server`: an
 * `http.server` whose `getRawApp()` is a real Hono app (omitted for a hosted
 * tenant kernel), plus the automation surface a decision resumes through.
 */
class TestHostPlugin implements Plugin {
  name = 'test.approvals-host';
  version = '1.0.0';
  type = 'standard' as const;
  readonly resumed: Array<{ runId: string; branchLabel?: string }> = [];

  constructor(private readonly rawApp: Hono | null) {}

  async init(ctx: PluginContext): Promise<void> {
    const app = this.rawApp;
    if (app) ctx.registerService('http.server', { getRawApp: () => app });
    const resumed = this.resumed;
    ctx.registerService('automation', {
      registerNodeExecutor: () => {},
      resume: async (runId: string, signal?: { branchLabel?: string }) => {
        resumed.push({ runId, branchLabel: signal?.branchLabel });
        return { status: 'completed' };
      },
    });
  }
}

/** The real plugin, with its boot-time `info` lines observed. */
class ObservedApprovalsPlugin extends ApprovalsServicePlugin {
  infos: string[] = [];

  override async start(ctx: PluginContext): Promise<void> {
    const infos = this.infos;
    vi.spyOn(ctx.logger, 'info').mockImplementation((message: string) => {
      infos.push(String(message));
    });
    await super.start(ctx);
  }
}

const openKernels: ObjectKernel[] = [];
const openDrivers: SqlDriver[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (openKernels.length) {
    try { await openKernels.pop()?.shutdown(); } catch { /* already stopped */ }
  }
  while (openDrivers.length) {
    try { await openDrivers.pop()?.disconnect(); } catch { /* noop */ }
  }
});

async function bootStack(options: { rawApp: boolean }) {
  const app = options.rawApp ? new Hono() : null;
  const host = new TestHostPlugin(app);
  const plugin = new ObservedApprovalsPlugin();
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  openKernels.push(kernel);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(host);
  await kernel.use(plugin);
  await kernel.bootstrap();

  // The engine's own init ran during bootstrap, before this driver existed.
  const objectql = kernel.getService<ObjectQL>('objectql');
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  openDrivers.push(driver);
  (objectql as any).registerDriver(driver, true);
  objectql.registry.registerObject(leaveRequest as any, 'approvals-test', 'approvals-test');
  await (objectql as any).syncSchemas();
  // A real `single` install's Default Organization: the system writes below
  // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
  await installDefaultOrganization(objectql as any);

  const svc = kernel.getService<ApprovalService>('approvals');
  let n = 0;
  /**
   * A pending request on its own record. [#23594] The pages name the record by
   * its id, never its title, so twins' pages differ by exactly that id.
   */
  const openRequest = async (title = 'Annual leave', step: Record<string, unknown> = {}) => {
    n += 1;
    const recordId = `LR${n}`;
    await objectql.insert('crm_leave_request', { id: recordId, title }, { context: SYSTEM } as any);
    const opened: any = await svc.openNodeRequest({
      object: 'crm_leave_request', recordId, runId: `run_${n}`, nodeId: 'manager_review',
      flowName: 'leave_approval',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response', ...step },
      submitterId: 'u_submitter', record: { id: recordId, title },
    } as any, SUBMITTER);
    return String(opened.id);
  };
  const statusOf = async (requestId: string) => (await svc.getRequest(requestId, SYSTEM))?.status;
  const decisionsOf = async (requestId: string) =>
    (await svc.listActions(requestId, SYSTEM)).filter((a) => a.action === 'approve' || a.action === 'reject');

  return { app, svc, plugin, host, objectql, openRequest, statusOf, decisionsOf };
}

const getRequest = (token: string) =>
  new Request(`${ORIGIN}${ACT_PATH}?token=${encodeURIComponent(token)}`, { method: 'GET' });
const postRequest = (body: string, contentType = 'application/x-www-form-urlencoded', headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${ACT_PATH}`, { method: 'POST', headers: { 'Content-Type': contentType, ...headers }, body });
const tokenForm = (token: string) => new URLSearchParams({ token }).toString();
/** A reject form as the confirm page posts it: the token and the reason typed. */
const rejectForm = (token: string, comment = 'Dates clash with the release.') =>
  new URLSearchParams({ token, comment }).toString();

/** Everything a response says, the body as bytes. */
async function snapshot(res: Response) {
  return {
    status: res.status,
    headers: [...res.headers.entries()],
    body: new Uint8Array(await res.arrayBuffer()),
  };
}
const text = (s: { body: Uint8Array }) => new TextDecoder().decode(s.body);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('[#22578] handleActionPage — the ADR-0043 action page from a Request', () => {
  it('GET renders the confirm page for a live token, and never decides however often it is fetched', async () => {
    const { svc, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);

    const page = await snapshot(await svc.handleActionPage(getRequest(approve)));
    expect(page.status).toBe(200);
    expect(page.headers).toEqual([['content-type', 'text/html; charset=utf-8']]);
    // The confirm page posts the token back to the one action path.
    expect(text(page)).toContain(`action="${ACT_PATH}"`);
    expect(text(page)).toContain('name="token"');

    for (let i = 0; i < 5; i += 1) await svc.handleActionPage(getRequest(approve));
    expect(await statusOf(requestId)).toBe('pending');
    expect(await decisionsOf(requestId)).toEqual([]);

    // Control: the token was live all along — the first POST decides.
    const decided = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    expect(text(decided)).toBe(renderResultPage('approved', (await svc.getRequest(requestId, SYSTEM))!));
    expect(await statusOf(requestId)).toBe('approved');
  });

  it('POST redeems as the bound approver — the audit row names that approver, not a system actor', async () => {
    const { svc, host, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: false });
    const approved = await openRequest();
    const rejected = await openRequest();
    const approveTokens = await svc.issueActionTokens(approved, APPROVER);
    const rejectTokens = await svc.issueActionTokens(rejected, APPROVER);

    const a = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approveTokens.approve))));
    const r = await snapshot(await svc.handleActionPage(postRequest(rejectForm(rejectTokens.reject))));
    expect([a.status, r.status]).toEqual([200, 200]);
    expect(text(a)).toBe(renderResultPage('approved', (await svc.getRequest(approved, SYSTEM))!));
    expect(text(r)).toBe(renderResultPage('rejected', (await svc.getRequest(rejected, SYSTEM))!));

    expect(await statusOf(approved)).toBe('approved');
    expect(await statusOf(rejected)).toBe('rejected');
    for (const [requestId, action] of [[approved, 'approve'], [rejected, 'reject']] as const) {
      const decisions = await decisionsOf(requestId);
      expect(decisions).toHaveLength(1);
      expect(decisions[0]).toMatchObject({ action, actor_id: APPROVER, acted_as: APPROVER });
    }
    // The reject records the reason typed on the page; the approve its fixed text.
    expect((await decisionsOf(rejected))[0].comment).toBe('Dates clash with the release.');
    expect((await decisionsOf(approved))[0].comment).toBe('Via action link');
    expect(host.resumed.map((x) => x.branchLabel)).toEqual(['approve', 'reject']);
  });

  it('a dead link — unknown, expired, consumed — is told on the page with 200, through GET and POST alike', async () => {
    const { svc, openRequest, statusOf } = await bootStack({ rawApp: false });
    const expiredOn = await openRequest();
    const expired = await svc.issueActionTokens(expiredOn, APPROVER, { ttlMs: 1 });
    await sleep(10);
    const consumedOn = await openRequest();
    const consumed = await svc.issueActionTokens(consumedOn, APPROVER);
    await svc.handleActionPage(postRequest(rejectForm(consumed.reject)));
    const consumedRow = (await svc.getRequest(consumedOn, SYSTEM))!;

    const cases: Array<[string, string, string]> = [
      ['unknown', 'not-a-token', renderResultPage('invalid')],
      ['expired', expired.approve, renderResultPage('expired')],
      ['consumed', consumed.reject, renderResultPage('consumed')],
    ];
    for (const [label, token, expected] of cases) {
      for (const request of [getRequest(token), postRequest(tokenForm(token))]) {
        const page = await snapshot(await svc.handleActionPage(request));
        expect(page.status, `${label} ${request.method}`).toBe(200);
        expect(page.headers).toEqual([['content-type', 'text/html; charset=utf-8']]);
        expect(text(page), `${label} ${request.method}`).toBe(expected);
      }
    }
    // The consumed token's request was decided once, and the expired one never.
    expect(consumedRow.status).toBe('rejected');
    expect(await statusOf(expiredOn)).toBe('pending');
  });

  it('a link whose slot moved on — decided, or handed to someone else — is told WITH the request summary, and moves nothing', async () => {
    const { svc, objectql, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: false });
    // The reassign target must be a user of the request's organization; once a
    // user table exists, the slate resolves its approver against it too.
    objectql.registry.registerObject(
      { name: 'sys_user', label: 'User', fields: { name: { name: 'name', label: 'Name', type: 'text' } } } as any,
      'approvals-test', 'approvals-test',
    );
    await (objectql as any).syncSchemas();
    for (const id of [APPROVER, 'u_delegate']) {
      await objectql.insert('sys_user', { id, name: id }, { context: SYSTEM } as any);
    }

    // not_pending: the approve link decided the request; its reject twin is still unconsumed.
    const decidedOn = await openRequest();
    const decided = await svc.issueActionTokens(decidedOn, APPROVER);
    await svc.handleActionPage(postRequest(tokenForm(decided.approve)));
    // not_approver: the bound approver's slot was handed to someone else.
    const movedOn = await openRequest();
    const moved = await svc.issueActionTokens(movedOn, APPROVER);
    await svc.reassign(movedOn, { actorId: APPROVER, from: APPROVER, to: 'u_delegate' }, SYSTEM);
    // The mint is approver-bound too: an approver whose slot moved on is no
    // longer pending, so no fresh link is minted for them; the new holder gets one.
    await expect(svc.issueActionTokens(movedOn, APPROVER)).rejects.toThrow(/^FORBIDDEN: 'u_approver' is not a pending approver/);
    await expect(svc.issueActionTokens(movedOn, 'u_delegate')).resolves.toMatchObject({ approve: expect.any(String) });

    const cases: Array<[string, string, 'not_pending' | 'not_approver', string]> = [
      ['not_pending', decided.reject, 'not_pending', decidedOn],
      ['not_approver', moved.approve, 'not_approver', movedOn],
    ];
    for (const [label, token, kind, requestId] of cases) {
      const row = (await svc.getRequest(requestId, SYSTEM))!;
      for (const request of [getRequest(token), postRequest(tokenForm(token))]) {
        const page = await snapshot(await svc.handleActionPage(request));
        expect(page.status, `${label} ${request.method}`).toBe(200);
        // The bearer once legitimately held this link, so the summary rows render.
        expect(text(page), `${label} ${request.method}`).toBe(renderResultPage(kind, row));
        expect(text(page)).not.toBe(renderResultPage(kind));
      }
    }
    expect(await statusOf(decidedOn)).toBe('approved');
    expect(await decisionsOf(decidedOn)).toHaveLength(1);
    expect(await statusOf(movedOn)).toBe('pending');
    expect(await decisionsOf(movedOn)).toEqual([]);
  });

  it('a POST body that is not a form carries no token, and any other method is 405 with Allow', async () => {
    const { svc, openRequest, statusOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);

    const json = await snapshot(await svc.handleActionPage(postRequest(JSON.stringify({ token: approve }), 'application/json')));
    expect(json.status).toBe(200);
    expect(text(json)).toBe(renderResultPage('invalid'));

    for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
      const res = await svc.handleActionPage(new Request(`${ORIGIN}${ACT_PATH}?token=${encodeURIComponent(approve)}`, { method }));
      expect(res.status, method).toBe(405);
      expect(res.headers.get('allow'), method).toBe('GET, POST');
    }
    expect(await statusOf(requestId)).toBe('pending');
  });

  it('the token is the only credential: a cookie or Authorization header is never read, and changes nothing', async () => {
    const { svc, openRequest, decisionsOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);

    const request = postRequest(tokenForm(approve), 'application/x-www-form-urlencoded', {
      Authorization: 'Bearer someone-else',
      Cookie: 'os_session=someone-else',
    });
    const read: string[] = [];
    const real = request.headers;
    const observed = new Proxy(real, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string') read.push(args[0].toLowerCase());
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    Object.defineProperty(request, 'headers', { value: observed });

    const page = await snapshot(await svc.handleActionPage(request));
    expect(text(page)).toBe(renderResultPage('approved', (await svc.getRequest(requestId, SYSTEM))!));
    expect(read.filter((name) => name === 'authorization' || name === 'cookie')).toEqual([]);
    const [decision] = await decisionsOf(requestId);
    expect(decision).toMatchObject({ action: 'approve', actor_id: APPROVER });
  });
});

describe('[#22578] parity — the member answers what the self-hosted mount answers', () => {
  /** Ask both doors the same question; the member goes first, so it is never the one that sees a fresher store. */
  async function bothDoors(app: Hono, svc: ApprovalService, make: () => Request) {
    const member = await snapshot(await svc.handleActionPage(make()));
    const mount = await snapshot(await app.fetch(make()));
    return { member, mount };
  }

  it('GET: a live token, and an unknown, expired and consumed one — status, headers and bytes equal', async () => {
    const { app, svc, openRequest } = await bootStack({ rawApp: true });
    const live = await svc.issueActionTokens(await openRequest(), APPROVER);
    const expired = await svc.issueActionTokens(await openRequest(), APPROVER, { ttlMs: 1 });
    await sleep(10);
    const consumed = await svc.issueActionTokens(await openRequest(), APPROVER);
    await svc.redeemActionToken(consumed.approve);

    for (const token of [live.approve, live.reject, 'not-a-token', expired.approve, consumed.approve]) {
      const { member, mount } = await bothDoors(app!, svc, () => getRequest(token));
      expect(mount.status).toBe(200);
      expect(member).toEqual(mount);
    }
  });

  it('POST: dead links, a non-form body and a repeated token field — status, headers and bytes equal', async () => {
    const { app, svc, openRequest, statusOf } = await bootStack({ rawApp: true });
    const expired = await svc.issueActionTokens(await openRequest(), APPROVER, { ttlMs: 1 });
    await sleep(10);
    const consumed = await svc.issueActionTokens(await openRequest(), APPROVER);
    await svc.redeemActionToken(consumed.reject, { comment: 'Dates clash with the release.' });
    const liveOn = await openRequest();
    const live = await svc.issueActionTokens(liveOn, APPROVER);

    const bodies: Array<[string, string]> = [
      [tokenForm('not-a-token'), 'application/x-www-form-urlencoded'],
      [tokenForm(expired.approve), 'application/x-www-form-urlencoded'],
      [tokenForm(consumed.reject), 'application/x-www-form-urlencoded'],
      [JSON.stringify({ token: live.approve }), 'application/json'],
      [`token=${encodeURIComponent(live.approve)}`, 'text/plain'],
      // A repeated field: the mount's parser keeps the LAST value, so a dead
      // last token leaves the live first one untouched at both doors.
      [`token=${encodeURIComponent(live.approve)}&token=not-a-token`, 'application/x-www-form-urlencoded'],
    ];
    for (const [body, contentType] of bodies) {
      const { member, mount } = await bothDoors(app!, svc, () => postRequest(body, contentType));
      expect(mount.status).toBe(200);
      expect(member, `${contentType} ${body.slice(0, 12)}`).toEqual(mount);
    }
    expect(await statusOf(liveOn)).toBe('pending');
  });

  it('POST: a live token decides, through either door, with the same page — twin requests, one token each', async () => {
    const { app, svc, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: true });
    const viaMember = await openRequest('Twin leave');
    const viaMount = await openRequest('Twin leave');
    const memberTokens = await svc.issueActionTokens(viaMember, APPROVER);
    const mountTokens = await svc.issueActionTokens(viaMount, APPROVER);

    const member = await snapshot(await svc.handleActionPage(postRequest(tokenForm(memberTokens.approve))));
    const mount = await snapshot(await app!.fetch(postRequest(tokenForm(mountTokens.approve))));
    expect(mount.status).toBe(200);
    expect([member.status, member.headers]).toEqual([mount.status, mount.headers]);
    // A token is single-use, so each door decides its own twin, and the twins'
    // pages differ by their record ids alone (#23594: the page names the record
    // by id). Byte-equal once that one difference is named.
    const memberRecord = (await svc.getRequest(viaMember, SYSTEM))!.record_id;
    const mountRecord = (await svc.getRequest(viaMount, SYSTEM))!.record_id;
    expect(memberRecord).not.toBe(mountRecord);
    expect(text(member).replaceAll(memberRecord, 'RECORD')).toBe(text(mount).replaceAll(mountRecord, 'RECORD'));
    expect(text(member)).toBe(renderResultPage('approved', (await svc.getRequest(viaMember, SYSTEM))!));
    expect(text(mount)).toBe(renderResultPage('approved', (await svc.getRequest(viaMount, SYSTEM))!));

    for (const requestId of [viaMember, viaMount]) {
      expect(await statusOf(requestId)).toBe('approved');
      expect(await decisionsOf(requestId)).toEqual([
        expect.objectContaining({ action: 'approve', actor_id: APPROVER, acted_as: APPROVER }),
      ]);
    }
  });
});

describe('[#22578] one token store — the two doors cannot both redeem a token', () => {
  it('a token consumed through the member cannot be redeemed through it again', async () => {
    const { svc, openRequest, decisionsOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);

    const first = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    const second = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    expect(text(first)).toBe(renderResultPage('approved', (await svc.getRequest(requestId, SYSTEM))!));
    expect(text(second)).toBe(renderResultPage('consumed'));
    expect(await decisionsOf(requestId)).toHaveLength(1);
  });

  it('redeemed through the mount ⇒ dead through the member, and the other way round', async () => {
    const { app, svc, openRequest, decisionsOf } = await bootStack({ rawApp: true });
    const mountFirst = await openRequest();
    const memberFirst = await openRequest();
    const mountTokens = await svc.issueActionTokens(mountFirst, APPROVER);
    const memberTokens = await svc.issueActionTokens(memberFirst, APPROVER);

    const viaMount = await snapshot(await app!.fetch(postRequest(tokenForm(mountTokens.approve))));
    expect(text(viaMount)).toBe(renderResultPage('approved', (await svc.getRequest(mountFirst, SYSTEM))!));
    for (const request of [getRequest(mountTokens.approve), postRequest(tokenForm(mountTokens.approve))]) {
      expect(text(await snapshot(await svc.handleActionPage(request))), request.method).toBe(renderResultPage('consumed'));
    }

    const viaMember = await snapshot(await svc.handleActionPage(postRequest(tokenForm(memberTokens.approve))));
    expect(text(viaMember)).toBe(renderResultPage('approved', (await svc.getRequest(memberFirst, SYSTEM))!));
    for (const request of [getRequest(memberTokens.approve), postRequest(tokenForm(memberTokens.approve))]) {
      expect(text(await snapshot(await app!.fetch(request))), request.method).toBe(renderResultPage('consumed'));
    }

    expect(await decisionsOf(mountFirst)).toHaveLength(1);
    expect(await decisionsOf(memberFirst)).toHaveLength(1);
  });
});

describe('[#22578] the composition — one mount where a raw app exists, the member everywhere', () => {
  it('with a raw app: the pages are mounted once (GET + POST), and the member is on the started service', async () => {
    const { app, svc, plugin } = await bootStack({ rawApp: true });
    const routes = app!.routes.filter((r) => r.path === ACT_PATH).map((r) => r.method).sort();
    expect(routes).toEqual(['GET', 'POST']);
    expect(typeof svc.handleActionPage).toBe('function');
    expect(plugin.infos.filter((line) => line.includes(ACT_PATH))).toHaveLength(1);
    expect(plugin.infos.filter((line) => line.includes('/approvals/act domain'))).toEqual([]);
  });

  it('with no raw app: nothing is mounted, the absence is logged once, and the member is on the started service', async () => {
    const { svc, plugin } = await bootStack({ rawApp: false });
    expect(typeof svc.handleActionPage).toBe('function');
    expect(plugin.infos.filter((line) => line.includes(ACT_PATH))).toEqual([]);
    expect(plugin.infos.filter((line) => line.includes('/approvals/act domain'))).toHaveLength(1);
  });
});

describe('the reject link asks for a reason — a blank one is refused on the page, and the link stays live', () => {
  it('the reject confirm page carries a required reason field; the approve page does not', async () => {
    const { svc, openRequest } = await bootStack({ rawApp: false });
    const { approve, reject } = await svc.issueActionTokens(await openRequest(), APPROVER);
    const rejectPage = text(await snapshot(await svc.handleActionPage(getRequest(reject))));
    const approvePage = text(await snapshot(await svc.handleActionPage(getRequest(approve))));
    expect(rejectPage).toContain('<textarea id="comment" name="comment" required>');
    expect(approvePage).not.toContain('name="comment"');
    // Neither page shows the refusal until a blank reason came back.
    expect([rejectPage, approvePage].filter((page) => page.includes(REJECT_REASON_REQUIRED_COPY))).toEqual([]);
  });

  it('a reject posted with no reason, or a blank one, is answered the confirm page again with 400 — nothing decided, nothing consumed', async () => {
    const { svc, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { reject } = await svc.issueActionTokens(requestId, APPROVER);
    const row = (await svc.getRequest(requestId, SYSTEM))!;
    const refusal = renderConfirmPage({
      request: row, action: 'reject', approverName: undefined, token: reject, actPath: ACT_PATH, refusal: 'reason_required',
    });
    expect(refusal).toContain(REJECT_REASON_REQUIRED_COPY);

    for (const body of [tokenForm(reject), rejectForm(reject, ''), rejectForm(reject, '  \n  ')]) {
      const page = await snapshot(await svc.handleActionPage(postRequest(body)));
      expect(page.status, body).toBe(400);
      expect(page.headers).toEqual([['content-type', 'text/html; charset=utf-8']]);
      expect(text(page), body).toBe(refusal);
    }
    expect(await statusOf(requestId)).toBe('pending');
    expect(await decisionsOf(requestId)).toEqual([]);

    // The link was never consumed: the same token decides once a reason comes with it.
    const decided = await snapshot(await svc.handleActionPage(postRequest(rejectForm(reject, 'Overlaps the audit week.'))));
    expect(decided.status).toBe(200);
    expect(text(decided)).toBe(renderResultPage('rejected', (await svc.getRequest(requestId, SYSTEM))!));
    expect(await decisionsOf(requestId)).toEqual([
      expect.objectContaining({ action: 'reject', actor_id: APPROVER, comment: 'Overlaps the audit week.' }),
    ]);
  });

  it('parity: both doors answer a blank reason with the same 400 page, and both record a typed one', async () => {
    const { app, svc, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: true });
    const viaMember = await openRequest('Twin leave');
    const viaMount = await openRequest('Twin leave');
    const memberTokens = await svc.issueActionTokens(viaMember, APPROVER);
    const mountTokens = await svc.issueActionTokens(viaMount, APPROVER);

    // A blank reason consumes nothing, so ONE token asks both doors the same question.
    for (const body of [tokenForm(memberTokens.reject), rejectForm(memberTokens.reject, ' ')]) {
      const member = await snapshot(await svc.handleActionPage(postRequest(body)));
      const mount = await snapshot(await app!.fetch(postRequest(body)));
      expect(mount.status).toBe(400);
      expect(member, body).toEqual(mount);
    }
    // A repeated field: the LAST reason is the one both doors read.
    const lastBlank = `${rejectForm(memberTokens.reject, 'first')}&comment=`;
    const member = await snapshot(await svc.handleActionPage(postRequest(lastBlank)));
    expect(member).toEqual(await snapshot(await app!.fetch(postRequest(lastBlank))));
    expect(member.status).toBe(400);
    expect(await statusOf(viaMember)).toBe('pending');

    await svc.handleActionPage(postRequest(rejectForm(memberTokens.reject, 'Member door reason.')));
    const viaMountPage = await snapshot(await app!.fetch(postRequest(rejectForm(mountTokens.reject, 'Mount door reason.'))));
    expect(viaMountPage.status).toBe(200);
    expect(await decisionsOf(viaMember)).toEqual([expect.objectContaining({ action: 'reject', comment: 'Member door reason.' })]);
    expect(await decisionsOf(viaMount)).toEqual([expect.objectContaining({ action: 'reject', comment: 'Mount door reason.' })]);
  });
});

describe('an approve link on a step whose decision outputs are required — told on the page, and the link stays live', () => {
  const step = { decisionOutputs: [{ key: 'next_reviewer', type: 'user', required: true }, 'note'] };

  it('GET and POST answer the same page with 200 — nothing decided, nothing consumed — through both doors', async () => {
    const { app, svc, objectql, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: true });
    const requestId = await openRequest('Annual leave', step);
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);
    const page = renderResultPage('outputs_required', (await svc.getRequest(requestId, SYSTEM))!);

    for (const request of [() => getRequest(approve), () => postRequest(tokenForm(approve))]) {
      const member = await snapshot(await svc.handleActionPage(request()));
      expect(member.status).toBe(200);
      expect(member.headers).toEqual([['content-type', 'text/html; charset=utf-8']]);
      expect(text(member)).toBe(page);
      expect(await snapshot(await app!.fetch(request()))).toEqual(member);
    }
    // The page offers no Approve button that could only be refused.
    expect(page).not.toContain('<form');
    expect(await statusOf(requestId)).toBe('pending');
    expect(await decisionsOf(requestId)).toEqual([]);
    const tokens: any[] = await objectql.find('sys_approval_token', { where: { request_id: requestId }, context: SYSTEM });
    expect(tokens.map((t) => t.consumed_at ?? null)).toEqual([null, null]);
  });

  it('the reject link on that step still decides, as does an approve link where no output is required', async () => {
    const { svc, openRequest, statusOf } = await bootStack({ rawApp: false });
    const rejected = await openRequest('Annual leave', step);
    const approved = await openRequest('Annual leave', { decisionOutputs: ['note'] });
    const { reject } = await svc.issueActionTokens(rejected, APPROVER);
    const { approve } = await svc.issueActionTokens(approved, APPROVER);
    await svc.handleActionPage(postRequest(rejectForm(reject)));
    await svc.handleActionPage(postRequest(tokenForm(approve)));
    expect([await statusOf(rejected), await statusOf(approved)]).toEqual(['rejected', 'approved']);
  });
});

describe('a link is spent by a decision and by nothing else', () => {
  const consumedOf = async (objectql: ObjectQL, requestId: string) =>
    ((await objectql.find('sys_approval_token', { where: { request_id: requestId }, context: SYSTEM })) as any[])
      .map((t) => t.consumed_at ?? null);

  it('the same link clicked twice, and twice at once through the two doors: one decision, the other told "already used"', async () => {
    const { app, svc, host, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: true });
    const once = await openRequest();
    const atOnce = await openRequest();
    const first = await svc.issueActionTokens(once, APPROVER);
    const second = await svc.issueActionTokens(atOnce, APPROVER);
    const used = renderResultPage('consumed');

    await svc.handleActionPage(postRequest(tokenForm(first.approve)));
    expect(text(await snapshot(await svc.handleActionPage(postRequest(tokenForm(first.approve)))))).toBe(used);

    const pages = await Promise.all([
      svc.handleActionPage(postRequest(tokenForm(second.approve))),
      app!.fetch(postRequest(tokenForm(second.approve))),
      svc.handleActionPage(postRequest(tokenForm(second.approve))),
    ].map(async (answer) => snapshot(await answer)));
    const approved = renderResultPage('approved', (await svc.getRequest(atOnce, SYSTEM))!);
    expect(pages.map((p) => p.status)).toEqual([200, 200, 200]);
    expect(pages.map(text).sort()).toEqual([approved, used, used].sort());

    for (const requestId of [once, atOnce]) {
      expect(await statusOf(requestId)).toBe('approved');
      expect(await decisionsOf(requestId)).toHaveLength(1);
    }
    expect(host.resumed).toHaveLength(2);
  });

  it('a decision the step refuses is told on the page: the request still waits, and the link is given back', async () => {
    const { app, svc, objectql, openRequest, statusOf, decisionsOf } = await bootStack({ rawApp: true });
    const requestId = await openRequest();
    // The approver comes to be the request's own submitter, on a step that excludes one.
    const row: any = (await objectql.find('sys_approval_request', { where: { id: requestId }, context: SYSTEM }))[0];
    await objectql.update('sys_approval_request', {
      id: requestId, submitter_id: APPROVER,
      node_config_json: JSON.stringify({ ...JSON.parse(row.node_config_json), excludeSubmitter: true }),
    }, { context: SYSTEM });
    const { approve, reject } = await svc.issueActionTokens(requestId, APPROVER);
    const page = renderResultPage('refused', (await svc.getRequest(requestId, SYSTEM))!);

    const warn = vi.spyOn((svc as any).logger, 'warn').mockImplementation(() => {});
    const member = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    expect(member.status).toBe(200);
    expect(text(member)).toBe(page);
    expect(await snapshot(await app!.fetch(postRequest(tokenForm(approve))))).toEqual(member);
    expect(await statusOf(requestId)).toBe('pending');
    expect(await decisionsOf(requestId)).toEqual([]);
    expect(await consumedOf(objectql, requestId)).toEqual([null, null]);
    // The page gives no reason, so the log does: once per refused click, and never the token.
    const refusals = warn.mock.calls.filter(([message]) => String(message).includes('through an approval link was refused'));
    expect(refusals.map(([, meta]) => meta)).toEqual([1, 2].map(() => (
      { request: requestId, action: 'approve', refusal: expect.stringMatching(/^FORBIDDEN\b/) })));
    expect(JSON.stringify(refusals)).not.toContain(approve);
    // The other link still decides: a rejection approves nothing.
    await svc.handleActionPage(postRequest(rejectForm(reject)));
    expect(await statusOf(requestId)).toBe('rejected');
  });

  it('a fault before the decision is thrown, and the link works once the fault is gone', async () => {
    const { svc, objectql, openRequest, statusOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);
    vi.spyOn(svc, 'decide').mockRejectedValueOnce(new Error('the database went away'));
    await expect(svc.handleActionPage(postRequest(tokenForm(approve)))).rejects.toThrow('the database went away');
    expect(await consumedOf(objectql, requestId)).toEqual([null, null]);
    await svc.handleActionPage(postRequest(tokenForm(approve)));
    expect(await statusOf(requestId)).toBe('approved');
  });

  it('a decision that was recorded but whose run did not resume is thrown, and its link stays spent', async () => {
    const { svc, objectql, openRequest, statusOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);
    const decide = svc.decide.bind(svc);
    vi.spyOn(svc, 'decide').mockImplementationOnce(async (...args) => {
      await decide(...args);
      throw new Error('RESUME_FAILED: the run is stranded');
    });
    await expect(svc.handleActionPage(postRequest(tokenForm(approve)))).rejects.toThrow('RESUME_FAILED');
    expect(await statusOf(requestId)).toBe('approved');
    expect((await consumedOf(objectql, requestId)).filter(Boolean)).toHaveLength(1);
  });

  it('decided through another door between the check and the decision: told "already decided"', async () => {
    const { svc, openRequest, statusOf } = await bootStack({ rawApp: false });
    const requestId = await openRequest();
    const { approve } = await svc.issueActionTokens(requestId, APPROVER);
    const decide = svc.decide.bind(svc);
    vi.spyOn(svc, 'decide').mockImplementationOnce(async (...args) => {
      await svc.decideNode(requestId, { decision: 'reject', actorId: APPROVER, comment: 'No.' }, SYSTEM);
      return decide(...args);
    });
    const page = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    expect(page.status).toBe(200);
    expect(text(page)).toBe(renderResultPage('not_pending', (await svc.getRequest(requestId, SYSTEM))!));
    expect(await statusOf(requestId)).toBe('rejected');
  });
});

describe('[#42846] the confirm page names the approver, and shows no id and no address', () => {
  /** A directory where each account has the name given, and an address. */
  async function withAccounts(objectql: ObjectQL, names: Record<string, string | null>) {
    const text = (name: string) => ({ name, label: name, type: 'text' });
    objectql.registry.registerObject(
      { name: 'sys_user', label: 'User', fields: { name: text('name'), email: text('email') } } as any,
      'approvals-test', 'approvals-test',
    );
    await (objectql as any).syncSchemas();
    for (const [id, name] of Object.entries(names)) {
      await objectql.insert('sys_user', { id, name, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }
  }

  /** Every confirm page of one request: both links opened, and a reject sent with no reason, at both doors. */
  async function confirmPages(stack: Awaited<ReturnType<typeof bootStack>>, requestId: string) {
    const { approve, reject } = await stack.svc.issueActionTokens(requestId, APPROVER);
    const pages: string[] = [];
    for (const request of [() => getRequest(approve), () => getRequest(reject), () => postRequest(rejectForm(reject, ' '))]) {
      const member = await snapshot(await stack.svc.handleActionPage(request()));
      expect(await snapshot(await stack.app!.fetch(request()))).toEqual(member);
      pages.push(text(member));
    }
    return pages;
  }

  it('shows the names of the approver and the requester, escaped, on every confirm page', async () => {
    const stack = await bootStack({ rawApp: true });
    await withAccounts(stack.objectql, { [APPROVER]: 'Ann <Lee>', u_submitter: 'Bo Chen' });
    const pages = await confirmPages(stack, await stack.openRequest());
    for (const page of pages) {
      expect(page).toContain('<b>Ann &lt;Lee&gt;</b>');
      expect(page).toContain('<b>Bo Chen</b>');
      expect(page).not.toMatch(/u_approver|u_submitter|@example\.com/);
    }
  });

  it('an account with no name is told in words, never by its id or its address', async () => {
    const stack = await bootStack({ rawApp: true });
    await withAccounts(stack.objectql, { [APPROVER]: null, u_submitter: null });
    const pages = await confirmPages(stack, await stack.openRequest());
    for (const page of pages) {
      expect(page).toContain(`<b>${UNNAMED_APPROVER_COPY}</b>`);
      expect(page).not.toMatch(/u_approver|u_submitter|@example\.com/);
    }
  });

  it('a spent link names no approver', async () => {
    const { svc, objectql, openRequest } = await bootStack({ rawApp: false });
    await withAccounts(objectql, { [APPROVER]: 'Ann Lee', u_submitter: 'Bo Chen' });
    const { approve } = await svc.issueActionTokens(await openRequest(), APPROVER);
    const decided = await snapshot(await svc.handleActionPage(postRequest(tokenForm(approve))));
    const spent = await snapshot(await svc.handleActionPage(getRequest(approve)));
    expect(text(spent)).toBe(renderResultPage('consumed'));
    for (const page of [decided, spent]) expect(text(page)).not.toContain('Ann Lee');
  });
});
