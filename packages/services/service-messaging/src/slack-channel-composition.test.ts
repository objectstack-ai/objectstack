// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34730 step 2] Whether the messaging service knows the `slack` channel is a
 * composition fact: `MessagingServicePlugin` registers its provider only where
 * connector-slack's `slack` client service resolves at `kernel:ready`.
 *
 *  - without that service, `getKnownChannels()` does not list `slack`, so the
 *    two preference doors (`GET /api/v1/messaging/preference-options`,
 *    `GET /api/v1/messaging/me/preferences`) answer the channels they answer
 *    on a composition with no Slack at all;
 *  - with it, `slack` is known and mounted, and both doors list it.
 *
 * The `/automation` save doors read the same list; their side is pinned in
 * `@objectstack/runtime` (`automation-notify-slack-composition.test.ts`).
 *
 * [#34730 step 3] Setup's Slack entry (`SLACK_SETUP_UI_BUNDLE`) is registered
 * on the same condition, and read back through the Setup app fold the
 * `/api/v1/meta/app` door serves (`SchemaRegistry.getApp`): listed under
 * Integrations with connector-slack composed, absent without it.
 *
 * [#39641] The topics this package sends (the Slack link removal notice and
 * the in-app message door's) and core's Change Owner notice are registered by
 * the plugin at init, and the preference options door it mounts serves each
 * with its label and description.
 *
 * [#36301] The mounted channel's DM link goes under the Console's mount the
 * composition's auth service composes (`getConsoleUrl`), and carries none on a
 * composition whose auth service has no composer.
 *
 * [#35844] Its origin is the deployment's one public origin, asked of the
 * kernel's resolver (`publicOriginService`, `@objectstack/core`) on every
 * delivery: an origin a plugin registered (plugin-approvals' `publicBaseUrl`
 * option is one) makes the link absolute where the environment names no
 * address, and wins over the environment's where it names one.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    assertEngineDeleteDispatch,
    assertEngineFindOnePredicate,
    assertEngineUpdateDispatch,
    type EngineFindOneQueryInput,
} from '@objectstack/metadata-core';
import { CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR, publicOriginService } from '@objectstack/core';
import { SchemaRegistry } from '@objectstack/objectql';
import { SETUP_APP } from '@objectstack/platform-objects/apps';
import { TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR } from '@objectstack/platform-objects';
import { ManifestSchema } from '@objectstack/spec/kernel';
import { PLATFORM_CAPABILITIES } from '@objectstack/spec/security';
import { MessagingServicePlugin } from './messaging-service-plugin.js';
import { SLACK_ADMIN_CAPABILITY } from './slack-link-routes.js';
import { SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR, SlackLinkStore } from './slack-links.js';
import { IN_APP_MESSAGE_TOPIC_DESCRIPTOR } from './in-app-message-routes.js';
import { SLACK_SETUP_COMPONENT_REF, SLACK_SETUP_UI_BUNDLE } from './slack-setup-ui.js';
import type { MessagingService } from './messaging-service.js';
import { MY_PREFERENCES_ROUTE } from './my-preferences-routes.js';
import { PREFERENCE_OPTIONS_ROUTE } from './preference-options-routes.js';

const USER = 'usr_alice';
const ORG = 'org_a';

/** A plugin context with a fake engine, an HTTP server that keeps its handlers, and a session for one member. */
async function compose(opts: { slack: boolean; getConsoleUrl?: (path: string) => string }) {
    const tables = new Set<string>();
    const engine = {
        async syncObjectSchema(name: string) { tables.add(name); },
        async find(object: string, q: any = {}) {
            if (object === 'sys_member') {
                const where = q?.where ?? {};
                return where.user_id === USER && where.organization_id === ORG
                    ? [{ id: 'mem_alice', user_id: USER, organization_id: ORG, role: 'member' }]
                    : [];
            }
            return [] as unknown[];
        },
        async aggregate() { return [] as unknown[]; },
        async count() { return 0; },
        async insert() { return {}; },
        async findOne(object: string, query?: EngineFindOneQueryInput) { assertEngineFindOnePredicate(object, query); return null; },
        async update(_object: string, data: any, options?: any) { assertEngineUpdateDispatch(data, options); return {}; },
        async delete(_object: string, options?: any) { assertEngineDeleteDispatch(options); return {}; },
    };
    const manifests: Array<{ id?: string; navigationContributions?: unknown[] }> = [];
    const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const mount = (verb: string) => (path: string, handler: (req: unknown, res: unknown) => Promise<void>) => { handlers.set(`${verb} ${path}`, handler); };
    const services = new Map<string, unknown>([
        ['data', engine],
        ['objectql', engine],
        ['manifest', { register: (m: { id?: string }) => { manifests.push(m); } }],
        ['http-server', { get: mount('GET'), post: mount('POST'), put: mount('PUT'), delete: mount('DELETE'), patch: mount('PATCH'), use() {} }],
        ['auth', {
            ...(opts.getConsoleUrl ? { getConsoleUrl: opts.getConsoleUrl } : {}),
            api: {
                getSession: async ({ headers }: { headers: Headers }) => headers.get('authorization') === 'Bearer alice'
                    ? { user: { id: USER, email: `${USER}@example.test` }, session: { id: 'ses_alice', userId: USER, activeOrganizationId: ORG } }
                    : null,
            },
        }],
    ]);
    // connector-slack's client service, registered at init as ConnectorSlackPlugin does.
    if (opts.slack) services.set('slack', { client: () => ({ call: async () => ({ ok: true, status: 200, body: { ok: true } }) }) });
    const readyHooks: Array<() => Promise<void> | void> = [];
    const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child() { return logger; } };
    const ctx = {
        logger,
        getService(name: string) {
            if (!services.has(name)) throw new Error(`[Kernel] Service '${name}' not found`);
            return services.get(name);
        },
        registerService(name: string, svc: unknown) { services.set(name, svc); },
        hook(event: string, fn: () => Promise<void> | void) { if (event === 'kernel:ready') readyHooks.push(fn); },
    } as any;
    await new MessagingServicePlugin({ reliableDelivery: false }).init(ctx);
    for (const fn of readyHooks) await fn();

    async function get(route: string) {
        const handler = handlers.get(`GET ${route}`);
        if (!handler) throw new Error(`no GET ${route}`);
        const out: { status: number; body: any } = { status: 0, body: undefined };
        const res = { status: (c: number) => { out.status = c; return res; }, json: (b: unknown) => { out.body = b; }, header: () => res, send: () => undefined };
        await handler({ params: {}, query: {}, headers: { authorization: 'Bearer alice' }, method: 'GET', path: route }, res);
        expect(out.status, JSON.stringify(out.body)).toBe(200);
        return out.body.data;
    }
    return {
        messaging: services.get('messaging') as MessagingService,
        manifests,
        /** The kernel's public-origin resolver, as any plugin of this composition is handed it. */
        publicOrigins: () => publicOriginService(ctx),
        optionChannels: async () => (await get(PREFERENCE_OPTIONS_ROUTE)).channels.map((c: any) => c.value),
        optionTopics: async () => (await get(PREFERENCE_OPTIONS_ROUTE)).topics as Array<Record<string, unknown>>,
        myChannels: async () => (await get(MY_PREFERENCES_ROUTE)).channels.map((c: any) => c.channel),
    };
}

describe('the slack channel is known only where connector-slack is composed', () => {
    it('without a slack service: not known, not mounted, and neither preference door lists it', async () => {
        const c = await compose({ slack: false });
        expect(c.messaging.getKnownChannels().map((k) => k.id)).not.toContain('slack');
        expect(c.messaging.getChannel('slack')).toBeUndefined();
        expect(await c.optionChannels()).not.toContain('slack');
        expect(await c.myChannels()).not.toContain('slack');
        // The control: the channels the doors list are the service's own.
        expect(await c.optionChannels()).toContain('inbox');
        expect(await c.myChannels()).toContain('inbox');
    });

    it('with a slack service: known and mounted, and both preference doors list it', async () => {
        const c = await compose({ slack: true });
        expect(c.messaging.getKnownChannels()).toContainEqual({ id: 'slack', configured: true });
        expect(c.messaging.getChannel('slack')?.id).toBe('slack');
        expect(await c.optionChannels()).toContain('slack');
        expect(await c.myChannels()).toContain('slack');
    });
});

describe('the composed slack channel links the DM under the Console mount', () => {
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

    /**
     * Sends one approval DM through the mounted channel, over a confirmed link Slack answers; returns the posted text.
     * `registered` is an origin a plugin registers with the kernel's resolver AFTER the channel is mounted and
     * before the send; `env` is the address the environment names (`null`: none at all).
     */
    async function postedText(
        getConsoleUrl?: (path: string) => string,
        origin: { registered?: string; env?: string | null } = {},
    ): Promise<unknown> {
        vi.stubEnv('OS_AUTH_URL', origin.env === null ? undefined : origin.env ?? 'https://os.example.com');
        vi.stubEnv('BETTER_AUTH_URL', undefined);
        vi.stubEnv('OS_BASE_URL', undefined);
        const account = { id: 'acc_1', organizationId: ORG, displayName: 'Acme', externalId: 'T1', status: 'active' as const };
        const link = { id: 'l_1', accountId: 'acc_1', userId: USER, externalUserId: 'UALICE', state: 'confirmed' as const };
        const posted: Array<Record<string, unknown> | undefined> = [];
        vi.spyOn(SlackLinkStore.prototype, 'deliveryTarget').mockResolvedValue({ account, link } as never);
        vi.spyOn(SlackLinkStore.prototype, 'slackFor').mockResolvedValue((async (method: string, params?: Record<string, unknown>) => {
            if (method === 'chat.postMessage') posted.push(params);
            return { ok: true, status: 200, body: { ok: true, channel: { id: 'D1' }, ts: '1700.1' } };
        }) as never);
        const c = await compose({ slack: true, getConsoleUrl });
        if (origin.registered) c.publicOrigins().register('a plugin option', origin.registered);
        const result = await c.messaging.getChannel('slack')!.send({} as never, {
            channel: 'slack',
            recipient: USER,
            notification: { organizationId: ORG, title: 'Approve PO-7', body: '', recipients: [USER], actionUrl: '/system/approvals?request=r1' },
        });
        expect(result).toEqual({ ok: true, externalId: '1700.1' });
        expect(posted).toHaveLength(1);
        return posted[0]?.text;
    }

    const underConsoleMount = (path: string) => `http://localhost:3000/_console${path}`;

    it('with an auth service that composes Console pages: the link is under its mount', async () => {
        expect(await postedText(underConsoleMount)).toBe('*<https://os.example.com/_console/system/approvals?request=r1|Approve PO-7>*');
    });

    it('with an auth service that composes none: the link carries no mount, as before', async () => {
        expect(await postedText()).toBe('*<https://os.example.com/system/approvals?request=r1|Approve PO-7>*');
    });

    it('[#35844] an origin a plugin registered, with no address in the environment: the link is absolute under it', async () => {
        expect(await postedText(underConsoleMount, { registered: 'https://app.example.com/', env: null }))
            .toBe('*<https://app.example.com/_console/system/approvals?request=r1|Approve PO-7>*');
    });

    it('[#35844] a registered origin naming the environment\'s address in another spelling: one normalised origin', async () => {
        // A registration that names ANOTHER address than the environment is
        // refused at registration (core `public-origin.test.ts`), so the two
        // can only meet when they agree.
        expect(await postedText(underConsoleMount, { registered: 'https://APP.example.com:443/', env: 'https://app.example.com' }))
            .toBe('*<https://app.example.com/_console/system/approvals?request=r1|Approve PO-7>*');
    });

    it('[#35844] CONTROL: nothing registered and no address in the environment — the title carries no link', async () => {
        expect(await postedText(underConsoleMount, { env: null })).toBe('*Approve PO-7*');
    });
});

/** Setup's Integrations group as the meta door serves it: the shell plus every contribution the boot registered. */
function setupIntegrations(manifests: Array<{ id?: string; navigationContributions?: unknown[] }>) {
    const registry = new SchemaRegistry({ multiTenant: false, collisionPolicy: 'error' });
    (registry as any).logLevel = 'silent';
    registry.registerApp(structuredClone(SETUP_APP), '@objectstack/platform-objects');
    for (const m of manifests) {
        if (m.id && Array.isArray(m.navigationContributions)) registry.setPackageNavContributions(m.id, m.navigationContributions as any);
    }
    const group = (registry.getApp('setup') as any)?.navigation?.find((item: any) => item?.id === 'group_integrations_dev'); // named directly (#39058)
    return (group?.children ?? []) as Array<{ id: string; componentRef?: string; requiredPermissions?: string[] }>;
}

describe('Setup lists the Slack page only where connector-slack is composed', () => {
    it('the bundle is a valid manifest naming the console page and the capability the Slack admin doors ask', () => {
        expect(() => ManifestSchema.parse(SLACK_SETUP_UI_BUNDLE)).not.toThrow();
        expect(SLACK_SETUP_COMPONENT_REF).toBe('messaging:slack');
        expect(SLACK_ADMIN_CAPABILITY).toBe('setup.write');
        expect(PLATFORM_CAPABILITIES.find((c) => c.name === SLACK_ADMIN_CAPABILITY)?.scope).toBe('org');
    });

    it('with a slack service: the entry is registered once and served under Integrations', async () => {
        const c = await compose({ slack: true });
        expect(c.manifests.filter((m) => m.id === SLACK_SETUP_UI_BUNDLE.id)).toHaveLength(1);
        const entry = setupIntegrations(c.manifests).find((item) => item.id === 'nav_slack');
        expect(entry?.componentRef).toBe('messaging:slack');
        expect(entry?.requiredPermissions).toEqual(['setup.write']);
    });

    it('without a slack service: no entry is registered and Integrations serves none', async () => {
        const c = await compose({ slack: false });
        expect(c.manifests.map((m) => m.id)).not.toContain(SLACK_SETUP_UI_BUNDLE.id);
        expect(setupIntegrations(c.manifests).map((item) => item.id)).not.toContain('nav_slack');
        // The control: the same boot registered the messaging manifest, whose Setup entries it serves.
        expect(c.manifests.map((m) => m.id)).toContain('com.objectstack.service.messaging');
    });
});

describe('the plugin describes the topics it sends, and the door it mounts serves them', () => {
    it('serves the Slack link removal, in-app message, Change Owner and task assigned topics with label and description', async () => {
        const c = await compose({ slack: false });
        expect(c.messaging.notificationTopics.ids()).toEqual(
            ['messaging.slack_link_removed', 'org.announcement', 'record.owner_changed', 'task.assigned'],
        );
        const byValue = new Map((await c.optionTopics()).map((t) => [t.value, t]));
        expect(byValue.get('org.announcement')).toEqual({
            value: 'org.announcement',
            wildcard: false,
            sources: ['platform'],
            label: IN_APP_MESSAGE_TOPIC_DESCRIPTOR.label.fallback,
            description: IN_APP_MESSAGE_TOPIC_DESCRIPTOR.description.fallback,
        });
        for (const d of [SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR, CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR, TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR]) {
            expect(byValue.get(d.topic)).toMatchObject({ sources: ['platform'], label: d.label.fallback, description: d.description.fallback });
        }
        // CONTROL: a topic no feature of this composition registered is not offered at all;
        // the registry is the door's only platform source.
        expect(byValue.has('collab.mention')).toBe(false);
    });
});
