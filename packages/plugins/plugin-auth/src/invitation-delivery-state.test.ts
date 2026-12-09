// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An invitation shows what became of its mail.
 *
 * invite-member answers `outcome: 'sent'` whenever the deployment's transport
 * is live, before the send's own result is known (queue mode) or whatever that
 * result was (inline mode: the vendor's callback swallows it). The send's
 * result lands on the `sys_email` row the invitation mail writes
 * (`related_object: 'sys_invitation'`, `related_id`), and before this the
 * invitation itself showed nothing: a failed send left a pending invitation
 * that looked exactly like a delivered one.
 *
 * Real stack: `ObjectQL` over `@objectstack/driver-sql` + better-sqlite3, the
 * objects from this plugin's manifest plus `sys_email`, a real `AuthManager`
 * driven through `handleRequest`. The email service writes its `sys_email`
 * row exactly as plugin-email's `EmailService` does (insert at `queued`, then
 * an update by id to `sent` / `failed` / `logged`, both under a system
 * context), so the engine hooks see the writes the product makes.
 */

import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysEmail } from '@objectstack/platform-objects/audit';
import type { PluginContext } from '@objectstack/core';
import { AuthManager } from './auth-manager.js';
import { AuthPlugin } from './auth-plugin.js';
import { authIdentityObjects } from './manifest.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
import {
  projectRefusedInvitationSend,
  registerInvitationDeliveryStateMirror,
  snapshotInvitationMails,
} from './invitation-delivery-outcome.js';
// Paid at collection, not inside a clocked case: the source reaches it through a dynamic import.
import '@objectstack/core/egress';

const BASE = 'http://localhost:3000';
const AUTH = `${BASE}/api/v1/auth`;
const SECRET = 'test-secret-at-least-32-chars-long-delivery-state';
const PASSWORD = 'S3cure!Passw0rd-delivery-state';
const SYSTEM = { context: { isSystem: true } } as never;
/** The context plugin-email's persistence writes `sys_email` under. */
const MAIL_SYSTEM_CTX = { context: { isSystem: true, roles: [], permissions: [] } } as never;
const DEFAULT_ORG = 'org_default';
const PARTNER_ORG = 'org_partner';
const OWNER = 'owner@acme.example';
const RELAY_DOWN = 'SERVICE_UNAVAILABLE: Internal server error';

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try {
      await (engines.pop() as unknown as { destroy?(): Promise<void> })?.destroy?.();
    } catch {
      /* noop */
    }
  }
});
beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/**
 * What the transport does with the next send: `sent`, `failed` (it throws, and
 * the inline delivery lands the row at `failed`), `logged` (a log-only
 * transport), or `queued` (queue mode: the row stays `queued` until a worker
 * delivers it, {@link Deployment.deliverQueued}).
 *
 * Three more are refusals, each thrown out of `sendTemplate` as plugin-email's
 * `EmailService` throws it: `no_template` and `missing_variables` are refused
 * while the template resolves and renders, BEFORE any `sys_email` row is
 * written (`resolveAndRenderTemplate`, with the service's own messages);
 * `throws_after_row` writes the row, lands it at `failed`, and then throws a
 * different message, so the row is the one record of what the send did.
 */
type Transport =
  | 'sent'
  | 'failed'
  | 'logged'
  | 'queued'
  | 'no_template'
  | 'missing_variables'
  | 'throws_after_row';

/** plugin-email's refusals, verbatim in shape (`email-service.ts`, `template-engine.ts`). */
const NO_TEMPLATE = 'TEMPLATE_NOT_FOUND: auth.invitation (locale=en-US)';
const MISSING_VARIABLES = 'MISSING_VARIABLES: expiresAt';
const THROWN_AFTER_ROW = 'socket hang up after the row was written';

