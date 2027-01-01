// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598, #43631, #43947, #44525] What a duplicate changes in a copied item, and what
 * the answer says of it. The judges are pinned on their own, then through
 * `duplicatePackage` with the save door stubbed, so what is asserted there is
 * the body each item is saved with and the answer the caller reads. The real
 * save door over a real store is `package-duplicate-public-form.dogfood.test.ts`,
 * `package-duplicate-webhook.dogfood.test.ts`, `package-duplicate-flow.dogfood.test.ts`
 * and `package-duplicate-job.dogfood.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
// The source under test loads this on first use; loaded here, no case's time limit pays for it.
import '@objectstack/lint';
import { DuplicatePackageResponseSchema } from '@objectstack/spec/api';
import { copiedAppNaming, switchedOffFlow, switchedOffJob, switchedOffWebhook, withoutPublicLink, withUniqueRuleNotes } from './package-duplicate-notes.js';
import { ObjectStackProtocolImplementation } from './protocol.js';

const SOURCE = 'com.example.desk';
const TARGET = 'com.example.desk2';
const NAME = 'Desk of the second team';
const LINK = '/forms/desk-contact';

const form = (key: string, sharing?: Record<string, unknown>) => ({
    name: `desk_ticket.${key}`,
    object: 'desk_ticket',
    title: `Form ${key}`,
    sections: [{ name: 'main', fields: [{ field: 'subject' }] }],
    ...(sharing ? { sharing } : {}),
});

const webhook = (name: string, more: Record<string, unknown> = {}) => ({
    name, label: `Tell ${name}`, object: 'desk_ticket', triggers: ['create'], url: 'https://hooks.example/desk?token=abc', ...more,
});

const flow = (name: string, type: string, start: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
    name, label: `Flow ${name}`, type, status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start', config: start }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
    ...more,
});
const ON_RECORD = { objectName: 'desk_ticket', triggerType: 'record-after-create' };
const EVERY_HOUR = { schedule: { type: 'cron', expression: '0 * * * *' } };
const ON_A_DATE = { timeRelative: { object: 'desk_ticket', dateField: 'due', offsetDays: [0] } };

const job = (name: string, more: Record<string, unknown> = {}) => ({
    name, label: `Job ${name}`, schedule: { type: 'interval', intervalMs: 60_000 }, pull: { mapping: 'desk_pull' }, ...more,
});

type Stored = readonly [type: string, name: string, body: unknown];

const OBJECT: Stored = ['object', 'desk_ticket', { name: 'desk_ticket', label: 'Ticket' }];
const APP: Stored = ['app', 'desk_app', { name: 'desk_app', label: 'Desk' }];

function duplicate(items: readonly Stored[], opts: { targetName?: string; refuse?: string; namespace?: string } = {}) {
    const namespace = opts.namespace ?? 'desk';
    const rows = items.map(([type, name, body], i) => ({
        id: `r_${i}`, type, name, organization_id: null, package_id: SOURCE, state: 'active', metadata: JSON.stringify(body),
    }));
    const engine = {
        find: vi.fn(async () => rows),
        registry: {
            getPackage: vi.fn(() => ({ manifest: { id: SOURCE, name: 'Desk', type: 'app', namespace, version: '1.0.0' } })),
            installPackage: vi.fn((manifest: unknown) => ({ manifest, status: 'installed', enabled: true })),
        },
    };
    const impl = new ObjectStackProtocolImplementation(engine as never, () => new Map());
    const saved = new Map<string, any>();
    vi.spyOn(impl, 'saveMetaItem').mockImplementation((async (request: { type: string; name: string; item: unknown }) => {
        if (request.name === opts.refuse) throw Object.assign(new Error('refused by the save door'), { status: 422, code: 'INVALID_METADATA' });
        saved.set(`${request.type}/${request.name}`, request.item);
        return { success: true };
    }) as never);
    return impl
        .duplicatePackage({ sourcePackageId: SOURCE, targetPackageId: opts.namespace ? `com.example.${namespace}2` : TARGET, ...(opts.targetName ? { targetName: opts.targetName } : {}) })
        .then((answer) => ({ answer, saved }));
}

describe('withoutPublicLink', () => {
    it.each([
        ['switched on', { enabled: true, allowAnonymous: true, publicLink: LINK }],
        ['switched off', { enabled: false, allowAnonymous: true, publicLink: LINK }],
        ['closed to anonymous visitors', { enabled: true, allowAnonymous: false, publicLink: LINK }],
    ])('takes the link of a form %s, and nothing else', (_state, sharing) => {
        const body = form('contact', sharing);
        const before = structuredClone(body);
        const out = withoutPublicLink({ type: 'form', name: body.name, body });
        const { publicLink: _link, ...kept } = sharing;
        expect(out?.body).toEqual({ ...body, sharing: kept });
        expect(out?.note).toEqual({
            type: 'form', name: 'desk_ticket.contact', code: 'form_public_link_removed', publicLink: LINK,
        });
        expect(body, 'the body handed in is left as it was').toEqual(before);
    });

    it('has nothing to say of a form that names no link, or of another type', () => {
        expect(withoutPublicLink({ type: 'form', name: 'desk_ticket.a', body: form('a') })).toBeUndefined();
        expect(withoutPublicLink({ type: 'form', name: 'desk_ticket.a', body: form('a', { enabled: true, publicLink: '' }) })).toBeUndefined();
        expect(withoutPublicLink({ type: 'page', name: 'desk_page', body: { sharing: { publicLink: LINK } } })).toBeUndefined();
    });
});

describe('switchedOffWebhook', () => {
    it.each([
        ['that says it is on', { isActive: true }],
        ['that says nothing, which is on', {}],
    ])('switches a webhook off %s, and changes nothing else', (_state, more) => {
        const body = webhook('desk_notify', more);
        const before = structuredClone(body);
        const out = switchedOffWebhook({ type: 'webhook', name: 'desk2_notify', body });
        expect(out?.body).toEqual({ ...body, isActive: false });
        // The receiver's address can carry a token: the note does not repeat it.
        expect(out?.note).toEqual({ type: 'webhook', name: 'desk2_notify', code: 'webhook_switched_off' });
        expect(body, 'the body handed in is left as it was').toEqual(before);
    });

    it('knows a stored plural type', () => {
        const body = webhook('desk_notify');
        expect(switchedOffWebhook({ type: 'webhooks', name: 'desk2_notify', body })).toEqual({
            body: { ...body, isActive: false },
            note: { type: 'webhooks', name: 'desk2_notify', code: 'webhook_switched_off' },
        });
    });

    it('has nothing to say of a webhook that is off already, or of another type', () => {
        expect(switchedOffWebhook({ type: 'webhook', name: 'desk2_notify', body: webhook('desk_notify', { isActive: false }) })).toBeUndefined();
        expect(switchedOffWebhook({ type: 'report', name: 'desk2_notify', body: webhook('desk_notify') })).toBeUndefined();
    });
});

describe('switchedOffFlow', () => {
    it.each([
        ['on a record', 'record_change', ON_RECORD],
        ['on a record, whatever its declared type', 'autolaunched', ON_RECORD],
        ['on a schedule', 'schedule', EVERY_HOUR],
        ['on a schedule its start node alone names', 'autolaunched', EVERY_HOUR],
        ['on a schedule its type alone names', 'schedule', {}],
        ['on a date of a record', 'schedule', { ...EVERY_HOUR, ...ON_A_DATE }],
        ['on a date of a record its start node alone names', 'autolaunched', ON_A_DATE],
    ])('switches a flow off that starts %s, and changes nothing else', (_start, type, start) => {
        const body = flow('desk_remind', type, start);
        const before = structuredClone(body);
        const out = switchedOffFlow({ type: 'flow', name: 'desk2_remind', body });
        expect(out?.body).toEqual({ ...body, status: 'obsolete' });
        expect(out?.note).toEqual({ type: 'flow', name: 'desk2_remind', code: 'flow_switched_off' }); // adr0112-ok: D6c the kind of a note in a 200 answer, not an error.code
        expect(body, 'the body handed in is left as it was').toEqual(before);
    });

    it.each([['draft', { status: 'draft' }], ['no status', { status: undefined }]])('switches a flow off that says %s: the engine runs it', (_says, more) => {
        const out = switchedOffFlow({ type: 'flow', name: 'desk2_remind', body: flow('desk_remind', 'record_change', ON_RECORD, more) });
        expect(out?.body.status).toBe('obsolete');
        expect(out?.note).toEqual({ type: 'flow', name: 'desk2_remind', code: 'flow_switched_off' }); // adr0112-ok: D6c the kind of a note in a 200 answer, not an error.code
    });

    it.each(['obsolete', 'invalid'])('has nothing to say of a flow that is off already (%s)', (status) => {
        expect(switchedOffFlow({ type: 'flow', name: 'desk2_remind', body: flow('desk_remind', 'record_change', ON_RECORD, { status }) })).toBeUndefined();
    });

    it.each([
        ['a person on a screen', 'screen', {}],
        ['another flow or an action', 'autolaunched', {}],
        ['an inbound post', 'api', { hookId: 'desk', secretRef: 'desk_hook' }],
        ['an inbound post its start node alone names', 'autolaunched', { triggerType: 'api', hookId: 'desk', secretRef: 'desk_hook' }],
    ])('has nothing to say of a flow that waits for %s', (_caller, type, start) => {
        expect(switchedOffFlow({ type: 'flow', name: 'desk2_remind', body: flow('desk_remind', type, start) })).toBeUndefined();
    });

    it('knows a stored plural type', () => {
        const body = flow('desk_remind', 'schedule', EVERY_HOUR);
        expect(switchedOffFlow({ type: 'flows', name: 'desk2_remind', body })?.note).toEqual({ type: 'flows', name: 'desk2_remind', code: 'flow_switched_off' });
    });

    it('has nothing to say of another type, or of a body that is no record', () => {
        expect(switchedOffFlow({ type: 'report', name: 'desk2_remind', body: flow('desk_remind', 'schedule', EVERY_HOUR) })).toBeUndefined();
        for (const body of [null, 'text', [], undefined]) expect(switchedOffFlow({ type: 'flow', name: 'desk2_remind', body })).toBeUndefined();
    });
});

describe('switchedOffJob', () => {
    it.each([
        ['that says it is on', { enabled: true }],
        ['that says nothing, which is on', {}],
        ['whatever it runs', { pull: undefined, body: { language: 'js', source: 'return 1;' } }],
    ])('switches a job off %s, and changes nothing else', (_state, more) => {
        const body = job('desk_sync', more);
        const before = structuredClone(body);
        const out = switchedOffJob({ type: 'job', name: 'desk2_sync', body });
        expect(out?.body).toEqual({ ...body, enabled: false });
        expect(out?.note).toEqual({ type: 'job', name: 'desk2_sync', code: 'job_switched_off' });
        expect(body, 'the body handed in is left as it was').toEqual(before);
    });

    it('knows a stored plural type', () => {
        const body = job('desk_sync');
        expect(switchedOffJob({ type: 'jobs', name: 'desk2_sync', body })).toEqual({
            body: { ...body, enabled: false },
            note: { type: 'jobs', name: 'desk2_sync', code: 'job_switched_off' },
        });
    });

    it('has nothing to say of a job that is off already, of another type, or of a body that is no record', () => {
        expect(switchedOffJob({ type: 'job', name: 'desk2_sync', body: job('desk_sync', { enabled: false }) })).toBeUndefined();
        expect(switchedOffJob({ type: 'report', name: 'desk2_sync', body: job('desk_sync') })).toBeUndefined();
        for (const body of [null, 'text', [], undefined]) expect(switchedOffJob({ type: 'job', name: 'desk2_sync', body })).toBeUndefined();
    });
});

describe('copiedAppNaming', () => {
    const copyName = (_type: string, name: string) => name.replace(/^desk_/, 'desk2_');
    const naming = (rows: Array<{ type: string; name: string }>, targetName: string | undefined = NAME) =>
        copiedAppNaming({ rows, targetName, copyName });
    const one = [{ type: 'app', name: 'desk_app' }];
    const bundle = { locale: 'zh-CN', apps: { desk2_app: { label: '服务台', navigation: { home: { label: '首页' } } }, crm: { label: '客户' } } };

    it('gives the one app the name, and takes the old label for it out of a translation', () => {
        const name = naming(one);
        expect(name('app', 'desk2_app', { name: 'desk2_app', label: 'Desk' })).toEqual({ name: 'desk2_app', label: NAME });
        expect(name('translation', 'desk2_zh', bundle)).toEqual({
            locale: 'zh-CN', apps: { desk2_app: { navigation: { home: { label: '首页' } } }, crm: { label: '客户' } },
        });
    });

    it.each([
        ['several apps', naming([...one, { type: 'app', name: 'desk_other' }])],
        ['no app', naming([])],
        ['no name given', copiedAppNaming({ rows: one, targetName: undefined, copyName })],
    ])('names nothing with %s', (_why, name) => {
        const app = { name: 'desk2_app', label: 'Desk' };
        expect(name('app', 'desk2_app', app)).toBe(app);
        expect(name('translation', 'desk2_zh', bundle)).toBe(bundle);
    });
});

describe('duplicatePackage of a package with public forms', () => {
    const OPEN = form('contact', { enabled: true, allowAnonymous: true, publicLink: LINK });
    const OFF = form('feedback', { enabled: false, allowAnonymous: true, publicLink: '/forms/desk-feedback' });
    const INNER = form('inner');
    const ITEMS: Stored[] = [OBJECT, APP, ['form', OPEN.name, OPEN], ['form', OFF.name, OFF], ['form', INNER.name, INNER]];

    it('succeeds, saves every form without its link, and notes each form that had one', async () => {
        const { answer, saved } = await duplicate(ITEMS, { targetName: NAME });
        expect(answer).toMatchObject({ success: true, copiedCount: 5, failedCount: 0, failed: [] });
        expect(answer.notes).toEqual([
            { type: 'form', name: 'desk2_ticket.contact', label: 'Form contact', code: 'form_public_link_removed', publicLink: LINK },
            { type: 'form', name: 'desk2_ticket.feedback', label: 'Form feedback', code: 'form_public_link_removed', publicLink: '/forms/desk-feedback' },
        ]);
        expect(saved.get('form/desk2_ticket.contact').sharing).toEqual({ enabled: true, allowAnonymous: true });
        expect(saved.get('form/desk2_ticket.feedback').sharing).toEqual({ enabled: false, allowAnonymous: true });
        expect(saved.get('form/desk2_ticket.inner')).not.toHaveProperty('sharing');
        expect(saved.get('app/desk2_app').label).toBe(NAME);
        // Every note is of an item the answer lists as copied, and the declared answer keeps it.
        for (const note of answer.notes ?? []) expect(answer.copied).toContainEqual({ type: note.type, name: note.name });
        expect(DuplicatePackageResponseSchema.parse(answer)).toEqual(answer);
    });

    it('notes the link the source form keeps, also where it is spelled with a renamed object\'s name', async () => {
        const links = ['/forms/desk_ticket', '/forms/desk_ticket-intake'];
        const forms = links.map((publicLink, i) => form(`f${i}`, { enabled: true, allowAnonymous: true, publicLink }));
        const { answer, saved } = await duplicate([OBJECT, ...forms.map((body): Stored => ['form', body.name, body])]);
        expect(answer.notes?.map((n) => n.publicLink)).toEqual(links);
        for (const body of forms) expect(saved.get(`form/${body.name.replace('desk_', 'desk2_')}`).sharing).toEqual({ enabled: true, allowAnonymous: true });
    });

    it('answers no `notes` when no form had a link', async () => {
        const { answer } = await duplicate([OBJECT, ['form', INNER.name, INNER]]);
        expect(answer.success).toBe(true);
        expect(answer).not.toHaveProperty('notes');
    });

    it('notes nothing of a form the save door refuses: it is in `failed[]` alone', async () => {
        const { answer } = await duplicate(ITEMS, { refuse: 'desk2_ticket.contact' });
        expect(answer).toMatchObject({ success: false, copiedCount: 4, failedCount: 1 });
        expect(answer.failed).toEqual([{ type: 'form', name: 'desk_ticket.contact', error: 'refused by the save door' }]);
        expect(answer.notes?.map((n) => n.name)).toEqual(['desk2_ticket.feedback']);
    });
});

describe('the label of a note is the one the item has in the copy (#44358)', () => {
    // The rename follows the object's API name into any text, a title included.
    const ACME: Stored = ['object', 'acme_order', { name: 'acme_order', label: 'Order' }];
    const TITLE = 'Check acme_order daily';
    const COPIED = 'Check acme2_order daily';
    const LINKED = { enabled: true, allowAnonymous: true, publicLink: LINK };
    const KINDS: ReadonlyArray<readonly [kind: string, type: string, key: 'label' | 'title', make: (title: unknown) => Record<string, unknown>]> = [
        ['a form link', 'form', 'title', (title) => ({ ...form('contact', LINKED), name: 'acme_order.contact', object: 'acme_order', title })],
        ['a webhook', 'webhook', 'label', (label) => webhook('acme_notify', { object: 'acme_order', label })],
        ['a flow', 'flow', 'label', (label) => flow('acme_remind', 'schedule', EVERY_HOUR, { label })],
        ['a job', 'job', 'label', (label) => job('acme_sync', { label })],
    ];

    it.each(KINDS)('%s: a title that spells the object', async (_kind, type, key, make) => {
        const body = make(TITLE);
        const { answer, saved } = await duplicate([ACME, [type, body.name as string, body]], { namespace: 'acme' });
        expect(answer.notes).toHaveLength(1);
        const [note] = answer.notes!;
        expect(note!.label).toBe(COPIED);
        expect(note!.label).toBe(saved.get(`${type}/${note!.name}`)[key]);
        expect(DuplicatePackageResponseSchema.parse(answer)).toEqual(answer);
    });

    it.each(KINDS)('%s: a title per language', async (_kind, type, key, make) => {
        const body = make({ en: TITLE, 'zh-CN': '每天检查 acme_order' });
        const { answer, saved } = await duplicate([ACME, [type, body.name as string, body]], { namespace: 'acme' });
        expect(answer.notes?.[0]?.label).toEqual({ en: COPIED, 'zh-CN': '每天检查 acme2_order' });
        expect(answer.notes?.[0]?.label).toEqual(saved.get(`${type}/${answer.notes![0]!.name}`)[key]);
    });

    it.each(KINDS)('%s: a title that does not spell it stays as authored', async (_kind, type, _key, make) => {
        const body = make('Check the orders daily');
        const { answer } = await duplicate([ACME, [type, body.name as string, body]], { namespace: 'acme' });
        expect(answer.notes?.map((n) => n.label)).toEqual(['Check the orders daily']);
    });

    it.each(KINDS)('%s: an item that has neither is noted without a label', async (_kind, type, _key, make) => {
        const body = make(undefined);
        const { answer } = await duplicate([ACME, [type, body.name as string, body]], { namespace: 'acme' });
        expect(answer.notes).toHaveLength(1);
        expect(answer.notes![0]).not.toHaveProperty('label');
    });

    it('a flow is noted by its label alone, and a form of a stored plural type by its title', async () => {
        const remind = flow('acme_remind', 'schedule', EVERY_HOUR, { title: 'Not read', label: TITLE });
        const contact = { ...form('contact', LINKED), name: 'acme_order.contact', object: 'acme_order', title: TITLE, label: 'Not read' };
        const { answer } = await duplicate([ACME, ['flow', remind.name, remind], ['forms', contact.name, contact]], { namespace: 'acme' });
        expect(answer.notes?.map((n) => [n.type, n.label])).toEqual([['flow', COPIED], ['forms', COPIED]]);
    });

    it('a form is noted by its title before its label, and keeps the address of the source', async () => {
        const body = { ...form('contact', { ...LINKED, publicLink: '/forms/acme_order' }), name: 'acme_order.contact', object: 'acme_order', title: TITLE, label: 'Form of acme_order' };
        const noTitle = { ...body, name: 'acme_order.other', title: undefined };
        const { answer } = await duplicate([ACME, ['form', body.name, body], ['form', noTitle.name, noTitle]], { namespace: 'acme' });
        expect(answer.notes?.map((n) => [n.label, n.publicLink])).toEqual([[COPIED, '/forms/acme_order'], ['Form of acme2_order', '/forms/acme_order']]);
    });
});

describe('duplicatePackage of a package with outbound webhooks', () => {
    const LIVE = webhook('desk_notify');
    const OFF = webhook('desk_quiet', { isActive: false });
    const ITEMS: Stored[] = [OBJECT, ['webhook', LIVE.name, LIVE], ['webhook', OFF.name, OFF]];

    it('copies every webhook switched off, and notes the one that was on', async () => {
        const { answer, saved } = await duplicate(ITEMS);
        expect(answer).toMatchObject({ success: true, copiedCount: 3, failedCount: 0 });
        expect(answer.notes).toEqual([{ type: 'webhook', name: 'desk2_notify', label: 'Tell desk_notify', code: 'webhook_switched_off' }]);
        expect(saved.get('webhook/desk2_notify')).toEqual({ ...LIVE, name: 'desk2_notify', object: 'desk2_ticket', isActive: false });
        expect(saved.get('webhook/desk2_quiet')).toEqual({ ...OFF, name: 'desk2_quiet', object: 'desk2_ticket' });
        for (const note of answer.notes ?? []) expect(answer.copied).toContainEqual({ type: note.type, name: note.name });
        expect(DuplicatePackageResponseSchema.parse(answer)).toEqual(answer);
    });

    it('notes forms and webhooks together, in the order they were written', async () => {
        const open = form('contact', { enabled: true, allowAnonymous: true, publicLink: LINK });
        const { answer } = await duplicate([...ITEMS, ['form', open.name, open]]);
        expect(answer.notes?.map((n) => n.code)).toEqual(['webhook_switched_off', 'form_public_link_removed']);
    });

    it('notes nothing of a webhook the save door refuses: it is in `failed[]` alone', async () => {
        const { answer } = await duplicate(ITEMS, { refuse: 'desk2_notify' });
        expect(answer.failed).toEqual([{ type: 'webhook', name: 'desk_notify', error: 'refused by the save door' }]);
        expect(answer).not.toHaveProperty('notes');
    });
});

describe('duplicatePackage of a package with flows', () => {
    const NOTIFY = flow('desk_notify', 'record_change', ON_RECORD);
    const NIGHTLY = flow('desk_nightly', 'schedule', EVERY_HOUR, { status: 'draft' });
    const OFF = flow('desk_quiet', 'record_change', ON_RECORD, { status: 'obsolete' });
    const CALLED = flow('desk_called', 'autolaunched', {});
    const ITEMS: Stored[] = [OBJECT, ...[NOTIFY, NIGHTLY, OFF, CALLED].map((f): Stored => ['flow', f.name, f])];

    it('copies every flow that starts by itself switched off and names it, and every other flow as it is', async () => {
        const { answer, saved } = await duplicate(ITEMS);
        expect(answer).toMatchObject({ success: true, copiedCount: 5, failedCount: 0 });
        expect(answer.notes).toEqual([
            { type: 'flow', name: 'desk2_notify', label: 'Flow desk_notify', code: 'flow_switched_off' },
            { type: 'flow', name: 'desk2_nightly', label: 'Flow desk_nightly', code: 'flow_switched_off' },
        ]);
        expect(saved.get('flow/desk2_notify')).toMatchObject({ status: 'obsolete', nodes: [{ config: { objectName: 'desk2_ticket' } }, {}] });
        expect(['desk2_nightly', 'desk2_quiet', 'desk2_called'].map((name) => saved.get(`flow/${name}`).status)).toEqual(['obsolete', 'obsolete', 'active']);
        for (const note of answer.notes ?? []) expect(answer.copied).toContainEqual({ type: note.type, name: note.name });
        expect(DuplicatePackageResponseSchema.parse(answer)).toEqual(answer);
    });

    it('notes nothing of a flow the save door refuses: it is in `failed[]` alone', async () => {
        const { answer } = await duplicate([OBJECT, ['flow', NOTIFY.name, NOTIFY]], { refuse: 'desk2_notify' });
        expect(answer.failed).toEqual([{ type: 'flow', name: 'desk_notify', error: 'refused by the save door' }]);
        expect(answer).not.toHaveProperty('notes');
    });
});

describe('duplicatePackage of a package with jobs', () => {
    const SYNC = job('desk_sync');
    const OFF = job('desk_quiet', { enabled: false });
    const ITEMS: Stored[] = [OBJECT, ['job', SYNC.name, SYNC], ['job', OFF.name, OFF]];

    it('copies every job switched off, and notes the one that was on', async () => {
        const { answer, saved } = await duplicate(ITEMS);
        expect(answer).toMatchObject({ success: true, copiedCount: 3, failedCount: 0 });
        expect(answer.notes).toEqual([{ type: 'job', name: 'desk2_sync', label: 'Job desk_sync', code: 'job_switched_off' }]);
        expect(saved.get('job/desk2_sync')).toMatchObject({ name: 'desk2_sync', schedule: SYNC.schedule, enabled: false });
        expect(saved.get('job/desk2_quiet').enabled).toBe(false);
        for (const note of answer.notes ?? []) expect(answer.copied).toContainEqual({ type: note.type, name: note.name });
        expect(DuplicatePackageResponseSchema.parse(answer)).toEqual(answer);
    });

    it('notes nothing of a job the save door refuses: it is in `failed[]` alone', async () => {
        const { answer } = await duplicate(ITEMS, { refuse: 'desk2_sync' });
        expect(answer.failed).toEqual([{ type: 'job', name: 'desk_sync', error: 'refused by the save door' }]);
        expect(answer).not.toHaveProperty('notes');
    });
});

describe('the unique rules of a copy that are not in force', () => {
    // Which rules are named, over real rows: `unique-over-duplicates-47365.dogfood.test.ts`.
    it('a database that cannot be read fails no copy: the answer is as it was, and the log says it is not known', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const definition = { name: 'desk2_ticket', fields: { code: { type: 'text', unique: true } } };
        const engine = {
            registry: { getObject: () => definition, getObjectContributors: () => [{ packageId: TARGET, definition }] },
            getDriverForObject: () => ({ detectManagedDrift: async () => { throw new Error('no connection'); } }),
        };
        const answer = { targetPackageId: TARGET, copied: [{ type: 'object', name: 'desk2_ticket' }, { type: 'flow', name: 'desk2_notify' }] };
        try {
            expect(await withUniqueRuleNotes(engine, answer)).toBe(answer);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0]?.[0])).toContain("'desk2_ticket'");
        } finally {
            warn.mockRestore();
        }
    });
});
