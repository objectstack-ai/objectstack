// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The preference options door, `GET /api/v1/messaging/preference-options`
 * (#30208 row 6, ruling E on #30527), driven through the handler it mounts:
 * the real platform resolver turns the request's bearer into an execution
 * context, and the stored topics are read from a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3) holding two organizations, on the `isolated`
 * posture.
 *
 *  - a member is served `*` first, then the topics the platform's features
 *    registered with the messaging service (with their label and description), the
 *    topics this environment's flow notify steps send under, and their own
 *    organization's stored topics, each with its sources; and `*` first, then
 *    every known channel, a known one with no transport marked not configured;
 *  - a topic stored in one organization never appears for another (the
 *    isolation pin, ablated once in the PR);
 *  - anonymous, a held sign-in and a query parameter are refused by envelope
 *    before anything is read; a source that cannot be read is a fault, never a
 *    partial list.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification } from '@objectstack/platform-objects';
import { ApiErrorSchema, envelopeViolations } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { createMemoryI18n, currentCredentialUseClient, hashApiKey } from '@objectstack/core';
import { PREFERENCE_OPTIONS_ROUTE, registerPreferenceOptionsRoutes } from './preference-options-routes.js';
import { MessagingService } from './messaging-service.js';
import { readPreferenceOptions } from './preference-options.js';
import { flowTopicNameSources, readFlowTopicNames } from './flow-topic-names.js';
import { TEMPLATE_CHANNELS } from './objects/notification-template.object.js';
import type { MessagingChannel } from './channel.js';
import type { NotificationTopicDescriptor, NotificationTopicI18n } from './notification-topic-registry.js';

const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

/** The sessions the fake auth service knows, by bearer token. */
const SESSIONS: Record<string, { userId: string; organizationId?: string; authGate?: { code: string; message: string } }> = {
    alice: { userId: 'usr_alice', organizationId: 'org_a' },
    bob: { userId: 'usr_bob', organizationId: 'org_b' },
    held: { userId: 'usr_alice', organizationId: 'org_a', authGate: { code: 'PASSWORD_EXPIRED', message: 'Your password has expired.' } },
};

/** Each caller's membership in the organization its sessions name. */
const MEMBERSHIPS = [
    { id: 'mem_alice', user_id: 'usr_alice', organization_id: 'org_a', role: 'member' },
    { id: 'mem_bob', user_id: 'usr_bob', organization_id: 'org_b', role: 'member' },
];

/** This environment's flows: a step naming its topic, a step naming none, a non-notify step. */
const FLOWS = [
    { name: 'deal_won', nodes: [{ id: 'n', type: 'notify', config: { topic: 'deal.won' } }, { id: 'e', type: 'end' }] },
    { item: { name: 'plain', nodes: [{ id: 'n', type: 'notify', config: {} }] } },
    { name: 'update', nodes: [{ id: 'u', type: 'update_record', config: { topic: 'not.a.notify.topic' } }] },
];

/** The email template the flow's step names, one item per language, as the protocol lists it. */
const WON_TEMPLATE = [
    { name: 'deal_won_mail', locale: 'en-US', label: 'Deal won' },
    { name: 'deal_won_mail', locale: 'zh-CN', label: '商机赢单' },
];

/** The one topic a sending feature of this composition registered. */
const REQUESTED = {
    topic: 'approval.requested',
    label: { fallback: 'Approval requested' },
    description: { fallback: 'A step of an approval opened; each approver is told.' },
};

/** A registered topic whose sender declared its variables. */
const REMINDER = {
    topic: 'approval.reminder',
    label: { fallback: 'Approval reminder' },
    description: { fallback: 'An approval step is still waiting; each approver is reminded.' },
    variables: [{ name: 'record_name', description: { fallback: 'The name of the record under approval.' } }],
};

/** A registered topic whose sender declared that it sends no variables. */
const ANNOUNCEMENT = {
    topic: 'org.announcement',
    label: { fallback: 'Announcement' },
    description: { fallback: 'An administrator sent a message to the organization.' },
    variables: [],
};

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
    vi.restoreAllMocks();
});