interface Deployment {
  engine: ObjectQL;
  manager: AuthManager;
  ownerCookie: string;
  transport: { next: Transport };
  invite(email: string): Promise<{ status: number; body: Record<string, unknown> }>;
  resend(email: string): Promise<{ status: number; body: Record<string, unknown> }>;
  invitation(id: string): Promise<Record<string, unknown> | undefined>;
  mails(invitationId: string): Promise<Array<Record<string, unknown>>>;
  /** The queue worker's delivery of a `queued` row: `sent` or `failed`. */
  deliverQueued(mailId: string, result: 'sent' | 'failed'): Promise<void>;
}

async function rows(engine: ObjectQL, object: string, where: Record<string, unknown> = {}) {
  const found = await engine.find(object, { where, limit: 100 }, SYSTEM);
  return (Array.isArray(found) ? found : []) as Array<Record<string, unknown>>;
}

const cookieFrom = (res: Response): string =>
  (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');

const singleTenancy = () =>
  ({
    posture: 'single',
    requestedPosture: 'single',
    isolationActive: false,
    requested: false,
    degraded: false,
    defaultOrgId: async () => DEFAULT_ORG,
  }) as never;

/** The production registration (auth-plugin.ts registers the same at `kernel:ready`). */
const mirror = (engine: ObjectQL) =>
  registerInvitationDeliveryStateMirror(engine as never, { packageId: 'com.objectstack.plugin-auth.invitation-delivery-state' });

async function deployment(register: (engine: ObjectQL) => void = mirror): Promise<Deployment> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  engine.registry.registerObject(SysEmail as never, '@objectstack/plugin-email');
  await engine.syncSchemas();
  register(engine);
  await engine.insert('sys_organization', { id: DEFAULT_ORG, name: 'Default', slug: 'default' }, SYSTEM);
  await engine.insert('sys_organization', { id: PARTNER_ORG, name: 'Partner', slug: 'partner' }, SYSTEM);

  const manager = new AuthManager({
    secret: SECRET,
    baseUrl: BASE,
    dataEngine: engine as never,
    membershipPolicy: 'auto',
    getTenancy: singleTenancy,
  } as never);

  // plugin-email's `EmailService.send` over its ObjectQL persistence, reduced
  // to the writes it makes: the row at `queued`, then the delivery's update.
  const transport = { next: 'sent' as Transport };
  let mailSeq = 0;
  manager.setEmailService({
    isConfigured: () => true,
    async sendTemplate(input: any) {
      if (transport.next === 'no_template') throw new Error(NO_TEMPLATE);
      if (transport.next === 'missing_variables') throw new Error(MISSING_VARIABLES);
      const id = `mail_${++mailSeq}`;
      await engine.insert('sys_email', {
        id,
        from_address: 'noreply@acme.example',
        to_addresses: String(input.to?.address ?? input.to),
        subject: `Invitation (${input.template})`,
        related_object: input.relatedObject,
        related_id: input.relatedId,
        ...(input.organizationId ? { organization_id: input.organizationId } : {}),
        status: 'queued',
        attempt_count: 0,
      } as never, MAIL_SYSTEM_CTX);
      const answer = transport.next;
      if (answer === 'queued') return { id, status: 'queued' };
      if (answer === 'throws_after_row') {
        await engine.update('sys_email', { id, status: 'failed', error: RELAY_DOWN, attempt_count: 1 } as never, MAIL_SYSTEM_CTX);
        throw new Error(THROWN_AFTER_ROW);
      }
      if (answer === 'failed') {
        await engine.update('sys_email', { id, status: 'failed', error: RELAY_DOWN, attempt_count: 1 } as never, MAIL_SYSTEM_CTX);
        return { id, status: 'failed', error: RELAY_DOWN };
      }
      await engine.update('sys_email', {
        id,
        status: answer,
        message_id: `<${id}@relay>`,
        ...(answer === 'sent' ? { sent_at: new Date().toISOString() } : {}),
        attempt_count: 1,
      } as never, MAIL_SYSTEM_CTX);
      return { id, status: answer };
    },
  } as never);

  const send = (method: 'POST', path: string, body: unknown, cookie?: string) =>
    manager.handleRequest(
      new Request(`${AUTH}${path}`, {
        method,
        headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      }),
    );

  const first = await send('POST', '/sign-up/email', { email: OWNER, password: PASSWORD, name: 'Owner' });
  expect(first.status, await first.clone().text()).toBe(200);
  const [owner] = await rows(engine, 'sys_user', { email: OWNER });
  await engine.update('sys_user', { id: owner.id, email_verified: true } as never, SYSTEM);
  const signIn = await send('POST', '/sign-in/email', { email: OWNER, password: PASSWORD });
  expect(signIn.status, await signIn.clone().text()).toBe(200);
  const ownerCookie = cookieFrom(signIn);
  await engine.insert(
    'sys_member',
    { id: 'mem_owner_partner', organization_id: PARTNER_ORG, user_id: owner.id, role: 'owner', created_at: new Date() },
    SYSTEM,
  );

  const answer = async (res: Response) => ({ status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> });
  return {
    engine,
    manager,
    ownerCookie,
    transport,
    invite: async (email) =>
      answer(await send('POST', '/organization/invite-member', { email, role: 'member', organizationId: PARTNER_ORG }, ownerCookie)),
    resend: async (email) =>
      answer(await send('POST', '/organization/invite-member', { email, role: 'member', organizationId: PARTNER_ORG, resend: true }, ownerCookie)),
    invitation: async (id) => (await rows(engine, 'sys_invitation', { id }))[0],
    mails: (invitationId) => rows(engine, 'sys_email', { related_object: 'sys_invitation', related_id: invitationId }),
    deliverQueued: async (mailId, result) => {
      await engine.update(
        'sys_email',
        result === 'failed'
          ? { id: mailId, status: 'failed', error: RELAY_DOWN, attempt_count: 1 }
          : { id: mailId, status: 'sent', message_id: `<${mailId}@relay>`, sent_at: new Date().toISOString(), attempt_count: 1 },
        MAIL_SYSTEM_CTX,
      );
    },
  };
}

