// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44110, #44111] A package's own published email template, dashboard or report
// holds its name beside a package that ships that name in code (ADR-0150 D1),
// at the doors a deployment reaches.
//
// The showcase ships the items in code. `app.tpldesk`, a package that has
// nothing to do with it, publishes its own under the same names through the
// metadata door.
//
// ## What is pinned
//
//   - `GET /meta/TYPE` lists both, each under its package, and `?package=`
//     reads each; the read naming no package stays refused 409, both named;
//   - `POST /email/render` renders the template of the package it names, and is
//     refused 409 with none, before and after the own template is edited; once
//     that is deleted, the shipped one answers again;
//   - a flow the showcase ships sends the showcase's template and a flow stored
//     in the desk package sends the desk's, on the delivery that renders them;
//   - every mail the platform itself sends still goes out where a package
//     publishes a template of that mail's name. The invitation, the password
//     reset and the notice after it are really sent, by the doors that send
//     them; each of the built-in templates is rendered as the platform asks for
//     it, naming no package;
//   - an approval request, which the platform words from its own notification
//     texts, reads the same where two packages publish a template of its topic;
//   - the showcase's flow, customized in the showcase's `.custom` package, still
//     sends the showcase's template: the customization names its package;
//   - a flow stored with no package: over the shipped flow it is not served, so
//     the shipped one runs and names its package; on its own it has no package to
//     name, and its message is refused naming both holders.
//
// The matrix of registration orders, restarts, languages and disabled packages
// is `plugin-email`'s `own-item-beside-a-shipped-name-44110.integration.test.ts`.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import showcaseStack from '@objectstack/example-showcase';
import { type VerifyStack } from '@objectstack/verify';
import { PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE } from '@objectstack/core';
import { bootShowcase } from './showcase-boot.js';

const SHOWCASE = 'com.example.showcase';
const DESK = 'app.tpldesk';
const SECOND = 'app.tplsecond';
const TPL = 'showcase_task_done_email';
const SHIPPED_FLOW = 'showcase_tell_44110';
const DESK_FLOW = 'tpldesk_tell';
const LOOSE_FLOW = 'loose_tell_44110';
const APPROVAL_FLOW = 'tpldesk_approve';
const SYS = { isSystem: true } as const;
type Row = Record<string, any>;

/** An input-driven flow whose one step notifies with the template. */
const tell = (name: string): Row => ({
  name, label: name, type: 'autolaunched', status: 'active',
  variables: [{ name: 'to', type: 'text', isInput: true, isOutput: false }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'tell', type: 'notify', label: 'Tell', config: { recipients: [{ dialect: 'cel', source: 'to' }], channels: ['inbox'], template: TPL, templateData: { title: 'T' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'tell' }, { id: 'e2', source: 'tell', target: 'end' }],
});

/** A flow that asks `approver` to approve the task it runs on. */
const approve = (name: string, approver: string): Row => ({
  name, label: name, type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'showcase_task' } },
    { id: 'ask', type: 'approval', label: 'Ask', config: { approvers: [{ type: 'user', value: approver }], behavior: 'first_response' } },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' },
    { id: 'e2', source: 'ask', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'ask', target: 'rejected', label: 'reject' },
  ],
});

const deskTemplate = (name: string, subject: string): Row => ({
  name, label: 'Desk', locale: 'en-US', subject, bodyHtml: '<p>Desk</p>', active: true,
});

/**
 * What the desk's own dashboard and report read. The desk does not declare the
 * showcase, so it is refused the showcase's datasets (#48246).
 */
const DESK_DATASET: Row = {
  name: 'tpldesk_users', label: 'Users', object: 'sys_user',
  dimensions: [{ name: 'email', label: 'Email', field: 'email', type: 'string' }],
  measures: [{ name: 'user_count', label: 'Users', aggregate: 'count' }],
};
const DESK_BINDING: Record<string, Row> = {
  dashboard: { widgets: [{ id: 'users', type: 'metric', title: 'Users', dataset: DESK_DATASET.name, values: ['user_count'] }] },
  report: { dataset: DESK_DATASET.name, rows: ['email'], values: ['user_count'] },
};