async function boot(): Promise<ObjectQL> {
    const ql = new ObjectQL({ logger: silent });
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, SysNotification]) {
        ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    }
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'isolated');
    for (const id of ['org_a', 'org_b']) await ql.insert('sys_organization', { id, name: id }, SYSTEM);
    engine = ql;
    return ql;
}

/** An event row stored in `organization`, as the emit path stores it. */
async function stored(ql: ObjectQL, organization: string, topic: string): Promise<void> {
    await ql.insert('sys_notification', { topic }, { context: { isSystem: true, tenantId: organization } as ExecutionContext });
}

function channel(id: string): MessagingChannel {
    return { id, send: async () => ({ status: 'sent' }) } as unknown as MessagingChannel;
}

interface DoorSetup {
    ql: ObjectQL;
    flows?: () => Promise<readonly unknown[] | undefined>;
    /** The `i18n` service the registered topics render through; none when absent. */
    i18n?: NotificationTopicI18n;
    /** The `settings` service the caller's reference localization is read through; none when absent. */
    settings?: unknown;
    /** The topics the composition's sending features register; the three above when absent. */
    topics?: readonly NotificationTopicDescriptor[];
    /** The served `email_template` list. */
    templates?: () => Promise<{ items: unknown[] }>;
}

function door(setup: DoorSetup) {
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
    // inbox and sms mounted; email known, its transport absent.
    const service = new MessagingService({ logger: silent });
    service.registerNotificationTopics(setup.topics ?? [REQUESTED, REMINDER, ANNOUNCEMENT]);
    service.registerChannel(channel('inbox'));
    service.registerChannelProvider('email', () => undefined);
    service.registerChannelProvider('sms', () => channel('sms'));

    const aggregate = vi.spyOn(setup.ql, 'aggregate');
    const flows = vi.fn(setup.flows ?? (async () => FLOWS));
    registerPreferenceOptionsRoutes(http as never, {
        // The resolver's grant reads: this caller holds no position or
        // permission set, and holds a current membership in the organization
        // its session names — under every tenancy posture the claim is kept
        // only while one backs it (ADR-0093 D8.1, as amended).
        getEngine: () => ({
            find: async (object: string, q: any = {}) => {
                if (object !== 'sys_member') return [];
                const rows = MEMBERSHIPS.filter((row) => Object.entries(q?.where ?? {}).every(([k, v]) => {
                    // Scalar equality only: a combinator is refused, never read as a field name.
                    if (k.startsWith('$')) throw new Error(`membership double: ${k} is not implemented`);
                    return (row as Record<string, unknown>)[k] === v;
                }));
                return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
            },
        }),
        getAuth: () => auth as never,
        tenancy: undefined,
        getSettings: () => setup.settings,
        knownChannels: () => service.getKnownChannels(),
        getData: () => setup.ql as never,
        readFlows: flows,
        registeredTopics: (locale) => service.notificationTopics.render(setup.i18n, locale),
        flowTopicNames: (steps, locale) =>
            readFlowTopicNames(
                flowTopicNameSources(<T>(name: string) =>
                    (name === 'protocol' && setup.templates ? { getMetaItemsForExecution: setup.templates } : undefined) as T | undefined),
                steps,
                locale,
            ),
    });

    async function call(opts: { bearer?: string; query?: Record<string, string>; acceptLanguage?: string } = {}) {
        const handler = handlers.get(`GET ${PREFERENCE_OPTIONS_ROUTE}`);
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
                query: opts.query ?? {},
                headers: {
                    ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}),
                    ...(opts.acceptLanguage ? { 'accept-language': opts.acceptLanguage } : {}),
                },
                method: 'GET',
                path: PREFERENCE_OPTIONS_ROUTE,
            },
            res,
        );
        expect(envelopeViolations(answer.body), JSON.stringify(answer.body)).toEqual([]);
        return answer;
    }

    return { call, aggregate, flows };
}