describe('a failed invitation send shows on the invitation (red-first repro)', () => {
  it('inline: the transport fails, the answer still says sent, and the invitation shows the failure', async () => {
    const d = await deployment();
    d.transport.next = 'failed';
    const invited = await d.invite('wu.sales@songshan.test');
    expect(invited.status, JSON.stringify(invited.body)).toBe(200);
    // The answer is the transport's, not the send's: the copy for it no
    // longer claims delivery (platform-objects `invitation-delivery-copy.test.ts`).
    expect(invited.body.outcome).toBe('sent');
    const invitationId = String(invited.body.id);
    const [mail] = await d.mails(invitationId);
    expect(mail).toMatchObject({ status: 'failed', error: RELAY_DOWN, related_object: 'sys_invitation' });
    const invitation = await d.invitation(invitationId);
    expect(invitation).toMatchObject({ status: 'pending', delivery_status: 'failed', delivery_error: RELAY_DOWN });
  });
});

describe('a send refused before any mail row still shows on the invitation', () => {
  it('missing template: no sys_email row, the answer says sent, and the invitation reads Failed with the reason', async () => {
    const d = await deployment();
    d.transport.next = 'no_template';
    const invited = await d.invite('no.template@acme.example');
    // The refusal is swallowed by the callback: the invitation exists, and the
    // answer is the transport's (`sent`), exactly as for a delivered send.
    expect(invited.status, JSON.stringify(invited.body)).toBe(200);
    expect(invited.body.outcome).toBe('sent');
    const invitationId = String(invited.body.id);
    expect(await d.mails(invitationId)).toEqual([]);
    const invitation = await d.invitation(invitationId);
    expect(invitation).toMatchObject({ status: 'pending', delivery_status: 'failed' });
    expect(String(invitation?.delivery_error)).toContain(NO_TEMPLATE);
  });

  it('a required template variable missing: no sys_email row, and the invitation reads Failed with the reason', async () => {
    const d = await deployment();
    d.transport.next = 'missing_variables';
    const invited = await d.invite('no.vars@acme.example');
    expect(invited.status, JSON.stringify(invited.body)).toBe(200);
    expect(invited.body.outcome).toBe('sent');
    const invitationId = String(invited.body.id);
    expect(await d.mails(invitationId)).toEqual([]);
    const invitation = await d.invitation(invitationId);
    expect(invitation).toMatchObject({ status: 'pending', delivery_status: 'failed' });
    expect(String(invitation?.delivery_error)).toContain(MISSING_VARIABLES);
  });

  it('a send that throws AFTER its row was written: the row speaks, the throw is not written over it', async () => {
    const d = await deployment();
    d.transport.next = 'throws_after_row';
    const invited = await d.invite('after.row@acme.example');
    expect(invited.status, JSON.stringify(invited.body)).toBe(200);
    const invitationId = String(invited.body.id);
    const [mail] = await d.mails(invitationId);
    expect(mail).toMatchObject({ status: 'failed', error: RELAY_DOWN });
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'failed', delivery_error: RELAY_DOWN });
  });

  it('a refused resend reads Failed over the earlier mail\'s Sent, and a resend that then succeeds clears it', async () => {
    const d = await deployment();
    const invited = await d.invite('refused.resend@acme.example');
    const invitationId = String(invited.body.id);
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
    d.transport.next = 'no_template';
    const refused = await d.resend('refused.resend@acme.example');
    expect(refused.status, JSON.stringify(refused.body)).toBe(200);
    expect(await d.mails(invitationId)).toHaveLength(1);
    const after = await d.invitation(invitationId);
    expect(after).toMatchObject({ delivery_status: 'failed' });
    expect(String(after?.delivery_error)).toContain(NO_TEMPLATE);
    await new Promise((r) => setTimeout(r, 10));
    d.transport.next = 'sent';
    await d.resend('refused.resend@acme.example');
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
  });
});

