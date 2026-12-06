// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39641] The approval plugin describes every topic its service sends to the
 * messaging service's topic registry, and the preference options door
 * (`GET /api/v1/messaging/preference-options`) serves each with its name and
 * when it fires (ruling 7409753977 on #39412: each sending feature registers
 * its own topics).
 *
 *  - the real composition: the real `MessagingServicePlugin` and the real
 *    `ApprovalsServicePlugin` over a real `ObjectQL` (better-sqlite3), the
 *    door driven through the handler the messaging plugin mounts; every
 *    approval topic is offered with label and description, among them the
 *    three no list offered before (`approval.approved`, `approval.rejected`,
 *    `approval.abandoned`) and every approval topic the deleted fixed list
 *    offered;
 *  - the registered set is the set the plugin sends: every `'approval.*'`
 *    topic literal of this package's source is registered, so a new notice
 *    cannot ship undescribed;
 *  - feature detection: a messaging service without the member is no error,
 *    and a refusal is one `warn` that leaves the plugin's start alone;
 *  - [#39642] the texts are this package's catalog: every label, description
 *    and variable description is a `messages.*` key the plugin's own bundle
 *    holds in each of its 11 locales, rendered by the composed messaging
 *    service's registry in each of them;
 *  - [#39642] the declared variables are what the package really sends: each
 *    topic driven through `ApprovalService.notify()` (the package's one
 *    `messaging.emit`), and each declared variable rendered by the messaging
 *    package's own `interpolate` against the payload that reached the
 *    messaging service, in both `{{ name }}` and `{{ payload.name }}` forms;
 *    no payload member is left undeclared.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { MessagingServicePlugin, interpolate } from '@objectstack/service-messaging';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { ApprovalService } from './approval-service.js';
import { approvalNotificationText, subjectParams } from './approval-notification-text.js';
import { EMAILED_APPROVAL_TOPICS } from './approval-email-templates.js';
import { ApprovalsTranslations } from './translations/index.js';
import { approvalTopicMessages } from './translations/topic-messages.js';
import { APPROVAL_NOTIFICATION_TOPICS, registerApprovalNotificationTopics } from './approval-notification-topics.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ROUTE = '/api/v1/messaging/preference-options';
const USER = 'usr_alice';
const ORG = 'org_a';

/**
 * The approval topics `PLATFORM_NOTIFICATION_TOPICS` of service-messaging
 * offered before the list was deleted (#39641), as it read at origin/main
 * 18028154: each must still be offered once the approval plugin is composed.
 */
const FORMERLY_LISTED = [
  'approval.comment',
  'approval.escalated',
  'approval.flow_not_continued',
  'approval.ooo_skipped',
  'approval.ooo_substituted',
  'approval.reassigned',
  'approval.reminder',
  'approval.request_info',
  'approval.requested',
  'approval.returned',
  'approval.sla_breached',
  'approval.status_mirror_refused',
];

/** The three topics the plugin sent that no list offered. */
const NEVER_LISTED = ['approval.approved', 'approval.rejected', 'approval.abandoned'];

let stop: (() => Promise<void>) | undefined;

afterEach(async () => {
  try { await stop?.(); } catch { /* noop */ }
  stop = undefined;
});

async function compose(): Promise<{
  topics: () => Promise<Array<Record<string, unknown>>>;
  messaging: { notificationTopics: { render(i18n: unknown, locale: string | undefined): Array<Record<string, any>> } };
}> {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  const registered = new Set<string>();
  const register = (def: any) => {
    registered.add(def.name);
    engine.registry.registerObject(def, 'approvals-topics-test', 'approvals-topics-test');
  };
  for (const def of [SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    register(def);
  }
  // The door's caller resolution reads the authorization store: alice holds a
  // membership in her session's organization, and no position or permission
  // set. Every other read goes to the real engine.
  const objectql = new Proxy(engine, {
    get(target, prop, receiver) {
      if (prop !== 'find') {
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return async (object: string, q: any = {}, ...rest: unknown[]) => {
        if (object === 'sys_member') {
          const where = q?.where ?? {};
          return where.user_id === USER && where.organization_id === ORG
            ? [{ id: 'mem_alice', user_id: USER, organization_id: ORG, role: 'member' }]
            : [];
        }
        if (!registered.has(object)) return [];
        return (target.find as any)(object, q, ...rest);
      };
    },
  });

  const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
  const mount = (verb: string) => (path: string, handler: (req: unknown, res: unknown) => Promise<void>) => {
    handlers.set(`${verb} ${path}`, handler);
  };
  const logger: any = { info() {}, debug() {}, warn() {}, error() {}, child: () => logger };
  const services: Record<string, unknown> = {
    objectql,
    data: objectql,
    manifest: { register: (m: any) => { for (const def of m.objects ?? []) register(def); } },
    'http-server': { get: mount('GET'), post: mount('POST'), put: mount('PUT'), delete: mount('DELETE'), patch: mount('PATCH'), use() {} },
    auth: {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => headers.get('authorization') === 'Bearer alice'
          ? { user: { id: USER, email: `${USER}@example.test` }, session: { id: 'ses_alice', userId: USER, activeOrganizationId: ORG } }
          : null,
      },
    },
  };
  const readyHooks: Array<() => Promise<void> | void> = [];
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: (event: string, fn: () => Promise<void> | void) => { if (event === 'kernel:ready') readyHooks.push(fn); },
    logger,
  };

  const messagingPlugin = new MessagingServicePlugin({ reliableDelivery: false });
  await messagingPlugin.init(ctx);
  await engine.syncSchemas();
  await new ApprovalsServicePlugin().start(ctx);
  for (const fn of readyHooks) await fn();
  stop = async () => {
    await messagingPlugin.destroy?.();
    await engine.destroy();
  };

  return {
    messaging: services.messaging as any,
    topics: async () => {
      const handler = handlers.get(`GET ${ROUTE}`);
      if (!handler) throw new Error(`no GET ${ROUTE}`);
      const out: { status: number; body: any } = { status: 0, body: undefined };
      const res = {
        status: (c: number) => { out.status = c; return res; },
        json: (b: unknown) => { out.body = b; },
        header: () => res,
        send: () => undefined,
      };
      await handler({ params: {}, query: {}, headers: { authorization: 'Bearer alice' }, method: 'GET', path: ROUTE }, res);
      expect(out.status, JSON.stringify(out.body)).toBe(200);
      return out.body.data.topics as Array<Record<string, unknown>>;
    },
  };
}

describe('the approval topics on the preference options door (#39641)', () => {
  it('offers every approval topic with its label and description, the three never listed among them', async () => {
    const c = await compose();
    const byValue = new Map((await c.topics()).map((t) => [t.value, t]));
    for (const d of APPROVAL_NOTIFICATION_TOPICS) {
      expect(byValue.get(d.topic), d.topic).toEqual({
        value: d.topic,
        wildcard: false,
        sources: ['platform'],
        label: d.label.fallback,
        description: d.description.fallback,
        variables: d.variables.map((v) => ({ name: v.name, description: v.description.fallback })),
      });
    }
    for (const id of [...NEVER_LISTED, ...FORMERLY_LISTED]) {
      expect(byValue.get(id), id).toMatchObject({ sources: ['platform'], label: expect.any(String), description: expect.any(String) });
    }
  });
});

describe('the registered topics are the topics the plugin sends', () => {
  /** Every non-test source file of this package's `src/`. */
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sourceFiles(path);
      return e.name.endsWith('.ts') && !/\.(test|spec)\.ts$|\.testkit\.ts$/.test(e.name) ? [path] : [];
    });
  }

  it("registers every 'approval.*' topic literal of the package source, and nothing else", () => {
    const sent = new Set<string>();
    for (const file of sourceFiles(fileURLToPath(new URL('.', import.meta.url)))) {
      if (file.endsWith('approval-notification-topics.ts')) continue;
      for (const m of readFileSync(file, 'utf8').matchAll(/'(approval\.[a-z_]+)'/g)) sent.add(m[1]);
    }
    // CONTROL: the scan reads the senders (the decision notices are in approval-service.ts).
    expect(sent.has('approval.approved')).toBe(true);
    expect(APPROVAL_NOTIFICATION_TOPICS.map((d) => d.topic)).toEqual([...sent].sort());
  });
});

