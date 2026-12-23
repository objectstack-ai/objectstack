// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0150 D3] A flow STORED in a Studio package sends its own package's email
// template, also while a copy of the package holds the same template name.
//
// "Duplicate package" gives the copied flow a new name and keeps the template's,
// so from then on two writable packages hold one template name. Each package's
// flow means its own. Measured on the real composition: the packages, the flow
// and the template are saved through the protocol, the copy is made by
// `duplicatePackage`, and the template is rendered by the delivery of the
// notification the flow's `notify` step emits.
//
// ## What is pinned
//
//   - the original's flow and the copy's flow each deliver their own package's
//     template (the two subjects differ, so the inbox row says which was sent);
//   - a notification emitted BEFORE the copy exists carries its package, so a
//     delivery made after the copy still renders the original's template;
//   - CONTROL: a stored flow naming a template only another package holds,
//     outside its declared dependencies, records no package and still sends it;
//   - CONTROL: a send that names no package stays refused for the name two
//     packages hold (409, both named). That is what `POST /email/render`
//     answers when no `package` is sent, and with one it renders that package's,
//     a pending draft of a name another package publishes included.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SRC = 'app.tplsrc';
const COPY = 'app.tplcopy';
const FLOW = 'tplsrc_tell';
const COPY_FLOW = 'tplcopy_tell';
const BORROWS = 'tplsrc_borrows';
const TPL = 'ticket_done_mail';
/** The template the showcase ships, a package `SRC` does not depend on. */
const SHOWCASE_TPL = 'showcase_task_done_email';
const SYS = { isSystem: true } as const;

describe('a stored flow sends its own package\'s email template beside a copy of the package', () => {
  let stack: VerifyStack;
  let protocol: any;
  let ql: any;
  let automation: any;
  let admin: string;
  let adminId: string;

  const template = (subject: string) => ({
    name: TPL, label: 'Ticket done', locale: 'en-US', subject, bodyHtml: `<p>${subject}</p>`, active: true,
  });
  const tellFlow = (name: string, tpl: string, templateData?: Record<string, unknown>) => ({
    name, label: name, type: 'autolaunched', status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'tell', type: 'notify', label: 'Tell', config: { recipients: [adminId], channels: ['inbox'], template: tpl, ...(templateData ? { templateData } : {}) } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'tell' }, { id: 'e2', source: 'tell', target: 'end' }],
  });
  const publish = (type: string, item: { name: string }, packageId: string) =>
    protocol.saveMetaItem({ type, name: item.name, item, packageId, mode: 'publish' });
  const deliveries = async () => (await ql.find('sys_notification_delivery', { where: {}, context: SYS })) as any[];
  /** Run `flow` and wait for the delivery it emitted to settle: its row, and the inbox row's title. */
  const deliver = async (flow: string) => {
    const before = new Set((await deliveries()).map((row) => row.id));
    const run = await automation.execute(flow, { userId: adminId });
    expect(run.success, JSON.stringify(run)).toBe(true);
    const row = await vi.waitFor(async () => {
      const made = (await deliveries()).filter((r) => !before.has(r.id));
      expect(made).toHaveLength(1);
      expect(['success', 'dead', 'failed'], JSON.stringify(made[0])).toContain(made[0].status);
      return made[0];
    }, { timeout: 20_000, interval: 100 });
    const inbox = (await ql.find('sys_inbox_message', { where: { notification_id: row.notification_id }, context: SYS })) as any[];
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    return { status: row.status, error: String(row.error ?? ''), title: inbox[0]?.title, caller: payload?.templateCallerPackageId };
  };
  const render = async (body: Record<string, unknown>) => {
    const res = await stack.apiAs(admin, 'POST', '/email/render', body);
    const json = (await res.json()) as any;
    return { status: res.status, subject: json?.data?.subject, code: json?.error?.code, message: String(json?.error?.message ?? '') };
  };

  beforeAll(async () => {
    stack = await bootShowcase();
    admin = await stack.signIn();
    protocol = await stack.kernel.getServiceAsync<any>('protocol');
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    automation = await stack.kernel.getServiceAsync<any>('automation');
    const me = (await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json()) as any;
    adminId = String(me?.user?.id ?? '');
    expect(adminId, 'the session names no user').not.toBe('');
    await protocol.installPackage({ manifest: { id: SRC, name: 'Template source', version: '0.1.0', type: 'app', namespace: 'tplsrc' } });
    await publish('email_template', template('Original'), SRC);
    await publish('flow', tellFlow(FLOW, TPL), SRC);
    await publish('flow', tellFlow(BORROWS, SHOWCASE_TPL, { title: 'T' }), SRC);
  }, 120_000);

  afterAll(async () => { await stack?.stop?.(); }, 60_000);

  it('each package\'s flow delivers its own template, before and after the copy is made', async () => {
    const early = await deliver(FLOW);
    expect(early).toMatchObject({ status: 'success', title: 'Original', caller: SRC });

    const made = await protocol.duplicatePackage({ sourcePackageId: SRC, targetPackageId: COPY, targetNamespace: 'tplcopy' });
    expect(made.failed, JSON.stringify(made.failed)).toEqual([]);
    expect(made.copied.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining([TPL, COPY_FLOW]));
    await publish('email_template', template('Copied'), COPY);

    expect(await deliver(FLOW)).toMatchObject({ status: 'success', title: 'Original', caller: SRC });
    expect(await deliver(COPY_FLOW)).toMatchObject({ status: 'success', title: 'Copied', caller: COPY });

    // The delivery emitted before the copy, rendered after it from what its row carries.
    const email = await stack.kernel.getServiceAsync<any>('email');
    expect((await email.renderTemplate({ template: TPL, callerPackageId: early.caller })).subject).toBe('Original');
  }, 120_000);

  it('CONTROL: a stored flow naming a template only another package holds records no package and still sends it', async () => {
    const sent = await deliver(BORROWS);
    expect(sent).toMatchObject({ status: 'success', title: '✅ Task done: T' });
    expect(sent.caller).toBeUndefined();
  }, 60_000);

  it('the render door: no package is refused naming both, a package renders its own', async () => {
    const bare = await render({ template: TPL });
    expect([bare.status, bare.code]).toEqual([409, 'RESOURCE_CONFLICT']);
    expect(bare.message).toContain(SRC);
    expect(bare.message).toContain(COPY);
    expect((await render({ template: TPL, package: SRC })).subject).toBe('Original');
    expect((await render({ template: TPL, package: COPY })).subject).toBe('Copied');
  }, 60_000);

  it('the render door previews a pending draft of a package beside another package\'s template of the name', async () => {
    const draft = { ...template('Draft in source'), name: SHOWCASE_TPL };
    await protocol.saveMetaItem({ type: 'email_template', name: SHOWCASE_TPL, item: draft, packageId: SRC, mode: 'draft' });
    expect((await render({ template: SHOWCASE_TPL, package: SRC, previewDrafts: true })).subject).toBe('Draft in source');
    // A send renders no draft: from that package the name is still another's.
    expect((await render({ template: SHOWCASE_TPL, package: SRC })).status).toBe(409);
  }, 60_000);
});