/** The refusal envelope's `code` and `status`, after checking the error parses as the declared `ApiError`. */
function envelope(answer: { status: number; body: any }): [unknown, number] {
    expect(answer.body?.success).toBe(false);
    expect(ApiErrorSchema.safeParse(answer.body.error).success, JSON.stringify(answer.body.error)).toBe(true);
    return [answer.body.error.code, answer.status];
}

const valuesOf = (list: Array<{ value: string }>) => list.map((o) => o.value);

describe('the preference options door — mounted', () => {
    it('registers exactly one route: GET /api/v1/messaging/preference-options', () => {
        const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn() };
        registerPreferenceOptionsRoutes(http as never, {} as never);
        expect(http.get.mock.calls.map((c) => c[0])).toEqual(['/api/v1/messaging/preference-options']);
        for (const verb of ['post', 'put', 'patch', 'delete', 'use'] as const) expect(http[verb]).not.toHaveBeenCalled();
    });
});

describe('the preference options door — the list', () => {
    it('serves * first, then every source, each topic once with all of its sources', async () => {
        const ql = await boot();
        await stored(ql, 'org_a', 'invoice.overdue');
        await stored(ql, 'org_a', 'invoice.overdue');
        await stored(ql, 'org_a', 'approval.requested'); // also a platform topic
        await stored(ql, 'org_a', 'deal.won'); // also a flow topic
        const d = door({ ql });

        const answer = await d.call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        expect(answer.body.success).toBe(true);
        const { topics, channels } = answer.body.data;

        expect(topics[0]).toEqual({ value: '*', wildcard: true, sources: [] });
        const rest = topics.slice(1);
        expect(valuesOf(rest)).toEqual([...valuesOf(rest)].sort());
        expect(new Set(valuesOf(topics)).size).toBe(topics.length);
        const byValue = new Map(rest.map((t: any) => [t.value, t]));
        expect(byValue.get('approval.requested')).toEqual({
            value: 'approval.requested',
            wildcard: false,
            sources: ['platform', 'stored'],
            label: REQUESTED.label.fallback,
            description: REQUESTED.description.fallback,
        });
        // `variables` is served only where the sender declared it: absent means "not declared yet"
        // (the generic variables apply), `[]` means the sender declared that it sends none.
        expect(byValue.get('approval.requested')).not.toHaveProperty('variables');
        expect((byValue.get('approval.reminder') as any).variables).toEqual([
            { name: 'record_name', description: 'The name of the record under approval.' },
        ]);
        expect((byValue.get('org.announcement') as any).variables).toEqual([]);
        // The registry is the only platform source: a topic no feature registered is not listed.
        expect(byValue.has('approval.approved')).toBe(false);
        expect(byValue.get('deal.won')).toEqual({ value: 'deal.won', wildcard: false, sources: ['flow', 'stored'] });
        // A notify step that names no topic sends under `notify`.
        expect(byValue.get('notify')).toEqual({ value: 'notify', wildcard: false, sources: ['flow'] });
        expect(byValue.get('invoice.overdue')).toEqual({ value: 'invoice.overdue', wildcard: false, sources: ['stored'] });
        // A topic on a step that is not a notify step is no notification topic.
        expect(byValue.has('not.a.notify.topic')).toBe(false);

        expect(channels).toEqual([
            { value: '*', wildcard: true, configured: true },
            { value: 'inbox', wildcard: false, configured: true },
            { value: 'email', wildcard: false, configured: false },
            { value: 'sms', wildcard: false, configured: true },
        ]);
    });

    it("a topic stored in one organization never appears for another", async () => {
        const ql = await boot();
        await stored(ql, 'org_a', 'org_a.secret_topic');
        await stored(ql, 'org_b', 'org_b.secret_topic');
        const d = door({ ql });

        const alice = valuesOf((await d.call({ bearer: 'alice' })).body.data.topics);
        const bob = valuesOf((await d.call({ bearer: 'bob' })).body.data.topics);
        expect(alice).toContain('org_a.secret_topic');
        expect(alice).not.toContain('org_b.secret_topic');
        expect(bob).toContain('org_b.secret_topic');
        expect(bob).not.toContain('org_a.secret_topic');
    });

    it('a kernel with no metadata protocol lists no flow topic and still answers', async () => {
        const ql = await boot();
        const d = door({ ql, flows: async () => undefined });
        const answer = await d.call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        expect(valuesOf(answer.body.data.topics)).not.toContain('deal.won');
        expect(valuesOf(answer.body.data.topics)).not.toContain('notify');
    });
});

