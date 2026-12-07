// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The sender's picture in a notification mail (maintainer ruling 7473784420:
// Q1 A, Q2 A tightened). Pins:
//  - an inside recipient's mail carries one inline part whose cid the html references;
//  - an outside recipient's mail carries none by default, and one once the setting is on;
//  - no picture that qualifies never yields a broken image (the hole renders empty, no part);
//  - the avatar file is only read: no write reaches sys_file (its acl stays as stored);
//  - an outside URL is never fetched; a file the actor did not upload is never attached;
//  - the template preview renders the hole empty; a payload member of the same name is never read;
//  - the judge accepts the hole in element text only.

import { describe, it, expect, vi } from 'vitest';
import { createEmailChannel } from './email-channel.js';
import { NotificationTemplateStore, renderNotification } from './template-renderer.js';
import { renderTemplatePreview } from './notification-template-preview-routes.js';
import { judgeTemplateHtmlHoles } from './template-hole-placement.js';
import { holePlacementMessage, refusedTemplateHoles } from './notification-template-placement.js';
import { MessagingService } from './messaging-service.js';
import {
    SENDER_AVATAR_CID,
    SENDER_AVATAR_MAX_BYTES,
    avatarFileIdOf,
    senderAvatarServices,
} from './sender-avatar.js';
import type { Delivery } from './channel.js';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const BODY = '<div>{{sender_avatar}}</div><p style="white-space:pre-line">{{body}}</p>';
const IMG = `<img src="cid:${SENDER_AVATAR_CID}"`;

function silentCtx() {
    return { logger: { info: () => {}, warn: vi.fn(), error: () => {} } };
}

function delivery(recipient = 'user_1', over: Partial<Delivery['notification']> = {}): Delivery {
    return {
        channel: 'email',
        recipient,
        notification: {
            notificationId: 'evt_1',
            topic: 'deal.won',
            title: 'Deal closed',
            body: 'Acme\nsigned',
            severity: 'info',
            recipients: [recipient],
            organizationId: 'org_1',
            actorId: 'actor_1',
            payload: { title: 'Deal closed', body: 'Acme\nsigned', sender_avatar: '<script>x</script>' },
            ...over,
        },
    };
}

interface Fixture {
    image?: unknown;
    file?: Record<string, unknown> | null;
    members?: string[];
    body?: string;
    format?: string;
}

function world(f: Fixture = {}) {
    const writes: string[] = [];
    const file = f.file === undefined
        ? { id: 'file_1', key: 'avatars/a.png', mime_type: 'image/png', size: PNG.length, owner_id: 'actor_1', status: 'committed', acl: 'private' }
        : f.file;
    const data = {
        async findOne(object: string, query: any) {
            assertEngineFindOnePredicate(object, query);
            const w = query?.where ?? {};
            if (object === 'sys_user') {
                if (w.id === 'user_1') return { email: 'ada@example.com' };
                if (w.id === 'user_9') return { email: 'out@example.com' };
                if (w.id === 'actor_1') return { image: f.image === undefined ? '/api/v1/storage/files/file_1/url' : f.image };
                return null;
            }
            if (object === 'sys_member') {
                return (f.members ?? ['user_1']).includes(w.user_id) && w.organization_id === 'org_1' ? { user_id: w.user_id } : null;
            }
            if (object === 'sys_file') return file && w.id === file.id ? { ...file } : null;
            if (object === 'sys_notification_template') {
                return w.topic === 'deal.won' && w.channel === 'email' && w.locale === 'en' && w.organization_id === 'org_1'
                    ? { subject: '{{title}}', body: f.body ?? BODY, format: f.format ?? 'html' }
                    : null;
            }
            return null;
        },
        async find() { return []; },
        async insert(o: string) { writes.push(`insert:${o}`); return {}; },
        async update(o: string, row: any, options: any) { assertEngineUpdateDispatch(row, options); writes.push(`update:${o}`); return {}; },
        async delete(o: string, options: any) { assertEngineDeleteDispatch(options); writes.push(`delete:${o}`); return {}; },
        async count() { return 0; },
        async aggregate() { return []; },
    } as any;
    const sent: any[] = [];
    const email = { async send(input: any) { sent.push(input); return { id: 'm1' }; } };
    const storage = { download: vi.fn(async (_key: string) => PNG) };
    return { data, sent, email, storage, writes };
}

function channelFor(w: ReturnType<typeof world>, outside: boolean | (() => Promise<boolean>) = false) {
    return createEmailChannel({
        getEmail: () => w.email,
        getData: () => w.data,
        store: new NotificationTemplateStore({ getData: () => w.data }),
        getStorage: () => w.storage,
        showSenderAvatarToOutsideRecipients: typeof outside === 'function' ? outside : async () => outside,
    });
}