describe("a package's own item beside one the showcase ships under its name (#44110)", () => {
  let stack: VerifyStack;
  let protocol: any;
  let ql: any;
  let automation: any;
  let email: any;
  let admin: string;
  let adminId: string;

  const publish = (type: string, item: Row, packageId = DESK) =>
    protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'publish' });
  const http = async (method: string, path: string, body?: unknown, token: string | undefined = admin) => {
    const res = token
      ? await stack.apiAs(token, method as any, path, body as any)
      : await stack.api(path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json = (await res.json().catch(() => undefined)) as any;
    return { status: res.status, data: json?.data ?? json, code: json?.error?.code ?? json?.code, message: JSON.stringify(json?.error ?? '') };
  };
  const refusedNamingBoth = (answer: { status: number; code?: string; message: string }) => {
    expect([answer.status, answer.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    expect(answer.message).toContain(DESK);
    expect(answer.message).toContain(SHOWCASE);
  };

  beforeAll(async () => {
    const config = showcaseStack as Row;
    stack = await bootShowcase({}, { ...config, flows: [...(config.flows ?? []), tell(SHIPPED_FLOW)] });
    admin = await stack.signIn();
    protocol = await stack.kernel.getServiceAsync<any>('protocol');
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    automation = await stack.kernel.getServiceAsync<any>('automation');
    email = await stack.kernel.getServiceAsync<any>('email');
    const me = (await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json()) as any;
    adminId = String(me?.user?.id ?? '');
    expect(adminId, 'the session names no user').not.toBe('');
    await protocol.installPackage({ manifest: { id: DESK, name: 'Desk', version: '0.1.0', type: 'app', namespace: 'tpldesk' } });
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); }, 60_000);

  describe('mail', () => {
    const deliveries = async () => (await ql.find('sys_notification_delivery', { where: {}, context: SYS })) as Row[];
    /** Run `flow` and wait for its one delivery to settle: its row, and the title the recipient sees. */
    const deliver = async (flow: string) => {
      const before = new Set((await deliveries()).map((row) => row.id));
      const run = await automation.execute(flow, { userId: adminId, params: { to: adminId } });
      expect(run.success, JSON.stringify(run)).toBe(true);
      const row = await vi.waitFor(async () => {
        const made = (await deliveries()).filter((r) => !before.has(r.id));
        expect(made).toHaveLength(1);
        expect(['success', 'dead', 'failed'], JSON.stringify(made[0])).toContain(made[0].status);
        return made[0];
      }, { timeout: 20_000, interval: 100 });
      const inbox = (await ql.find('sys_inbox_message', { where: { notification_id: row.notification_id }, context: SYS })) as Row[];
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      return { status: row.status, title: inbox[0]?.title, caller: payload?.templateCallerPackageId, error: String(row.error ?? '') };
    };
    const render = (packageId?: string) => http('POST', '/email/render', {
      template: TPL, data: { title: 'T' }, locale: 'en-US', ...(packageId ? { package: packageId } : {}),
    });
    const SHOWCASE_SUBJECT = '✅ Task done: T';

    it("each package's flow sends its own package's template", async () => {
      expect(await deliver(SHIPPED_FLOW)).toMatchObject({ status: 'success', title: SHOWCASE_SUBJECT });
      await publish('flow', tell(DESK_FLOW));
      await publish('email_template', deskTemplate(TPL, 'Desk: {{ title }}'));

      expect(await deliver(SHIPPED_FLOW)).toMatchObject({ status: 'success', title: SHOWCASE_SUBJECT, caller: SHOWCASE });
      expect(await deliver(DESK_FLOW)).toMatchObject({ status: 'success', title: 'Desk: T', caller: DESK });
    }, 120_000);

    it('the render door answers each package its own, and is refused 409 naming both with none', async () => {
      expect((await render(DESK)).data?.subject).toBe('Desk: T');
      expect((await render(SHOWCASE)).data?.subject).toBe(SHOWCASE_SUBJECT);
      refusedNamingBoth(await render());
    }, 60_000);

    it("the shipped flow customized in the showcase's `.custom` package still sends the showcase's template", async () => {
      const pair = `${SHOWCASE}.custom`;
      await protocol.installPackage({ manifest: { id: pair, name: 'Showcase custom', version: '0.1.0', type: 'app', namespace: 'showcase_custom', dependencies: { [SHOWCASE]: '^0.1.0' } } });
      await publish('flow', { ...tell(SHIPPED_FLOW), label: 'Customized', overrides: { package: SHOWCASE, basedOn: '0.1.0' } }, pair);
      await vi.waitFor(async () => expect((await automation.getFlow(SHIPPED_FLOW))?.label).toBe('Customized'), { timeout: 15_000 });
      expect(await deliver(SHIPPED_FLOW)).toMatchObject({ status: 'success', title: SHOWCASE_SUBJECT, caller: pair });
      await protocol.deleteMetaItem({ type: 'flow', name: SHIPPED_FLOW, packageId: pair });
    }, 60_000);

    it('a flow stored with no package: over the shipped flow it is not served, on its own it is refused naming both', async () => {
      const store = (item: Row) => ql.insert('sys_metadata', {
        type: 'flow', name: item.name, package_id: null, state: 'active', version: 1, metadata: JSON.stringify(item),
      }, { context: SYS });
      const reload = async (name: string) => {
        await protocol.loadMetaFromDb();
        await (stack.kernel as any).context.trigger('metadata:reloaded', { changed: [`flow/${name}`] });
      };
      const over = await store({ ...tell(SHIPPED_FLOW), label: 'Stored with no package' });
      await reload(SHIPPED_FLOW);
      await vi.waitFor(async () => expect((await automation.getFlow(SHIPPED_FLOW))?.label).toBe(SHIPPED_FLOW), { timeout: 15_000 });
      expect(await deliver(SHIPPED_FLOW)).toMatchObject({ status: 'success', title: SHOWCASE_SUBJECT, caller: SHOWCASE });
      await ql.delete('sys_metadata', { where: { id: over.id }, context: SYS });

      // The save door takes no new flow without a package (ADR-0070): this one is from an earlier version.
      await store(tell(LOOSE_FLOW));
      await reload(LOOSE_FLOW);
      await vi.waitFor(async () => expect((await automation.getFlow(LOOSE_FLOW))?.label).toBe(LOOSE_FLOW), { timeout: 15_000 });
      const before = new Set((await deliveries()).map((row) => row.id));
      expect((await automation.execute(LOOSE_FLOW, { userId: adminId, params: { to: adminId } })).success).toBe(true);
      const row = await vi.waitFor(async () => {
        const made = (await deliveries()).filter((r) => !before.has(r.id) && r.error);
        expect(made).toHaveLength(1);
        return made[0];
      }, { timeout: 20_000, interval: 100 });
      expect(row.status).not.toBe('success');
      expect(row.error).toContain(DESK);
      expect(row.error).toContain(SHOWCASE);
      await protocol.deleteMetaItem({ type: 'flow', name: LOOSE_FLOW });
    }, 60_000);

    it('an edit of the own template changes it alone, and its delete leaves the shipped one to every send', async () => {
      await publish('email_template', deskTemplate(TPL, 'Desk 2: {{ title }}'));
      expect((await render(DESK)).data?.subject).toBe('Desk 2: T');
      expect((await render(SHOWCASE)).data?.subject).toBe(SHOWCASE_SUBJECT);
      refusedNamingBoth(await render());

      expect((await http('DELETE', `/meta/email_template/${TPL}?package=${DESK}`)).status).toBe(200);
      expect((await render()).data?.subject).toBe(SHOWCASE_SUBJECT);
      expect(await deliver(SHIPPED_FLOW)).toMatchObject({ status: 'success', title: SHOWCASE_SUBJECT });
    }, 120_000);
  });

  it.each(['dashboard', 'report', 'email_template'])('%s: the list has both, and each package reads its own', async (type) => {
    const named = (answer: { data?: any }, name: string) => ((answer.data?.items ?? []) as Row[])
      .filter((item) => item.name === name).map((item) => `${item.label} of ${item._packageId}`).sort();
    const listed = await http('GET', `/meta/${type}`);
    const shipped = ((listed.data?.items ?? []) as Row[]).find((item) => item._packageId === SHOWCASE)!;
    expect(shipped, `the showcase ships no ${type}`).toBeDefined();
    const authored = Object.fromEntries(Object.entries(shipped).filter(([key]) => !key.startsWith('_')));
    if (type !== 'email_template') await publish('dataset', DESK_DATASET);
    await publish(type, { ...authored, ...DESK_BINDING[type], name: shipped.name, label: 'Desk' });

    const own = `Desk of ${DESK}`;
    const theirs = `${shipped.label} of ${SHOWCASE}`;
    expect(named(await http('GET', `/meta/${type}`), shipped.name)).toEqual([own, theirs].sort());
    expect(named(await http('GET', `/meta/${type}?package=${DESK}`), shipped.name)).toEqual([own]);
    expect(named(await http('GET', `/meta/${type}?package=${SHOWCASE}`), shipped.name)).toEqual([theirs]);
    const read = async (packageId: string) => {
      const { status, data } = await http('GET', `/meta/${type}/${shipped.name}?package=${packageId}`);
      return [status, data?.item?.label, data?.item?._packageId];
    };
    expect(await read(DESK)).toEqual([200, 'Desk', DESK]);
    expect(await read(SHOWCASE)).toEqual([200, shipped.label, SHOWCASE]);
    refusedNamingBoth(await http('GET', `/meta/${type}/${shipped.name}`));
    refusedNamingBoth(await http('GET', `/meta/${type}/${shipped.name}/layers`));
  }, 60_000);

  describe("the platform's own mail beside a package's template of its name", () => {
    const NAMES = [...(PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE as Record<string, Iterable<string>>).email_template].sort();
    const FIRST = 'Passw0rd!44110';
    const mails = async () => [
      ...await ql.find('sys_identity_email', { where: {}, limit: 500, context: SYS }),
      ...await ql.find('sys_email', { where: {}, limit: 500, context: SYS }),
    ] as Row[];
    /** Every value a template declares, so its render shows the whole mail. */
    const dataFor = (variables: Row[]): Row => {
      const data: Row = {};
      for (const { name, type } of variables) {
        const path = String(name).split('.');
        let at = data;
        for (const key of path.slice(0, -1)) at = (at[key] ??= {});
        at[path.at(-1)!] = type === 'number' ? 3 : type === 'boolean' ? true : type === 'date' ? '2026-12-24T00:00:00.000Z' : `https://acme.test/${name}`;
      }
      return data;
    };
    const declared = new Map<string, Row[]>();
    /** What the platform gets for each of its mails: it names no package. */
    const rendered = async () => Object.fromEntries(await Promise.all(NAMES.map(async (name) =>
      [name, (await email.renderTemplate({ template: name, data: dataFor(declared.get(name)!) })).subject])));

    it('every one of them renders and is sent as before', async () => {
      expect(NAMES.length).toBeGreaterThan(5);
      for (const name of NAMES) declared.set(name, (ql.registry.getItem('email_template', name)?.variables ?? []) as Row[]);
      const before = await rendered();
      for (const name of NAMES) await publish('email_template', deskTemplate(name, `Desk ${name}`));
      expect(await rendered()).toEqual(before);

      // The mails a visitor and an administrator trigger, at their own doors.
      const sent: string[] = [];
      const send = email.sendTemplate.bind(email);
      const spy = vi.spyOn(email, 'sendTemplate').mockImplementation(async (input: any) => {
        const answer = await send(input).catch((error: any) => ({ status: `${error?.status} ${error?.code}` }));
        sent.push(`${input.template} ${input.callerPackageId ?? 'no package'} ${answer.status}`);
        return answer;
      });
      try {
        const address = 'lin@acme.test';
        await stack.signUp(address, FIRST, 'Lin');
        expect((await http('POST', '/auth/organization/invite-member', { email: 'new@acme.test', role: 'member' })).status).toBe(200);
        expect((await http('POST', '/auth/request-password-reset', { email: address, redirectTo: '/reset-password' }, '')).status).toBe(200);
        const link = await vi.waitFor(async () => {
          const found = (await mails()).map((m) => /\/reset-password\/([A-Za-z0-9_-]+)/.exec(String(m.body_text ?? ''))?.[1]).find(Boolean);
          expect(found !== undefined, 'the reset mail carries a link').toBe(true);
          return found;
        }, { timeout: 15_000 });
        expect((await http('POST', '/auth/reset-password', { token: link, newPassword: `${FIRST}c` }, '')).status).toBe(200);
        await vi.waitFor(() => expect([...sent].sort()).toEqual([
          'auth.invitation no package logged',
          'auth.password_reset no package logged',
          'auth.password_reset_notice no package logged',
        ]), { timeout: 15_000 });
      } finally {
        spy.mockRestore();
      }
      expect((await mails()).filter((m) => String(m.subject).startsWith('Desk '))).toEqual([]);
    }, 120_000);

    it('an approval request reads as before where two packages publish a template of its topic', async () => {
      const TOPIC = 'approval.requested';
      const approver = 'approver-44110@acme.test';
      await stack.signUp(approver, FIRST, 'Approver');
      await publish('flow', approve(APPROVAL_FLOW, approver));
      const [project] = (await ql.find('showcase_project', { where: {}, limit: 1, context: SYS })) as Row[];
      /** What the approver is told about a new task of the name `Ship it`. */
      const asked = async () => {
        const known = new Set(((await ql.find('sys_notification', { where: { topic: TOPIC }, context: SYS })) as Row[]).map((n) => n.id));
        const task = await ql.insert('showcase_task', { title: 'Ship it', project: project.id }, { context: SYS });
        const run = await automation.execute(APPROVAL_FLOW, { userId: adminId, object: 'showcase_task', record: task });
        expect(run.error, JSON.stringify(run)).toBeUndefined();
        return vi.waitFor(async () => {
          const inbox = ((await ql.find('sys_inbox_message', { where: { topic: TOPIC }, context: SYS })) as Row[]).filter((m) => !known.has(m.notification_id));
          expect(inbox).toHaveLength(1);
          return { title: inbox[0].title, body: inbox[0].body_md };
        }, { timeout: 20_000, interval: 100 });
      };
      const before = await asked();
      expect(before.title).not.toBe('');
      await protocol.installPackage({ manifest: { id: SECOND, name: 'Second', version: '0.1.0', type: 'app', namespace: 'second' } });
      for (const packageId of [DESK, SECOND]) await publish('email_template', deskTemplate(TOPIC, `Desk ${TOPIC}`), packageId);
      expect(await asked()).toEqual(before);
    }, 120_000);
  });
});