describe("the preference options door — the topic texts in the caller's language", () => {
    /** A registered topic whose texts are catalog keys, as a sending feature's bundle contributes them. */
    const APPROVED = {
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

    const approved = (answer: { body: any }) =>
        (answer.body.data.topics as Array<{ value: string; label?: string; description?: string }>).find(
            (t) => t.value === 'approval.approved',
        );

    it('an Accept-Language: zh-CN request is answered the zh-CN label and description', async () => {
        const d = door({ ql: await boot(), i18n: bundles(), topics: [APPROVED] });
        const answer = await d.call({ bearer: 'alice', acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8' });
        expect(answer.status).toBe(200);
        expect(approved(answer)).toMatchObject({ label: '申请已批准', description: '一个审批申请已被批准。' });
    });

    it('a request with no Accept-Language and no localization setting is answered the default (English)', async () => {
        const d = door({ ql: await boot(), i18n: bundles(), topics: [APPROVED] });
        const answer = await d.call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        expect(approved(answer)).toMatchObject({ label: 'Request approved' });
    });

    it("with no Accept-Language, the organization's localization setting decides the language", async () => {
        const settings = {
            get: vi.fn(async (namespace: string, key: string) =>
                (namespace === 'localization' && key === 'locale' ? { value: 'zh-CN' } : undefined)),
        };
        const d = door({ ql: await boot(), i18n: bundles(), topics: [APPROVED], settings });
        const answer = await d.call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        expect(approved(answer)).toMatchObject({ label: '申请已批准' });
        // The request's own header still wins over the setting.
        const english = await d.call({ bearer: 'alice', acceptLanguage: 'en' });
        expect(approved(english)).toMatchObject({ label: 'Request approved' });
    });
});

describe("the preference options door — a flow topic's name", () => {
    const flows = async () => [
        { name: 'won', nodes: [{ id: 'n', type: 'notify', config: { topic: 'deal.won', template: 'deal_won_mail' } }] },
        { name: 'inline', nodes: [{ id: 'n', type: 'notify', config: { topic: 'deal.lost', title: 'Lost' } }] },
        // A flow may send under a platform topic; the platform's own words stay.
        { name: 'nudge', nodes: [{ id: 'n', type: 'notify', config: { topic: 'approval.reminder', template: 'deal_won_mail' } }] },
    ];

    it("is its template's, in the caller's language, with no description; every other topic is unchanged", async () => {
        const d = door({ ql: await boot(), flows, templates: async () => ({ items: WON_TEMPLATE }) });
        const topics = async (acceptLanguage: string) =>
            new Map<string, any>((await d.call({ bearer: 'alice', acceptLanguage })).body.data.topics.map((t: any) => [t.value, t]));
        const chinese = await topics('zh-CN,zh;q=0.9');
        expect(chinese.get('deal.won')).toEqual({ value: 'deal.won', wildcard: false, sources: ['flow'], label: '商机赢单' });
        expect(chinese.get('deal.lost')).toEqual({ value: 'deal.lost', wildcard: false, sources: ['flow'] });
        expect(chinese.get('approval.reminder')).toMatchObject({
            sources: ['platform', 'flow'],
            label: REMINDER.label.fallback,
            description: REMINDER.description.fallback,
        });
        expect((await topics('en')).get('deal.won')).toMatchObject({ label: 'Deal won' });
    });

    it('a template list that cannot be read is a fault, as the flow list is', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const d = door({ ql: await boot(), flows, templates: async () => { throw new Error('the template list could not be read'); } });
        expect(envelope(await d.call({ bearer: 'alice' }))).toEqual(['INTERNAL_ERROR', 500]);
        error.mockRestore();
    });
});

describe('the preference options door — refusals, before anything is read', () => {
    it('refuses an anonymous caller 401 UNAUTHENTICATED', async () => {
        const d = door({ ql: await boot() });
        expect(envelope(await d.call())).toEqual(['UNAUTHENTICATED', 401]);
        expect(d.aggregate).not.toHaveBeenCalled();
        expect(d.flows).not.toHaveBeenCalled();
    });

    it("refuses a held sign-in 403 with the policy's own code", async () => {
        const d = door({ ql: await boot() });
        expect(envelope(await d.call({ bearer: 'held' }))).toEqual(['PASSWORD_EXPIRED', 403]);
        expect(d.aggregate).not.toHaveBeenCalled();
    });

    it('refuses a query parameter 400 VALIDATION_ERROR naming it, never ignoring it', async () => {
        const d = door({ ql: await boot() });
        const answer = await d.call({ bearer: 'alice', query: { topic: 'approval' } });
        expect(envelope(answer)).toEqual(['VALIDATION_ERROR', 400]);
        expect(answer.body.error.message).toContain("'topic'");
        expect(d.aggregate).not.toHaveBeenCalled();
        expect(d.flows).not.toHaveBeenCalled();
    });

    it('answers a source it cannot read 500 INTERNAL_ERROR, never a partial list', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const d = door({ ql: await boot(), flows: async () => { throw new Error('the flow list could not be read'); } });
        const answer = await d.call({ bearer: 'alice' });
        expect(envelope(answer)).toEqual(['INTERNAL_ERROR', 500]);
        expect(answer.body.data).toBeUndefined();
        error.mockRestore();
    });
});

/**
 * [#39659] The template channel list: `templateChannels` is exactly
 * `TEMPLATE_CHANNELS`, the one spelling the template's
 * `channel_renders_template` rule is built from, so the console offers the
 * values that rule accepts and no copy of them exists in the answer's maker.
 */
describe('the preference options door — the template channels', () => {
    it('serves exactly TEMPLATE_CHANNELS, in its order, no wildcard, each with whether it can send', async () => {
        const ql = await boot();
        const answer = await door({ ql }).call({ bearer: 'alice' });
        expect(answer.status).toBe(200);
        const { templateChannels } = answer.body.data;

        expect(valuesOf(templateChannels)).toEqual([...TEMPLATE_CHANNELS]);
        // The harness mounts sms and knows email without a transport, so the
        // `configured` bit is read from the same known-channel read as `channels`.
        expect(templateChannels).toEqual([
            { value: 'email', wildcard: false, configured: false },
            { value: 'sms', wildcard: false, configured: true },
        ]);
        // `inbox` is a known, mounted channel, but no template is read for it.
        expect(valuesOf(templateChannels)).not.toContain('inbox');
        expect(valuesOf(templateChannels)).not.toContain('*');
    });

    it('a template channel the deployment does not know answers configured: false', async () => {
        const { templateChannels } = await readPreferenceOptions(
            { knownChannels: () => [], getData: () => undefined, readFlows: async () => undefined },
            undefined,
        );
        expect(templateChannels).toEqual(TEMPLATE_CHANNELS.map((value) => ({ value, wildcard: false, configured: false })));
    });

    it('is read from TEMPLATE_CHANNELS, never a copy: a third channel added there is served', async () => {
        vi.resetModules();
        vi.doMock('./objects/notification-template.object.js', async (importOriginal) => {
            const original = await importOriginal<typeof import('./objects/notification-template.object.js')>();
            return { ...original, TEMPLATE_CHANNELS: [...original.TEMPLATE_CHANNELS, 'whatsapp'] };
        });
        try {
            const fresh = await import('./preference-options.js');
            const { templateChannels } = await fresh.readPreferenceOptions(
                {
                    knownChannels: () => [{ id: 'whatsapp', configured: true }],
                    getData: () => undefined,
                    readFlows: async () => undefined,
                },
                undefined,
            );
            expect(valuesOf(templateChannels)).toEqual([...TEMPLATE_CHANNELS, 'whatsapp']);
            expect(templateChannels[templateChannels.length - 1]).toEqual({ value: 'whatsapp', wildcard: false, configured: true });
        } finally {
            vi.doUnmock('./objects/notification-template.object.js');
            vi.resetModules();
        }
    });
});

/** [#31898] A data engine that knows one API key, and records the client facts its use stamp runs with. */
function keyEngine31898(key: string, owner: string, stamps: unknown[]) {
    const keyHash = hashApiKey(key);
    return {
        find: async (object: string, q: any = {}) =>
            object === 'sys_api_key' && q?.where?.key === keyHash
                ? [{ id: 'key_31898', key: keyHash, user_id: owner, revoked: false, scopes: '[]', expires_at: '2999-01-01T00:00:00Z' }]
                : object === 'sys_user' && (q?.where?.id === owner || q?.where?.id?.$in?.includes?.(owner))
                    ? [{ id: owner }]
                    : [],
        findOne: async () => null,
        update: async () => {
            stamps.push(currentCredentialUseClient() ?? null);
            return {};
        },
    };
}

/** [#31898] The auth service's trust rule, recording what each door handed it. */
function trustRule31898(handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }>) {
    return (transport: { headers?: Record<string, unknown>; remoteAddress?: string }) => {
        handed.push(transport);
        return '203.0.113.7';
    };
}

