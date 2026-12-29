// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Saving a webhook asks that the person can read everything the object holds,
 * on the real composition and over HTTP: the real security and sharing services
 * answer, for the administrators the platform ships.
 *
 *  - The rights on `sys_webhook` alone do not save one.
 *  - With an organization wall, the administrator of an organization reads all
 *    of an app object there, so they save; the wall is not a restriction.
 *  - Without a wall, the administrator set without View All saves on an object
 *    everybody reads and is refused on one whose records are private. The
 *    platform administrator saves both.
 *  - A platform feed with a read gate of its own, such as the comments, is saved
 *    by the platform administrator.
 *  - Switching a webhook off is always possible, and one stored before keeps
 *    sending.
 *
 * When the gate asks, and what it does with no answer, is pinned beside it in
 * `packages/plugins/plugin-webhooks/src/webhook-save-permission-gate.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { definePermissionSet } from '@objectstack/spec/security';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { isSystem: true, positions: [], permissions: [] };
/** The stop waits for a delivery in flight, whose host name has to fail to resolve first. */
const STOP_LIMIT = 120_000;
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };

const stackDefinition = defineStack({
  manifest: {
    id: 'com.dogfood.webhook-save', namespace: 'wsp', version: '0.0.0', type: 'app',
    name: 'Webhook save fixture', description: 'One object everybody reads, and one whose records are private.',
  },
  objects: [
    ObjectSchema.create({
      name: 'wsp_notice', label: 'Notice', pluralLabel: 'Notices', sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
    ObjectSchema.create({
      name: 'wsp_case', label: 'Case', pluralLabel: 'Cases', sharingModel: 'private',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
    ObjectSchema.create({
      name: 'wsp_pay', label: 'Pay', pluralLabel: 'Pay', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        amount: Field.number({ label: 'Amount', requiredPermissions: ['wsp.read_pay'] }),
      },
    }),
    ObjectSchema.create({
      name: 'wsp_vault', label: 'Vault', pluralLabel: 'Vaults', sharingModel: 'public_read_write',
      requiredPermissions: ['wsp.read_vault'],
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
  ],
  permissions: [
    // The four rights on the webhooks themselves, and nothing about the records.
    definePermissionSet({ name: 'wsp_webhook_editor', label: 'Webhook editor', objects: { sys_webhook: CRUD } }),
  ],
} as never, { strict: false });

function realtimePlugin() {
  const handlers = new Map<string, { handler: (e: any) => unknown; object?: string }>();
  return {
    name: 'dogfood.hand-realtime', version: '0.0.0',
    init: async (ctx: any) => {
      ctx.registerService('realtime', {
        publish: async (event: any) => {
          for (const s of handlers.values()) if (!s.object || s.object === event.object) await s.handler(event);
        },
        subscribe: async (_channel: string, handler: (e: any) => unknown, opts?: { object?: string }) => {
          const id = `s-${handlers.size + 1}`;
          handlers.set(id, { handler, object: opts?.object });
          return id;
        },
        unsubscribe: async (id: string) => { handlers.delete(id); },
      });
    },
  };
}

describe.each(['isolated', 'single'] as const)('saving a webhook under %s', (posture) => {
  let stack: VerifyStack;
  let ql: any;
  let organization: string;
  let editor: string;
  let admin: string;
  const previous = process.env.OS_TENANCY_POSTURE;

  const userId = async (email: string) =>
    String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id);
  const grant = async (email: string, permission_set: string) =>
    ql.insert('sys_user_permission_set', { user_id: await userId(email), permission_set, organization_id: organization },
      { context: { ...SYS, tenantId: organization } });

  beforeAll(async () => {
    if (posture === 'isolated') process.env.OS_TENANCY_POSTURE = posture;
    stack = await bootStack(stackDefinition as never, {
      ...(posture === 'isolated' ? { multiTenant: 'posture-only' as const } : {}),
      extraPlugins: [realtimePlugin(), new AuditPlugin(), new MessagingServicePlugin(), new WebhookOutboxPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    const mail = (who: string) => `wsp-${who}-${posture}@verify.test`;
    admin = await stack.signUp(mail('admin'));
    editor = await stack.signUp(mail('editor'));
    if (posture === 'isolated') {
      const slug = 'wsp-org';
      const created = await stack.apiAs(admin, 'POST', '/auth/organization/create', { name: slug, slug });
      expect(created.status, await created.clone().text()).toBe(200);
      organization = ((await created.json()) as { id: string }).id;
      await ql.insert('sys_member', { user_id: await userId(mail('editor')), organization_id: organization, role: 'member' },
        { context: { ...SYS, tenantId: organization } });
      for (const token of [admin, editor]) {
        const active = await stack.apiAs(token, 'POST', '/auth/organization/set-active', { organizationSlug: slug });
        expect(active.status, await active.clone().text()).toBe(200);
      }
    } else {
      organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
      // With a wall, creating the organization confers `organization_admin`.
      await grant(mail('admin'), 'organization_admin_no_bypass');
    }
    await grant(mail('editor'), 'wsp_webhook_editor');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (previous === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = previous;
  }, STOP_LIMIT);

  let n = 0;
  const webhook = (object_name: string | null, more: Record<string, unknown> = {}) =>
    ({ name: `wsp_hook_${++n}`, object_name, triggers: ['create'], url: 'https://hooks.example/wsp', method: 'post', ...more });
  const send = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body as never);
    const json: any = await res.json().catch(() => ({}));
    const error = typeof json.error === 'object' && json.error ? json.error : { code: json.code, message: json.error };
    return { status: res.status, code: error.code as string | undefined, message: String(error.message ?? ''), json };
  };
  const create = (token: string, object: string | null, more?: Record<string, unknown>) =>
    send(token, 'POST', '/data/sys_webhook', webhook(object, more));
  /** The editor's own webhook, switched on by a write nobody made: one stored active before the rule. */
  const storedBefore = async (object: string) => {
    const off = await create(editor, object, { active: false });
    expect(off.status, JSON.stringify(off.json)).toBeLessThan(300);
    const { name } = off.json.data?.record ?? off.json.record ?? off.json.data ?? off.json;
    const id = String((await ql.findOne('sys_webhook', { where: { name }, context: SYS })).id);
    await ql.update('sys_webhook', { active: true }, { where: { id }, context: { ...SYS, tenantId: organization } });
    return id;
  };

  it('guard the guard: the posture is the one the cases are about', async () => {
    expect((await stack.kernel.getServiceAsync<{ posture: string }>('tenancy')).posture).toBe(posture);
  });

  it('the rights on the webhooks alone: refused on an object the person cannot read, and not when switched off', async () => {
    for (const object of ['wsp_notice', 'wsp_case', null]) {
      const answer = await create(editor, object);
      expect([answer.status, answer.code], JSON.stringify(answer.json)).toEqual([403, 'PERMISSION_DENIED']);
      if (object) expect(answer.message).toContain(object);
    }
    const off = await create(editor, 'wsp_case', { active: false });
    expect(off.status, JSON.stringify(off.json)).toBeLessThan(300);
  });

  it(posture === 'isolated'
    ? 'the administrator of an organization saves on an app object, private records or not'
    : 'an administrator without View All saves on what everybody reads, and not on private records', async () => {
    const open = await create(admin, 'wsp_notice');
    expect(open.status, JSON.stringify(open.json)).toBeLessThan(300);
    const own = await create(admin, 'wsp_case');
    if (posture === 'isolated') expect(own.status, JSON.stringify(own.json)).toBeLessThan(300);
    else expect([own.status, own.code, own.message.includes('all records')]).toEqual([403, 'PERMISSION_DENIED', true]);
  });

  it('a field the administrator does not hold is counted in the refusal, and not named', async () => {
    const answer = await create(admin, 'wsp_pay');
    expect([answer.status, answer.code], JSON.stringify(answer.json)).toEqual([403, 'PERMISSION_DENIED']);
    expect(answer.message).toContain('1 of them');
    expect(answer.message).not.toContain('amount');
  });

  it('an object that asks a permission as a whole is refused to a person without it, app or platform object', async () => {
    for (const object of ['wsp_vault', 'sys_sso_provider']) {
      expect(ql.getSchema(object)?.requiredPermissions, `${object} asks a permission`).toBeTruthy();
      const answer = await create(admin, object);
      expect([answer.status, answer.code], JSON.stringify(answer.json)).toEqual([403, 'PERMISSION_DENIED']);
      expect(answer.message).toContain(`'${object}'`);
    }
  });

  it('a platform feed with a read gate of its own: refused to a member and to an administrator, saved by the platform administrator', async () => {
    expect(ql.hasObjectMiddleware('sys_comment'), 'the comments have a gate of their own').toBe(true);
    for (const token of [editor, admin]) {
      const answer = await create(token, 'sys_comment');
      expect([answer.status, answer.code, answer.message.includes("on 'sys_comment' sends all records")], JSON.stringify(answer.json))
        .toEqual([403, 'PERMISSION_DENIED', true]);
    }
    const platform = await stack.signIn();
    if (posture === 'isolated') {
      const { json } = await send(platform, 'GET', '/auth/get-session');
      await ql.insert('sys_member', { user_id: json.user.id, organization_id: organization, role: 'member' },
        { context: { ...SYS, tenantId: organization } });
      const active = await stack.apiAs(platform, 'POST', '/auth/organization/set-active', { organizationId: organization });
      expect(active.status, await active.clone().text()).toBe(200);
    }
    const answer = await create(platform, 'sys_comment');
    expect(answer.status, JSON.stringify(answer.json)).toBeLessThan(300);
  });

  if (posture === 'single') {
    it('the platform administrator saves on private records, and holds a field\'s permission like anyone else', async () => {
      const platform = await stack.signIn();
      const answer = await create(platform, 'wsp_case');
      expect(answer.status, JSON.stringify(answer.json)).toBeLessThan(300);
      expect((await create(platform, 'wsp_pay')).code).toBe('PERMISSION_DENIED');
    });
  }

  it('a stored webhook keeps sending; its editor switches it off, and switching it on is asked', async () => {
    const id = await storedBefore('wsp_case');
    const deliveries = async () => (await ql.find('sys_http_delivery', { where: { ref_id: id }, context: SYS })) as any[];
    await expect.poll(async () => {
      await ql.insert('wsp_case', { name: 'a case' }, { context: { ...SYS, tenantId: organization } });
      return (await deliveries()).length;
    }, { timeout: 20_000, interval: 200 }).toBeGreaterThan(0);

    const patch = (token: string, body: unknown) => send(token, 'PATCH', `/data/sys_webhook/${id}`, body);
    const refused = async (body: unknown) => {
      const answer = await patch(editor, body);
      // The gate's own words: the row is the editor's, so nothing else refuses it.
      expect([answer.status, answer.code, answer.message.includes("on 'wsp_case' sends all records")]).toEqual([403, 'PERMISSION_DENIED', true]);
    };
    await refused({ url: 'https://hooks.example/mine' });
    const off = await patch(editor, { active: false });
    expect(off.status, JSON.stringify(off.json)).toBeLessThan(300);
    await refused({ active: true });
  }, 60_000);
});
