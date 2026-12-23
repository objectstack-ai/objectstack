// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598] What a duplicate changes in a copied item, and what the answer says
 * of it. The two judges are pinned on their own, then through
 * `duplicatePackage` with the save door stubbed, so what is asserted there is
 * the body each item is saved with and the answer the caller reads. The real
 * save door over a real store is `package-duplicate-public-form.dogfood.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest';
// The source under test loads this on first use; loaded here, no case's time limit pays for it.
import '@objectstack/lint';
import { DuplicatePackageResponseSchema } from '@objectstack/spec/api';
import { copiedAppNaming, withoutPublicLink } from './package-duplicate-notes.js';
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

type Stored = readonly [type: string, name: string, body: unknown];

const OBJECT: Stored = ['object', 'desk_ticket', { name: 'desk_ticket', label: 'Ticket' }];
const APP: Stored = ['app', 'desk_app', { name: 'desk_app', label: 'Desk' }];

function duplicate(items: readonly Stored[], opts: { targetName?: string; refuse?: string } = {}) {
    const rows = items.map(([type, name, body], i) => ({
        id: `r_${i}`, type, name, organization_id: null, package_id: SOURCE, state: 'active', metadata: JSON.stringify(body),
    }));
    const engine = {
        find: vi.fn(async () => rows),
        registry: {
            getPackage: vi.fn(() => ({ manifest: { id: SOURCE, name: 'Desk', type: 'app', namespace: 'desk', version: '1.0.0' } })),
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
        .duplicatePackage({ sourcePackageId: SOURCE, targetPackageId: TARGET, ...(opts.targetName ? { targetName: opts.targetName } : {}) })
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
            type: 'form', name: 'desk_ticket.contact', label: 'Form contact', code: 'form_public_link_removed', publicLink: LINK,
        });
        expect(body, 'the body handed in is left as it was').toEqual(before);
    });

    it('has nothing to say of a form that names no link, or of another type', () => {
        expect(withoutPublicLink({ type: 'form', name: 'desk_ticket.a', body: form('a') })).toBeUndefined();
        expect(withoutPublicLink({ type: 'form', name: 'desk_ticket.a', body: form('a', { enabled: true, publicLink: '' }) })).toBeUndefined();
        expect(withoutPublicLink({ type: 'page', name: 'desk_page', body: { sharing: { publicLink: LINK } } })).toBeUndefined();
    });

    it('keeps a title authored per language as authored, and leaves out a label the form has not', () => {
        const sharing = { publicLink: LINK };
        const title = { en: 'Contact us', 'zh-CN': '联系我们' };
        expect(withoutPublicLink({ type: 'form', name: 'x.a', body: { title, sharing } })?.note.label).toEqual(title);
        expect(withoutPublicLink({ type: 'form', name: 'x.a', body: { sharing } })?.note).not.toHaveProperty('label');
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
