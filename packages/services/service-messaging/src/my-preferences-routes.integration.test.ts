// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The caller's own notification preferences door,
 * `GET /api/v1/messaging/me/preferences` (rulings 6968686390 and 6969143776),
 * driven through the handler it mounts: the real platform resolver turns the
 * request's bearer into an execution context, the topic list is the real
 * preference options read, and the answer is the real `MessagingService`'s
 * resolver over a real `ObjectQL` / `SqlDriver` (better-sqlite3) holding two
 * organizations.
 *
 *  - the answer is the person's EFFECTIVE preferences, cell by cell equal to
 *    what `emit`'s filter decides for them (one implementation);
 *  - each cell says where it comes from: their row, the organization's
 *    default, the built-in default, or a mandatory topic;
 *  - nothing of another person, or of another organization, leaves the door:
 *    no row of theirs, no id, and no value of theirs decides a cell;
 *  - anonymous, a held sign-in and any query parameter are refused by
 *    envelope before anything is read; a source that cannot be read is a
 *    fault, never an "everything on" answer.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import { ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { MY_PREFERENCES_ROUTE, registerMyPreferencesRoutes } from './my-preferences-routes.js';
import { MessagingService } from './messaging-service.js';
import { EFFECTIVE_PREFERENCES_READ_CAP } from './preference-resolver.js';
import { flowTopicNameSources, readFlowTopicNames } from './flow-topic-names.js';
import { NotificationPreference } from './objects/notification-preference.object.js';
import type { MessagingChannel } from './channel.js';
import type { NotificationTopicDescriptor, NotificationTopicI18n } from './notification-topic-registry.js';

const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = { name: 'sys_user', label: 'User', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } } };
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

const ALICE = 'usr_alice';
const BOB = 'usr_bob';

/** The sessions the fake auth service knows, by bearer token. */
const SESSIONS: Record<string, { userId: string; organizationId?: string; authGate?: { code: string; message: string } }> = {
    alice: { userId: ALICE, organizationId: 'org_a' },
    nobody: { userId: 'usr_loner' },
    held: { userId: ALICE, organizationId: 'org_a', authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } },
};

const MEMBERSHIPS = [{ id: 'mem_alice', user_id: ALICE, organization_id: 'org_a', role: 'member' }];

/** Topics `security.*` are mandatory on this deployment. */
const MANDATORY = ['security.'];

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
    vi.restoreAllMocks();
});

const sys = (organization: string) => ({ context: { isSystem: true, tenantId: organization } as ExecutionContext });

async function boot(): Promise<ObjectQL> {
    const ql = new ObjectQL({ logger: silent });
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, SYS_USER, SysNotification, NotificationPreference]) {
        ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    }
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'isolated');
    for (const id of ['org_a', 'org_b']) await ql.insert('sys_organization', { id, name: id }, { context: { isSystem: true } as ExecutionContext });
    for (const id of [ALICE, BOB]) await ql.insert('sys_user', { id, name: id, email: `${id}@example.test` }, { context: { isSystem: true } as ExecutionContext });
    engine = ql;
    return ql;
}

/** A preference row stored in `organization`, as the Setup grid or the person writes it. */
async function pref(ql: ObjectQL, organization: string, row: Record<string, unknown>): Promise<string> {
    return String((await ql.insert('sys_notification_preference', row, sys(organization))).id);
}

/** `count` rows of `user`'s in `organization`, one per topic `PREFIX.N`, written in chunks the driver can bind. */
async function bulk(ql: ObjectQL, organization: string, user: string, count: number, prefix = 'bulk'): Promise<void> {
    const rows = Array.from({ length: count }, (_, i) => ({ user_id: user, topic: `${prefix}.${i}`, channel: 'inbox', enabled: false }));
    for (let i = 0; i < rows.length; i += 500) await ql.insert('sys_notification_preference', rows.slice(i, i + 500), sys(organization));
}

function channel(id: string): MessagingChannel {
    return { id, send: async () => ({ status: 'sent' }) } as unknown as MessagingChannel;
}

