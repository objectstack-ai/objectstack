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
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';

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
 */
type Transport = 'sent' | 'failed' | 'logged' | 'queued';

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

async function deployment(register: (engine: ObjectQL) => void = () => {}): Promise<Deployment> {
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