describe('projectRefusedInvitationSend: a row of this send or a newer one always wins', () => {
  /** A delivered invitation (one `sent` mail), its id, and the engine as the projection takes it. */
  const delivered = async (email: string) => {
    const d = await deployment();
    const invited = await d.invite(email);
    const invitationId = String(invited.body.id);
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent' });
    return { d, invitationId, engine: d.engine as never };
  };

  it('a mail row the snapshot did not hold (this send\'s, or a newer resend\'s) is never written over', async () => {
    const { d, invitationId, engine } = await delivered('newer.row@acme.example');
    await projectRefusedInvitationSend(engine, { invitationId, mailsBefore: new Set(), error: new Error(NO_TEMPLATE) });
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
  });

  it('no new row: Failed, with the refusal\'s message as the reason', async () => {
    const { d, invitationId, engine } = await delivered('no.new.row@acme.example');
    const before = await snapshotInvitationMails(engine, invitationId);
    expect(before?.size).toBe(1);
    await projectRefusedInvitationSend(engine, { invitationId, mailsBefore: before, error: new Error(NO_TEMPLATE) });
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'failed', delivery_error: NO_TEMPLATE });
  });

  it('no snapshot (its read failed): judged on whether the invitation has any mail at all', async () => {
    const { d, invitationId, engine } = await delivered('no.snapshot@acme.example');
    vi.spyOn(d.engine, 'find').mockRejectedValueOnce(new Error('driver down'));
    const before = await snapshotInvitationMails(engine, invitationId);
    expect(before).toBeUndefined();
    await projectRefusedInvitationSend(engine, { invitationId, mailsBefore: before, error: new Error(NO_TEMPLATE) });
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent' });
  });

  it('a write that does not land never throws, and is logged at error naming the consequence', async () => {
    const { d, invitationId, engine } = await delivered('write.fails@acme.example');
    const before = await snapshotInvitationMails(engine, invitationId);
    vi.spyOn(d.engine, 'update').mockRejectedValueOnce(new Error('driver down'));
    const logger = { error: vi.fn() };
    await expect(
      projectRefusedInvitationSend(engine, { invitationId, mailsBefore: before, error: new Error(MISSING_VARIABLES), logger }),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(String(logger.error.mock.calls[0][0])).toContain('NOT recorded on the invitation');
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent' });
  });
});

