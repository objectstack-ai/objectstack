// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598] Duplicating a package that has public forms, on the real composition
 * and through the HTTP doors: the duplicate succeeds, every copied form is
 * there without its public address and is named in `notes`, the original's
 * addresses still answer and can still be switched on, and giving the copy an
 * address of its own opens it.
 *
 * Each case makes its own packages, so none depends on another's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 60_000;

describe('duplicating a package with public forms', () => {
    let stack: VerifyStack;
    let admin: string;

    beforeAll(async () => {
        stack = await bootStack(crmStack as never);
        admin = await stack.signIn();
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
    });

    const send = async (method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(admin, method, path, body as never);
        return { status: res.status, body: await res.json() };
    };
    const visit = async (slug: string): Promise<number> => (await stack.api(`/forms/${slug}`)).status;

    /** A writable package `com.dogfood.<ns>` with an object, an app, and one form per entry of `forms`. */
    async function packageWith(ns: string, forms: Record<string, Record<string, unknown> | undefined>): Promise<string> {
        const id = `com.dogfood.${ns}`;
        const save = async (type: string, name: string, item: Record<string, unknown>) => {
            const saved = await send('PUT', `/meta/${type}/${name}?package=${id}`, { name, ...item });
            expect(saved.status, `${type}/${name}: ${JSON.stringify(saved.body)}`).toBe(200);
        };
        const made = await send('POST', '/packages', { id, name: 'Desk', namespace: ns, version: '1.0.0', type: 'app' });
        expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
        await save('object', `${ns}_ticket`, {
            label: 'Ticket', sharingModel: 'public_read_write', fields: { subject: { type: 'text', label: 'Subject', required: true } },
        });
        await save('app', `${ns}_app`, {
            label: 'Desk', active: true, navigation: [{ id: 'tickets', type: 'object', label: 'Tickets', objectName: `${ns}_ticket` }],
        });
        await save('translation', `${ns}_zh`, { locale: 'zh-CN', apps: { [`${ns}_app`]: { label: '服务台' } } });
        for (const [key, sharing] of Object.entries(forms)) await save('form', `${ns}_ticket.${key}`, formBody(ns, key, sharing));
        return id;
    }
    const formBody = (ns: string, key: string, sharing?: Record<string, unknown>) => ({
        name: `${ns}_ticket.${key}`,
        object: `${ns}_ticket`,
        type: 'simple',
        title: `Form ${key}`,
        label: `Form ${key}`,
        sections: [{ name: 'main', label: 'Main', fields: [{ field: 'subject', required: true }] }],
        ...(sharing ? { sharing } : {}),
    });
    const item = async (type: string, name: string, packageId: string) => {
        const read = await send('GET', `/meta/${type}/${name}?package=${packageId}`);
        expect(read.status, JSON.stringify(read.body)).toBe(200);
        return (read.body.data ?? read.body).item;
    };

    it('succeeds, copies each form without its address, and says so', async () => {
        const source = await packageWith('dupa', {
            contact: { enabled: true, allowAnonymous: true, publicLink: '/forms/dupa-contact' },
            feedback: { enabled: false, allowAnonymous: true, publicLink: '/forms/dupa-feedback' },
            inner: undefined,
        });
        const answered = await send('POST', `/packages/${source}/duplicate`, { targetPackageId: 'com.dogfood.dupb', targetName: 'Second desk' });
        expect(answered.status).toBe(200);
        const answer = answered.body.data;
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, failedCount: 0, failed: [] });
        expect([...answer.notes].sort((a: any, b: any) => a.name.localeCompare(b.name))).toEqual([
            { type: 'form', name: 'dupb_ticket.contact', label: 'Form contact', code: 'form_public_link_removed', publicLink: '/forms/dupa-contact' },
            { type: 'form', name: 'dupb_ticket.feedback', label: 'Form feedback', code: 'form_public_link_removed', publicLink: '/forms/dupa-feedback' },
        ]);
        expect((await item('form', 'dupb_ticket.contact', 'com.dogfood.dupb')).sharing).not.toHaveProperty('publicLink');
        expect(await visit('dupa-contact'), 'the original still answers at its address').toBe(200);

        // The copy is named as asked, in every language the package is translated to.
        expect((await item('app', 'dupb_app', 'com.dogfood.dupb')).label).toBe('Second desk');
        expect((await item('translation', 'dupb_zh', 'com.dogfood.dupb')).apps.dupb_app ?? {}).not.toHaveProperty('label');
        expect((await item('app', 'dupa_app', source)).label).toBe('Desk');
    }, CASE_LIMIT);

    it('leaves a switched-off original free to be switched on again', async () => {
        const off = { enabled: false, allowAnonymous: true, publicLink: '/forms/dupc-feedback' };
        const source = await packageWith('dupc', { feedback: off });
        expect((await send('POST', `/packages/${source}/duplicate`, { targetPackageId: 'com.dogfood.dupd' })).body.data.success).toBe(true);
        expect(await visit('dupc-feedback')).toBe(404);
        const on = await send('PUT', `/meta/form/dupc_ticket.feedback?package=${source}`, formBody('dupc', 'feedback', { ...off, enabled: true }));
        expect(on.status, JSON.stringify(on.body)).toBe(200);
        expect(await visit('dupc-feedback')).toBe(200);
    }, CASE_LIMIT);

    it('lets the author open the copy at an address of its own, and at no other form\'s', async () => {
        const open = { enabled: true, allowAnonymous: true };
        const source = await packageWith('dupe', { contact: { ...open, publicLink: '/forms/dupe-contact' } });
        const target = 'com.dogfood.dupf';
        expect((await send('POST', `/packages/${source}/duplicate`, { targetPackageId: target })).body.data.success).toBe(true);
        const give = (publicLink: string) =>
            send('PUT', `/meta/form/dupf_ticket.contact?package=${target}`, formBody('dupf', 'contact', { ...open, publicLink }));

        const taken = await give('/forms/dupe-contact');
        expect([taken.status, taken.body.code]).toEqual([409, 'FORM_ADDRESS_TAKEN']);
        expect((await give('/forms/dupf-contact')).status).toBe(200);
        expect(await visit('dupf-contact')).toBe(200);
        expect(await visit('dupe-contact')).toBe(200);
    }, CASE_LIMIT);
});