function door(
    ql: ObjectQL,
    opts: {
        failFlows?: boolean;
        /** The `i18n` service the registered topic texts render through; none when absent. */
        i18n?: NotificationTopicI18n;
        /** The `settings` service the caller's reference localization is read through; none when absent. */
        settings?: unknown;
        /** Topics registered beside the four below. */
        topics?: NotificationTopicDescriptor[];
        /** The environment's flows; none when absent. */
        flows?: unknown[];
        /** The served `email_template` items. */
        templates?: unknown[];
    } = {},
) {
    const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const http = {
        get: vi.fn((path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(`GET ${path}`, handler)),
        post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn(),
    };
    const auth = {
        api: {
            getSession: vi.fn(async (input: { headers: Headers }) => {
                const bearer = input.headers.get('authorization')?.replace(/^Bearer /, '');
                const s = bearer ? SESSIONS[bearer] : undefined;
                if (!s) return null;
                return {
                    user: { id: s.userId, email: `${s.userId}@example.test`, ...(s.authGate ? { authGate: s.authGate } : {}) },
                    session: { id: `ses_${bearer}`, userId: s.userId, activeOrganizationId: s.organizationId },
                };
            }),
        },
    };
    // inbox mounted; email known, its transport absent.
    const service = new MessagingService({ logger: silent, getData: () => ql as never, mandatoryTopics: MANDATORY });
    // The topics the platform's sending features would register at boot.
    service.registerNotificationTopics(
        ['approval.comment', 'approval.reminder', 'approval.requested', 'security.access_upgrade'].map((topic) => ({
            topic,
            label: { fallback: topic },
            description: { fallback: `When ${topic} fires.` },
        })),
    );
    if (opts.topics) service.registerNotificationTopics(opts.topics);
    service.registerChannel(channel('inbox'));
    service.registerChannelProvider('email', () => undefined);

    const find = vi.spyOn(ql, 'find');
    const effective = vi.spyOn(service, 'effectivePreferencesFor');
    registerMyPreferencesRoutes(http as never, {
        getEngine: () => ({
            find: async (object: string, q: any = {}) => {
                if (object !== 'sys_member') return [];
                const rows = MEMBERSHIPS.filter((row) => Object.entries(q?.where ?? {}).every(([k, v]) => {
                    if (k.startsWith('$')) throw new Error(`membership double: ${k} is not implemented`);
                    return (row as Record<string, unknown>)[k] === v;
                }));
                return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
            },
        }),
        getAuth: () => auth as never,
        tenancy: undefined,
        getSettings: () => opts.settings,
        knownChannels: () => service.getKnownChannels(),
        getData: () => ql as never,
        readFlows: async () => {
            if (opts.failFlows) throw new Error('the flow list could not be read');
            return opts.flows ?? [];
        },
        registeredTopics: (locale) => service.notificationTopics.render(opts.i18n, locale),
        flowTopicNames: (steps, locale) =>
            readFlowTopicNames(
                flowTopicNameSources(<T>(name: string) =>
                    (name === 'protocol' ? { getMetaItemsForExecution: async () => ({ items: opts.templates ?? [] }) } : undefined) as T | undefined),
                steps,
                locale,
            ),
        effectivePreferences: (userId, organizationId, topics, channels) =>
            service.effectivePreferencesFor(userId, organizationId, topics, channels),
    });

    async function call(o: { bearer?: string; query?: Record<string, string>; acceptLanguage?: string } = {}) {
        const handler = handlers.get(`GET ${MY_PREFERENCES_ROUTE}`);
        if (!handler) throw new Error('the door mounted no GET handler at its route');
        const answer: { status: number; body: any } = { status: 0, body: undefined };
        const res = {
            status: (code: number) => { answer.status = code; return res; },
            json: (body: unknown) => { answer.body = body; },
            header: () => res,
            send: () => undefined,
        };
        await handler(
            {
                params: {},
                query: o.query ?? {},
                headers: {
                    ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}),
                    ...(o.acceptLanguage ? { 'accept-language': o.acceptLanguage } : {}),
                },
                method: 'GET',
                path: MY_PREFERENCES_ROUTE,
            },
            res,
        );
        expect(envelopeViolations(answer.body), JSON.stringify(answer.body)).toEqual([]);
        return answer;
    }

    return { call, find, effective, service };
}

function envelope(answer: { status: number; body: any }): [unknown, number] {
    expect(answer.body?.success).toBe(false);
    expect(ApiErrorSchema.safeParse(answer.body.error).success, JSON.stringify(answer.body.error)).toBe(true);
    return [answer.body.error.code, answer.status];
}