describe('the email channel attaches the sender picture inline', () => {
    it('an inside recipient gets one inline part whose cid the html references', async () => {
        const w = world();
        const r = await channelFor(w).send(silentCtx(), delivery());
        expect(r.ok).toBe(true);
        const [mail] = w.sent;
        expect(mail.attachments).toEqual([{ filename: 'avatar.png', content: PNG, contentType: 'image/png', cid: SENDER_AVATAR_CID }]);
        expect(mail.html).toContain(IMG);
        // The payload member of the same name is never read.
        expect(mail.html).not.toContain('script');
        // Line breaks of the body survive inside the pre-line paragraph.
        expect(mail.html).toContain('<p style="white-space:pre-line">Acme\nsigned</p>');
        expect(w.storage.download).toHaveBeenCalledWith('avatars/a.png');
        // Read only: nothing is written anywhere, sys_file (and its acl) included.
        expect(w.writes).toEqual([]);
    });

    it('an outside recipient gets none by default, and one once the setting is on', async () => {
        for (const recipient of ['user_9', 'out@example.com']) {
            const off = world();
            await channelFor(off).send(silentCtx(), delivery(recipient));
            expect(off.sent[0].attachments).toBeUndefined();
            expect(off.sent[0].html).not.toContain('<img');
            expect(off.storage.download).not.toHaveBeenCalled();

            const on = world();
            await channelFor(on, true).send(silentCtx(), delivery(recipient));
            expect(on.sent[0].attachments).toHaveLength(1);
            expect(on.sent[0].html).toContain(IMG);
        }
    });

    it('a setting that cannot be read counts as off', async () => {
        const w = world();
        await channelFor(w, async () => { throw new Error('settings down'); }).send(silentCtx(), delivery('user_9'));
        expect(w.sent[0].attachments).toBeUndefined();
    });

    const empty: Array<[string, Fixture, Partial<Delivery['notification']>?]> = [
        ['no actor', {}, { actorId: undefined }],
        ['no picture', { image: null }],
        ['an outside URL (never fetched)', { image: 'https://cdn.example.com/a.png' }],
        ['a protocol-relative URL', { image: '//cdn.example.com/storage/files/file_1' }],
        ['a data: URI', { image: 'data:image/png;base64,AAAA' }],
        ['a file the actor did not upload', { file: { id: 'file_1', key: 'k', mime_type: 'image/png', size: PNG.length, owner_id: 'someone_else', status: 'committed' } }],
        ['a pending upload', { file: { id: 'file_1', key: 'k', mime_type: 'image/png', size: PNG.length, owner_id: 'actor_1', status: 'pending' } }],
        ['an svg', { file: { id: 'file_1', key: 'k', mime_type: 'image/svg+xml', size: PNG.length, owner_id: 'actor_1', status: 'committed' } }],
        ['a picture over the cap', { file: { id: 'file_1', key: 'k', mime_type: 'image/png', size: SENDER_AVATAR_MAX_BYTES + 1, owner_id: 'actor_1', status: 'committed' } }],
        ['bytes that are not the declared type', { file: { id: 'file_1', key: 'k', mime_type: 'image/jpeg', size: PNG.length, owner_id: 'actor_1', status: 'committed' } }],
        ['a missing file row', { file: null }],
    ];
    for (const [name, fixture, over] of empty) {
        it(`${name}: no part and no image — never a broken image`, async () => {
            const w = world(fixture);
            const r = await channelFor(w).send(silentCtx(), delivery('user_1', over ?? {}));
            expect(r.ok).toBe(true);
            expect(w.sent[0].attachments).toBeUndefined();
            expect(w.sent[0].html).toBe('<div></div><p style="white-space:pre-line">Acme\nsigned</p>');
        });
    }

    it('an outside URL is never handed to storage or fetched', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        const w = world({ image: 'https://cdn.example.com/a.png' });
        await channelFor(w).send(silentCtx(), delivery());
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(w.storage.download).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
    });

    it('a storage read that fails sends the mail without the picture', async () => {
        const w = world();
        w.storage.download.mockRejectedValueOnce(new Error('bucket down'));
        const ctx = silentCtx();
        const r = await channelFor(w).send(ctx, delivery());
        expect(r.ok).toBe(true);
        expect(w.sent[0].attachments).toBeUndefined();
        expect(ctx.logger.warn).toHaveBeenCalled();
    });

    it('a template without the hole reads no avatar', async () => {
        const w = world({ body: '<p>{{body}}</p>' });
        await channelFor(w).send(silentCtx(), delivery());
        expect(w.sent[0].attachments).toBeUndefined();
        expect(w.storage.download).not.toHaveBeenCalled();
    });

    it('a stored row with the hole misplaced reads no avatar and renders it empty', async () => {
        const w = world({ body: '<p title="{{sender_avatar}}">{{body}}</p>' });
        await channelFor(w).send(silentCtx(), delivery());
        expect(w.sent[0].attachments).toBeUndefined();
        expect(w.sent[0].html).toBe('<p title="">Acme\nsigned</p>');
    });

    it('a text template renders the hole empty and attaches nothing', async () => {
        const w = world({ body: 'Hi {{sender_avatar}}{{body}}', format: 'text' });
        await channelFor(w).send(silentCtx(), delivery());
        expect(w.sent[0]).toMatchObject({ text: 'Hi Acme\nsigned' });
        expect(w.sent[0].attachments).toBeUndefined();
    });
});