describe('registerApprovalNotificationTopics — feature-detected, a refusal is one warn', () => {
  it('a messaging service without the member is no error and registers nothing', () => {
    const warn = vi.fn();
    expect(registerApprovalNotificationTopics({ emit: async () => undefined }, { warn })).toBe(false);
    expect(registerApprovalNotificationTopics(undefined, { warn })).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a refused registration is logged once at warn and answers false', () => {
    const warn = vi.fn();
    const messaging = {
      registerNotificationTopics: () => { throw new TypeError("the topic 'approval.approved' is already registered"); },
    };
    expect(registerApprovalNotificationTopics(messaging, { warn })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toEqual({ error: "the topic 'approval.approved' is already registered" });
  });

  it('hands the registry the whole list in one call', () => {
    const calls: unknown[] = [];
    const messaging = { registerNotificationTopics: (d: unknown) => { calls.push(d); } };
    expect(registerApprovalNotificationTopics(messaging, { warn: vi.fn() })).toBe(true);
    expect(calls).toEqual([APPROVAL_NOTIFICATION_TOPICS]);
  });
});

describe('[#39642] the approval topics read in the package\'s own 11-language catalog', () => {
  /** The kernel's in-memory i18n service holding this plugin's bundle, as its `kernel:ready` hook loads it. */
  function i18nWithBundle() {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
      i18n.loadTranslations(locale, data as Record<string, unknown>);
    }
    return i18n;
  }

  it('every text is a messages.* key of the bundle, its fallback the en entry', () => {
    const en = ApprovalsTranslations.en.messages as Record<string, string>;
    for (const d of APPROVAL_NOTIFICATION_TOPICS) {
      for (const t of [d.label, d.description, ...d.variables.map((v) => v.description)]) {
        expect(t.key, d.topic).toMatch(/^messages\.approvalTopic[A-Za-z]+$/);
        expect(en[t.key.slice('messages.'.length)], t.key).toBe(t.fallback);
      }
    }
  });

  it('the composed registry renders every topic in each shipped locale from the catalog', async () => {
    const c = await compose();
    const i18n = i18nWithBundle();
    const locales = Object.keys(approvalTopicMessages) as Array<keyof typeof approvalTopicMessages>;
    expect(locales).toHaveLength(11);
    for (const locale of locales) {
      const pack = approvalTopicMessages[locale] as Record<string, string>;
      const byTopic = new Map(c.messaging.notificationTopics.render(i18n, locale).map((t) => [t.topic, t]));
      for (const d of APPROVAL_NOTIFICATION_TOPICS) {
        const id = (k: string) => k.slice('messages.'.length);
        expect(byTopic.get(d.topic), `${locale} ${d.topic}`).toEqual({
          topic: d.topic,
          label: pack[id(d.label.key)],
          description: pack[id(d.description.key)],
          variables: d.variables.map((v) => ({ name: v.name, description: pack[id(v.description.key)] })),
        });
      }
    }
    // CONTROL: a translated locale reads other than the English fallback.
    const zh = new Map(c.messaging.notificationTopics.render(i18n, 'zh-CN').map((t) => [t.topic, t]));
    expect(zh.get('approval.approved')?.label).not.toBe(APPROVAL_NOTIFICATION_TOPICS[1].label.fallback);
  });
});