const topicOf = (data: any, topic: string) => data.topics.find((t: any) => t.topic === topic);
const cellOf = (data: any, topic: string, ch: string) => topicOf(data, topic)?.channels.find((c: any) => c.channel === ch);

describe('the caller\'s own preferences door — mounted', () => {
    it('registers exactly one route: GET /api/v1/messaging/me/preferences', () => {
        const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn() };
        registerMyPreferencesRoutes(http as never, {} as never);
        expect(http.get.mock.calls.map((c) => c[0])).toEqual(['/api/v1/messaging/me/preferences']);
        for (const verb of ['post', 'put', 'patch', 'delete', 'use'] as const) expect(http[verb]).not.toHaveBeenCalled();
    });
});

describe('the caller\'s own preferences door — the effective matrix', () => {
    it('answers each cell with its value and where it comes from, and the general settings', async () => {
        const ql = await boot();
        // The organization's defaults.
        await pref(ql, 'org_a', { topic: 'approval.reminder', channel: 'email', enabled: false });
        await pref(ql, 'org_a', { topic: 'approval.comment', channel: '*', enabled: false });
        await pref(ql, 'org_a', { topic: '*', channel: '*', enabled: true, digest: 'daily' });
        // Alice's own rows.
        const ownReminder = await pref(ql, 'org_a', { user_id: ALICE, topic: 'approval.reminder', channel: 'inbox', enabled: false });
        const ownMandatory = await pref(ql, 'org_a', { user_id: ALICE, topic: 'security.access_upgrade', channel: 'email', enabled: false });
        const ownCustom = await pref(ql, 'org_a', { user_id: ALICE, topic: 'custom.only_mine', channel: 'slack', enabled: false });
        const d = door(ql);

        const answer = await d.call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        const data = answer.body.data;

        // Columns: every known channel, then a channel only her own rows name.
        expect(data.channels).toEqual([
            { channel: 'inbox', configured: true },
            { channel: 'email', configured: false },
            { channel: 'slack', configured: false },
        ]);
        // Rows: `*` first, the catalogue, then a topic only her own rows name.
        expect(data.topics[0]).toMatchObject({ topic: '*', wildcard: true, mandatory: false });
        expect(data.topics.at(-1)).toMatchObject({ topic: 'custom.only_mine', wildcard: false });
        for (const t of data.topics) expect(t.channels.map((c: any) => c.channel)).toEqual(['inbox', 'email', 'slack']);

        expect(cellOf(data, 'approval.reminder', 'inbox')).toEqual({ channel: 'inbox', enabled: false, source: 'own', ownRowId: ownReminder });
        expect(cellOf(data, 'approval.reminder', 'email')).toEqual({ channel: 'email', enabled: false, source: 'default' });
        expect(cellOf(data, 'approval.comment', 'inbox')).toEqual({ channel: 'inbox', enabled: false, source: 'default' });
        expect(cellOf(data, 'approval.requested', 'inbox')).toEqual({ channel: 'inbox', enabled: true, source: 'default' });
        expect(cellOf(data, 'custom.only_mine', 'slack')).toEqual({ channel: 'slack', enabled: false, source: 'own', ownRowId: ownCustom });
        // A mandatory topic is on, whatever her row says, and still offers her row's id.
        expect(topicOf(data, 'security.access_upgrade').mandatory).toBe(true);
        expect(cellOf(data, 'security.access_upgrade', 'email')).toEqual({ channel: 'email', enabled: true, source: 'mandatory', ownRowId: ownMandatory });

        expect(data.general).toEqual({
            enabled: { value: true, source: 'default' },
            digest: { value: 'daily', source: 'default' },
            quietHours: { value: null, source: 'builtin' },
        });
    });

    it("her own general (*, *) row carries her quiet hours, and decides every cell no more specific row of hers decides", async () => {
        const ql = await boot();
        await pref(ql, 'org_a', { topic: 'approval.reminder', channel: 'email', enabled: false });
        await pref(ql, 'org_a', { topic: '*', channel: '*', enabled: true, digest: 'daily' });
        const ownGeneral = await pref(ql, 'org_a', {
            user_id: ALICE, topic: '*', channel: '*', enabled: true,
            quiet_hours: { tz: 'Europe/Berlin', start: '22:00', end: '07:00' },
        });
        const data = (await door(ql).call({ bearer: 'alice' })).body.data;
        expect(data.general).toEqual({
            ownRowId: ownGeneral,
            enabled: { value: true, source: 'own' },
            digest: { value: 'daily', source: 'default' },
            quietHours: { value: { tz: 'Europe/Berlin', start: '22:00', end: '07:00' }, source: 'own' },
        });
        // A person's rows come before the organization's in the lookup, so her (*, *) row
        // decides even where the default names the exact topic and channel.
        expect(cellOf(data, 'approval.reminder', 'email')).toEqual({ channel: 'email', enabled: true, source: 'own' });
    });

    it('with no row at all every cell is the built-in default: on', async () => {
        const ql = await boot();
        const data = (await door(ql).call({ bearer: 'alice' })).body.data;
        for (const t of data.topics) {
            for (const c of t.channels) expect(c).toEqual({ channel: c.channel, enabled: true, source: t.mandatory ? 'mandatory' : 'builtin' });
        }
        expect(data.general).toEqual({
            enabled: { value: true, source: 'builtin' },
            digest: { value: 'none', source: 'builtin' },
            quietHours: { value: null, source: 'builtin' },
        });
    });

    it('every cell equals what emit\'s filter decides for her (one implementation)', async () => {
        const ql = await boot();
        await pref(ql, 'org_a', { topic: 'collab.mention', channel: 'email', enabled: false });
        await pref(ql, 'org_a', { topic: '*', channel: 'inbox', enabled: false });
        await pref(ql, 'org_a', { user_id: ALICE, topic: 'collab.mention', channel: '*', enabled: true });
        await pref(ql, 'org_a', { user_id: ALICE, topic: 'approval.requested', channel: 'email', enabled: false });
        await pref(ql, 'org_a', { user_id: ALICE, topic: 'security.access_upgrade', channel: '*', enabled: false });
        const d = door(ql);
        const data = (await d.call({ bearer: 'alice' })).body.data;
        const resolver = (d.service as any).preferences;
        const channels = data.channels.map((c: any) => c.channel);
        for (const t of data.topics) {
            const [target] = await resolver.filter([ALICE], channels, { topic: t.topic, organizationId: 'org_a' });
            const accepted = target?.channels ?? [];
            expect(t.channels.filter((c: any) => c.enabled).map((c: any) => c.channel), t.topic).toEqual(accepted);
        }
    });

    it("nothing of another person or another organization leaves the door", async () => {
        const ql = await boot();
        const bobs = await pref(ql, 'org_a', { user_id: BOB, topic: 'deal.won', channel: 'inbox', enabled: false });
        const bobsGeneral = await pref(ql, 'org_a', { user_id: BOB, topic: '*', channel: '*', enabled: false, digest: 'weekly' });
        await pref(ql, 'org_b', { topic: 'approval.requested', channel: 'inbox', enabled: false });
        await pref(ql, 'org_b', { topic: '*', channel: '*', enabled: true, digest: 'weekly' });
        await pref(ql, 'org_b', { user_id: ALICE, topic: 'approval.requested', channel: 'email', enabled: false });
        const d = door(ql);
        const answer = await d.call({ bearer: 'alice' });
        const text = JSON.stringify(answer.body);
        for (const leaked of [BOB, bobs, bobsGeneral, 'deal.won']) expect(text).not.toContain(leaked);
        const data = answer.body.data;
        expect(cellOf(data, 'approval.requested', 'inbox')).toEqual({ channel: 'inbox', enabled: true, source: 'builtin' });
        expect(cellOf(data, 'approval.requested', 'email')).toEqual({ channel: 'email', enabled: true, source: 'builtin' });
        expect(data.general.digest).toEqual({ value: 'none', source: 'builtin' });
        // Only what the answer needs is read, by equality under the caller's
        // organization term: her own rows and the default's (both stored
        // spellings of the empty reference). No other person's row is read.
        const prefReads = d.find.mock.calls.filter((c) => c[0] === 'sys_notification_preference');
        expect(prefReads.map((c) => (c[1] as any).where)).toEqual([
            { organization_id: 'org_a', user_id: ALICE },
            { organization_id: 'org_a', user_id: null },
            { organization_id: 'org_a', user_id: '' },
        ]);
    });

    it("an organization with more rows than one read's cap still answers the caller's own row, with its id", async () => {
        const ql = await boot();
        // Bob holds more rows than a read may answer on EACH side of Alice's
        // row and the default's, so a capped read of the whole organization
        // misses them in insertion order and in its reverse alike.
        await bulk(ql, 'org_a', BOB, EFFECTIVE_PREFERENCES_READ_CAP + 1);
        await pref(ql, 'org_a', { topic: 'approval.requested', channel: 'email', enabled: false });
        const alices = await pref(ql, 'org_a', { user_id: ALICE, topic: 'approval.requested', channel: 'inbox', enabled: false });
        await bulk(ql, 'org_a', BOB, EFFECTIVE_PREFERENCES_READ_CAP + 1, 'late');
        const answer = await door(ql).call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        const data = answer.body.data;
        expect(cellOf(data, 'approval.requested', 'inbox')).toEqual({ channel: 'inbox', enabled: false, source: 'own', ownRowId: alices });
        expect(cellOf(data, 'approval.requested', 'email')).toEqual({ channel: 'email', enabled: false, source: 'default' });
        expect(JSON.stringify(data)).not.toContain('bulk.');
        expect(JSON.stringify(data)).not.toContain('late.');
    }, 120_000);

    it('a caller with no organization reads no preference row, and is answered the built-in defaults', async () => {
        const ql = await boot();
        await pref(ql, 'org_a', { topic: '*', channel: '*', enabled: false });
        const d = door(ql);
        const answer = await d.call({ bearer: 'nobody' });
        expect(answer.status).toBe(200);
        expect(d.find.mock.calls.filter((c) => c[0] === 'sys_notification_preference')).toEqual([]);
        expect(answer.body.data.general.enabled).toEqual({ value: true, source: 'builtin' });
    });
});