describe('the renderer and the preview door', () => {
    it('the preview renders the hole empty, whatever the sample payload says', () => {
        const out = renderTemplatePreview({ topic: 't', subject: 's', body: BODY, format: 'html' }, { sender_avatar: '<img src=x onerror=alert(1)>', body: 'b' });
        expect(out.html).toBe('<div></div><p style="white-space:pre-line">b</p>');
    });

    it('renders the platform markup only on the html face', () => {
        const out = renderNotification({ subject: '{{sender_avatar}}S', body: BODY, format: 'html' }, { topic: 't', payload: { body: 'b' } }, { sender_avatar: '<img>' });
        expect(out.subject).toBe('S');
        expect(out.html).toBe('<div><img></div><p style="white-space:pre-line">b</p>');
    });
});

describe('the save-time judge: element text only', () => {
    const verdict = (html: string) => judgeTemplateHtmlHoles(html).find((h) => h.path === 'sender_avatar');

    it('accepts element text', () => {
        expect(verdict('<div>{{sender_avatar}}</div>')).toMatchObject({ placement: 'element-text', supported: true, platformImage: true });
    });

    it.each([
        ['a quoted attribute', '<p title="{{sender_avatar}}">x</p>'],
        ['a URL attribute', '<img src="{{sender_avatar}}">'],
        ['a title', '<title>{{sender_avatar}}</title>'],
        ['a textarea', '<textarea>{{sender_avatar}}</textarea>'],
        ['a comment', '<!-- {{sender_avatar}} -->'],
    ])('refuses %s, loudly and by name', (_name, html) => {
        expect(verdict(html)?.supported).toBe(false);
        const refused = refusedTemplateHoles({ body: html, format: 'html' });
        expect(refused.map((h) => h.path)).toEqual(['sender_avatar']);
        expect(holePlacementMessage(refused)).toContain('platform-built picture');
    });

    it('leaves every other hole as it was: a quoted attribute stays supported', () => {
        expect(judgeTemplateHtmlHoles('<p title="{{name}}">x</p>')[0]).toMatchObject({ placement: 'quoted-attribute', supported: true });
    });
});

describe('built-ins meet the same judge at registration', () => {
    const service = () => new MessagingService({ logger: { info: () => {}, warn: () => {}, error: () => {} } } as any);

    it('refuses a built-in the save-time judge would refuse, and keeps nothing from the call', () => {
        const s = service();
        expect(() => s.registerBuiltinTemplates([
            { topic: 'a', channel: 'email', locale: 'en', subject: 's', body: '<p>{{x}}</p>', format: 'html' },
            { topic: 'b', channel: 'email', locale: 'en', subject: 's', body: '<a href="{{url}}">open</a>', format: 'html' },
        ])).toThrow(TypeError);
        expect(s.builtinTemplates.get('a', 'email', 'en')).toBeNull();
    });

    it('accepts one that places every hole where the judge accepts it', () => {
        expect(() => service().registerBuiltinTemplates([
            { topic: 'a', channel: 'email', locale: 'en', subject: 's', body: BODY, format: 'html' },
        ])).not.toThrow();
    });
});

describe('avatarFileIdOf', () => {
    it.each([
        ['/api/v1/storage/files/file_1/url', 'file_1'],
        ['/api/v1/storage/files/file_1', 'file_1'],
        ['/api/v1/storage/files/file_1?x=1', 'file_1'],
        ['https://cdn.example.com/api/v1/storage/files/file_1', undefined],
        ['//evil.example/storage/files/file_1', undefined],
        ['/api/v1/other/file_1', undefined],
        [42, undefined],
    ])('%s → %s', (value, id) => {
        expect(avatarFileIdOf(value)).toBe(id);
    });
});

describe('senderAvatarServices', () => {
    it('reads the outside-recipient setting from the mail namespace; absent settings read as off', async () => {
        const on = senderAvatarServices(<T,>(name: string) => (name === 'settings'
            ? { getNamespace: async () => ({ values: { sender_avatar_outside_recipients: { value: true } } }) }
            : undefined) as T);
        expect(await on.showSenderAvatarToOutsideRecipients()).toBe(true);
        const none = senderAvatarServices(<T,>(_name: string): T => { throw new Error('not registered'); });
        expect(await none.showSenderAvatarToOutsideRecipients()).toBe(false);
        expect(none.getStorage()).toBeUndefined();
    });
});