const REQUEST_31898 = {
    headers: { 'user-agent': 'ci-agent/3.1', 'x-forwarded-for': '198.51.100.9' },
    remoteAddress: '10.0.0.5',
};

/**
 * [#31898] The door hands where the request came from to the key's use stamp:
 * the transport's peer and the headers go to the auth service's trust rule, and
 * the address it establishes is what the `credential_use` row records, with the
 * user agent. The door reads no forwarded header itself.
 */
describe('[#31898] the preference options door hands its client facts to the key\'s use stamp', () => {
    it('the stamp runs with the address the trust rule established from the peer, and the user agent', async () => {
        const stamps: unknown[] = [];
        const handed: Array<{ headers?: Record<string, unknown>; remoteAddress?: string }> = [];
        const handlers = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
        const http = {
            get: (path: string, handler: (req: unknown, res: unknown) => Promise<void>) => handlers.set(path, handler),
            post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), use: vi.fn(),
        };
        const KEY_31898 = 'osk_preference_options_31898';
        registerPreferenceOptionsRoutes(http as never, {
            getEngine: () => keyEngine31898(KEY_31898, 'u_key_31898', stamps),
            getAuth: () => ({ api: { getSession: async () => null }, resolveClientAddress: trustRule31898(handed) }) as never,
            tenancy: undefined,
            knownChannels: () => [],
            getData: () => undefined,
            readFlows: async () => [],
        });
        const res = { status: () => res, json: () => undefined, header: () => res, send: () => undefined };
        await handlers.get(PREFERENCE_OPTIONS_ROUTE)!(
            {
                params: {},
                query: {},
                headers: { ...REQUEST_31898.headers, 'x-api-key': KEY_31898 },
                remoteAddress: REQUEST_31898.remoteAddress,
                method: 'GET',
                path: PREFERENCE_OPTIONS_ROUTE,
            },
            res,
        );
        expect(handed).toHaveLength(1);
        expect(handed[0].remoteAddress).toBe('10.0.0.5');
        expect(handed[0].headers?.['x-forwarded-for'], 'handed over raw: the auth service decides whether it counts').toBe('198.51.100.9');
        expect(stamps).toEqual([{ ipAddress: '203.0.113.7', userAgent: 'ci-agent/3.1' }]);
    });
});