describe("the caller's own preferences door — the topic texts in the caller's language", () => {
    /** A registered topic whose texts are catalog keys, as a sending feature's bundle contributes them. */
    const APPROVED: NotificationTopicDescriptor = {
        topic: 'approval.approved',
        label: { key: 'messaging.topics.approval_approved.label', fallback: 'Request approved' },
        description: { key: 'messaging.topics.approval_approved.description', fallback: 'An approval request was approved.' },
    };

    /** The `i18n` service with the sender's zh-CN bundle loaded, and an `en` one beside it. */
    function bundles() {
        const i18n = createMemoryI18n();
        const texts = (label: string, description: string) => ({
            messaging: { topics: { approval_approved: { label, description } } },
        });
        i18n.loadTranslations('en', texts('Request approved', 'An approval request was approved.'));
        i18n.loadTranslations('zh-CN', texts('申请已批准', '一个审批申请已被批准。'));
        return i18n;
    }

    it('an Accept-Language: zh-CN request is answered each registered topic with its zh-CN label and description', async () => {
        const ql = await boot();
        await pref(ql, 'org_a', { user_id: ALICE, topic: 'custom.only_mine', channel: 'inbox', enabled: false });
        const answer = await door(ql, { i18n: bundles(), topics: [APPROVED] }).call({ bearer: 'alice', acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8' });
        expect(answer.status).toBe(200);
        const data = answer.body.data;
        expect(topicOf(data, 'approval.approved')).toMatchObject({ label: '申请已批准', description: '一个审批申请已被批准。' });
        // A registered topic whose texts have no catalog key keeps its registered fallback.
        expect(topicOf(data, 'approval.reminder')).toMatchObject({ label: 'approval.reminder', description: 'When approval.reminder fires.' });
        // `*` and a topic no feature registered carry no text at all: the page names them itself.
        for (const topic of ['*', 'custom.only_mine']) {
            expect(Object.keys(topicOf(data, topic)), topic).not.toContain('label');
            expect(Object.keys(topicOf(data, topic)), topic).not.toContain('description');
        }
    });

    it('a request with no Accept-Language and no localization setting is answered the default (English)', async () => {
        const answer = await door(await boot(), { i18n: bundles(), topics: [APPROVED] }).call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        expect(topicOf(answer.body.data, 'approval.approved')).toMatchObject({ label: 'Request approved', description: 'An approval request was approved.' });
    });

    it("with no Accept-Language, the organization's localization setting decides the language", async () => {
        const settings = {
            get: vi.fn(async (namespace: string, key: string) =>
                (namespace === 'localization' && key === 'locale' ? { value: 'zh-CN' } : undefined)),
        };
        const d = door(await boot(), { i18n: bundles(), topics: [APPROVED], settings });
        expect(topicOf((await d.call({ bearer: 'alice' })).body.data, 'approval.approved')).toMatchObject({ label: '申请已批准' });
        // The request's own header still wins over the setting.
        expect(topicOf((await d.call({ bearer: 'alice', acceptLanguage: 'en' })).body.data, 'approval.approved')).toMatchObject({ label: 'Request approved' });
    });
});

describe("the caller's own preferences door — a flow topic's name", () => {
    it("is its template's, in the caller's language, and carries no description; one with no template has its key alone", async () => {
        const d = door(await boot(), {
            flows: [{
                name: 'won',
                nodes: [
                    { id: 'a', type: 'notify', config: { topic: 'deal.won', template: 'deal_won_mail' } },
                    { id: 'b', type: 'notify', config: { topic: 'deal.lost', title: 'Lost' } },
                ],
            }],
            templates: [
                { name: 'deal_won_mail', locale: 'en-US', label: 'Deal won' },
                { name: 'deal_won_mail', locale: 'zh-CN', label: '商机赢单' },
            ],
        });
        const { data } = (await d.call({ bearer: 'alice', acceptLanguage: 'zh-CN,zh;q=0.9' })).body;
        expect(topicOf(data, 'deal.won')).toMatchObject({ label: '商机赢单' });
        expect(topicOf(data, 'deal.won')).not.toHaveProperty('description');
        expect(topicOf(data, 'deal.lost')).not.toHaveProperty('label');
        expect(topicOf(data, 'approval.reminder')).toMatchObject({ label: 'approval.reminder', description: 'When approval.reminder fires.' });
        const english = (await d.call({ bearer: 'alice', acceptLanguage: 'en' })).body.data;
        expect(topicOf(english, 'deal.won')).toMatchObject({ label: 'Deal won' });
    });
});

describe('the caller\'s own preferences door — refusals, before anything is read', () => {
    it('refuses an anonymous caller 401 UNAUTHENTICATED', async () => {
        const d = door(await boot());
        expect(envelope(await d.call())).toEqual(['UNAUTHENTICATED', 401]);
        expect(d.effective).not.toHaveBeenCalled();
    });

    it("refuses a held sign-in 403 with the policy's own code", async () => {
        const d = door(await boot());
        expect(envelope(await d.call({ bearer: 'held' }))).toEqual(['PASSWORD_EXPIRED', 403]);
        expect(d.effective).not.toHaveBeenCalled();
    });

    it('refuses any query parameter 400 VALIDATION_ERROR naming it — there is no asking about another person', async () => {
        const d = door(await boot());
        const answer = await d.call({ bearer: 'alice', query: { user: BOB } });
        expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
        expect(answer.body.error.message).toContain("'user'");
        expect(d.effective).not.toHaveBeenCalled();
        expect(d.find).not.toHaveBeenCalled();
    });

    it('answers a source it cannot read 500 INTERNAL_ERROR, never an "everything on" answer', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const d = door(await boot(), { failFlows: true });
        const answer = await d.call({ bearer: 'alice' });
        expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
        expect(answer.body.data).toBeUndefined();
        error.mockRestore();
    });

    it("answers a read past the cap 500 INTERNAL_ERROR, never a partial matrix: the caller's own rows exceed it", async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const ql = await boot();
        await bulk(ql, 'org_a', ALICE, EFFECTIVE_PREFERENCES_READ_CAP + 1);
        const answer = await door(ql).call({ bearer: 'alice' });
        expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
        expect(answer.body.data).toBeUndefined();
        error.mockRestore();
    }, 120_000);

    it('answers a preference read that fails 500 INTERNAL_ERROR: the matrix never fails open', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const ql = await boot();
        const d = door(ql);
        d.find.mockImplementation(async (object: string) => {
            if (object === 'sys_notification_preference') throw new Error('no such table');
            return [];
        });
        const answer = await d.call({ bearer: 'alice' });
        expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
        error.mockRestore();
    });
});