describe('the invitation mirrors its newest mail', () => {
  it('queue mode: Sending while the row is queued, then Failed when the worker fails it', async () => {
    const d = await deployment();
    d.transport.next = 'queued';
    const invited = await d.invite('queued@acme.example');
    expect(invited.status, JSON.stringify(invited.body)).toBe(200);
    const invitationId = String(invited.body.id);
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sending', delivery_error: null });
    const [mail] = await d.mails(invitationId);
    await d.deliverQueued(String(mail.id), 'failed');
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'failed', delivery_error: RELAY_DOWN });
  });

  it('a delivered send reads Sent, with no reason', async () => {
    const d = await deployment();
    const invited = await d.invite('ok@acme.example');
    expect(await d.invitation(String(invited.body.id))).toMatchObject({ delivery_status: 'sent', delivery_error: null });
  });

  it('a log-only transport reads Not sent', async () => {
    const d = await deployment();
    d.transport.next = 'logged';
    const invited = await d.invite('logged@acme.example');
    expect(await d.invitation(String(invited.body.id))).toMatchObject({ delivery_status: 'not_sent', delivery_error: null });
  });

  it('a resend that succeeds clears the failure, and the earlier mail failing late does not bring it back', async () => {
    const d = await deployment();
    d.transport.next = 'queued';
    const invited = await d.invite('retry@acme.example');
    const invitationId = String(invited.body.id);
    const [first] = await d.mails(invitationId);
    // The resend's row is written strictly after the first one.
    await new Promise((r) => setTimeout(r, 10));
    d.transport.next = 'sent';
    const resent = await d.resend('retry@acme.example');
    expect(resent.status, JSON.stringify(resent.body)).toBe(200);
    expect(String(resent.body.id)).toBe(invitationId);
    expect(await d.mails(invitationId)).toHaveLength(2);
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
    await d.deliverQueued(String(first.id), 'failed');
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
  });

  it('a mail about anything else leaves every invitation as it was', async () => {
    const d = await deployment();
    const invited = await d.invite('other@acme.example');
    const invitationId = String(invited.body.id);
    await d.engine.insert('sys_email', {
      id: 'mail_lead', from_address: 'noreply@acme.example', to_addresses: 'lead@acme.example', subject: 'Lead',
      related_object: 'crm_lead', related_id: invitationId, organization_id: PARTNER_ORG, status: 'queued', attempt_count: 0,
    } as never, MAIL_SYSTEM_CTX);
    await d.engine.update('sys_email', { id: 'mail_lead', status: 'failed', error: RELAY_DOWN } as never, MAIL_SYSTEM_CTX);
    expect(await d.invitation(invitationId)).toMatchObject({ delivery_status: 'sent', delivery_error: null });
  });

  it('NEGATIVE CONTROL: without the mirror the invitation shows nothing (the defect)', async () => {
    const d = await deployment(() => {});
    d.transport.next = 'failed';
    const invited = await d.invite('unmirrored@acme.example');
    expect(await d.invitation(String(invited.body.id))).toMatchObject({ delivery_status: null, delivery_error: null });
  });
});

describe('AuthPlugin registers the mirror on the engine', () => {
  it('start() hooks afterInsert and afterUpdate on sys_email under its own package id', async () => {
    const registerHook = vi.fn();
    const ql = { registerAction: vi.fn(), registerHook };
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string) => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'objectql') return ql;
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn(),
      trigger: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const plugin = new AuthPlugin({ secret: SECRET, baseUrl: BASE } as never);
    await plugin.init(ctx);
    await plugin.start(ctx);

    const mirrored = registerHook.mock.calls
      .filter(([, , options]) => options?.packageId === 'com.objectstack.plugin-auth.invitation-delivery-state')
      .map(([event, handler, options]) => [event, typeof handler, options.object]);
    expect(mirrored).toEqual([
      ['afterInsert', 'function', 'sys_email'],
      ['afterUpdate', 'function', 'sys_email'],
    ]);
  });
});