describe('[#39642] each declared variable renders against the payload notify() really sends', () => {
  /** One topic sent through the real `ApprovalService.notify()`, as the messaging service receives it. */
  async function sent(topic: string): Promise<Record<string, unknown>> {
    const emitted: Array<{ topic: string; payload: Record<string, unknown> }> = [];
    const engine: any = {
      find: async () => [],
      findOne: async () => null,
      getSchema: (name: string) => (name === 'crm_deal' ? { name, label: 'Deal', fields: {} } : undefined),
    };
    const svc = new ApprovalService({
      engine,
      logger: { warn() {}, info() {}, error() {}, debug() {} } as any,
      messaging: { emit: async (input: any) => { emitted.push(input); } } as any,
    });
    // Every call site names its request as the source and the record it is about.
    const notified = await (svc as any).notify({
      topic,
      audience: ['u_sub'],
      organizationId: ORG,
      source: { object: 'sys_approval_request', id: 'req_1' },
      about: { object: 'crm_deal', recordId: 'deal_1' },
      text: (subject: ReturnType<typeof subjectParams>) =>
        approvalNotificationText({ title: 'approvalRequestedTitle', body: 'approvalRequestedBody', params: subject }),
    });
    expect(notified, topic).toBe(1);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].topic).toBe(topic);
    return emitted[0].payload;
  }

  for (const d of APPROVAL_NOTIFICATION_TOPICS) {
    it(`${d.topic}: every payload member is declared, and every declared variable renders`, async () => {
      const payload = await sent(d.topic);
      expect(Object.keys(payload).sort(), d.topic).toEqual(d.variables.map((v) => v.name).sort());
      for (const v of d.variables) {
        const value = payload[v.name];
        expect(typeof value === 'string' && value.length > 0, `${d.topic}.${v.name}`).toBe(true);
        expect(interpolate(`{{ ${v.name} }}`, { ...payload, payload })).toBe(value);
        expect(interpolate(`{{ payload.${v.name} }}`, { ...payload, payload })).toBe(value);
      }
      expect(payload.actionUrl).toBe('/system/approvals?request=req_1');
      // CONTROL: the e-mail link is declared exactly where notify() sets it.
      expect(d.variables.some((v) => v.name === 'approvalUrl')).toBe(EMAILED_APPROVAL_TOPICS.has(d.topic));
    });
  }

  it('notify() is the package\'s one send: a single messaging emit in its source', () => {
    let calls = 0;
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return walk(path);
      return e.name.endsWith('.ts') && !/\.(test|spec)\.ts$|\.testkit\.ts$/.test(e.name) ? [path] : [];
    });
    for (const file of walk(fileURLToPath(new URL('.', import.meta.url)))) {
      calls += [...readFileSync(file, 'utf8').matchAll(/\.emit\(/g)].length;
    }
    expect(calls).toBe(1);
  });
});
