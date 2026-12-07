// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39649] The Slack link removal topic as the messaging service's topic
 * registry describes it (`SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR`, ruling
 * 7409753977 on #39412): each declared variable is a payload member the link
 * store really sends under the topic, on both paths that send it (an
 * administrator removes one link; an administrator removes the install, and
 * with it every link), every member it sends is declared, and each renders
 * through the template grammar to the value sent. The texts come from this
 * package's own catalog in each of its 11 languages.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysSecret } from '@objectstack/platform-objects';
import type { CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ChannelAccount, ChannelUserLink } from './objects/index.js';
import { NotificationTopicRegistry } from './notification-topic-registry.js';
import type { EmitInput } from './messaging-service.js';
import {
    CHANNEL_ACCOUNT_OBJECT,
    CHANNEL_USER_LINK_OBJECT,
    SLACK_CHANNEL_ID,
    SLACK_LINK_REMOVED_TOPIC,
    SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR,
    SlackLinkStore,
} from './slack-links.js';
import { interpolate } from './template-renderer.js';
import { MessagingTranslations } from './translations/index.js';
import { messagingMessages } from './translations/messages.js';

const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };
const SYSTEM = { context: { isSystem: true } as ExecutionContext };

/** Reversible test crypto, for the install's token the account row requires. */
function plainCrypto(): ICryptoProvider {
    let n = 0;
    return {
        async encrypt(plain: string): Promise<CryptoHandle> {
            return { id: `sec_${++n}`, kmsKeyId: 'local', alg: 'test', version: 1, ciphertext: Buffer.from(plain).toString('base64') };
        },
        async decrypt(handle: CryptoHandle): Promise<string> { return Buffer.from(handle.ciphertext, 'base64').toString(); },
        async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> { return handle; },
        digest: (plain: string) => `d:${plain.length}`,
        async keyedDigest(plain: string) { return `k:${plain.length}`; },
    };
}

let engine: ObjectQL | undefined;
afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** The store over a real engine: one Slack install of `org_a`, two confirmed links to it. */
async function boot() {
    const ql = new ObjectQL({ logger: silent });
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SysSecret, ChannelAccount, ChannelUserLink]) ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    ql.setCryptoProvider(plainCrypto());
    engine = ql;
    await ql.insert(CHANNEL_ACCOUNT_OBJECT, {
        id: 'acc_1', organization_id: 'org_a', channel_id: SLACK_CHANNEL_ID, display_name: 'Acme', external_id: 'T1', bot_token: 'xoxb-acme', status: 'active',
    }, SYSTEM);
    for (const [id, user] of [['l_ada', 'u_ada'], ['l_bob', 'u_bob']]) {
        await ql.insert(CHANNEL_USER_LINK_OBJECT, {
            id, organization_id: 'org_a', account_id: 'acc_1', user_id: user, state: 'confirmed', external_user_id: `U_${user}`,
        }, SYSTEM);
    }
    const sent: EmitInput[] = [];
    const store = new SlackLinkStore({
        getData: () => ql as never,
        getSlack: () => undefined,
        notify: async (input) => { sent.push(input); },
        logger: silent,
    });
    return { store, sent };
}

const declared = () => (SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR.variables ?? []).map((v) => v.name);

describe('the Slack link removal topic the registry describes', () => {
    it('declares exactly the payload members both removal paths send, and each renders to the value sent', async () => {
        const { store, sent } = await boot();
        expect(await store.removeByAdmin('org_a', 'l_ada', 'u_admin')).toBe(true);
        expect(await store.uninstall('org_a', 'u_admin')).toBe(true);
        // One notice for the link removed alone, one for the link the uninstall removed.
        expect(sent.map((e) => [e.topic, e.audience])).toEqual([
            [SLACK_LINK_REMOVED_TOPIC, ['user:u_ada']],
            [SLACK_LINK_REMOVED_TOPIC, ['user:u_bob']],
        ]);
        expect(declared().length).toBeGreaterThan(0);
        for (const e of sent) {
            const payload = e.payload as Record<string, unknown>;
            expect(Object.keys(payload).sort()).toEqual([...declared()].sort());
            // The context `renderNotification` builds: the members, and the payload under `payload`.
            const context = { ...payload, payload };
            for (const name of declared()) {
                expect(typeof payload[name]).toBe('string');
                expect(String(payload[name]).length).toBeGreaterThan(0);
                expect(interpolate(`{{ ${name} }}`, context)).toBe(payload[name]);
                expect(interpolate(`{{ payload.${name} }}`, context)).toBe(payload[name]);
            }
        }
        // The workspace the notice names is in the body a template renders.
        expect(interpolate('{{ body }}', { ...sent[0]!.payload, payload: sent[0]!.payload })).toContain('Acme');
    });

    it('renders its name, description and variables from the catalog in each of the package\'s languages', () => {
        const i18n = createMemoryI18n();
        for (const [locale, data] of Object.entries(MessagingTranslations)) i18n.loadTranslations(locale, data as Record<string, unknown>);
        const registry = new NotificationTopicRegistry();
        registry.register([SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR]);
        const d = SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR;
        const id = (key: string | undefined) => {
            expect(key).toMatch(/^messages\./);
            return key!.replace(/^messages\./, '') as keyof (typeof messagingMessages)['en'];
        };

        const locales = Object.keys(messagingMessages) as Array<keyof typeof messagingMessages>;
        expect(locales).toHaveLength(11);
        expect(Object.keys(MessagingTranslations).sort()).toEqual([...locales].sort());
        for (const locale of locales) {
            const messages = messagingMessages[locale];
            const [t] = registry.render(i18n as never, locale);
            expect(t!.topic).toBe(SLACK_LINK_REMOVED_TOPIC);
            expect(t!.label).toBe(messages[id(d.label.key)]);
            expect(t!.description).toBe(messages[id(d.description.key)]);
            expect(t!.variables).toEqual(d.variables!.map((v) => ({ name: v.name, description: messages[id(v.description.key)] })));
            if (locale === 'en') {
                expect([t!.label, t!.description]).toEqual([d.label.fallback, d.description.fallback]);
            } else {
                // A translated text, not the English fallback served for a missing entry.
                expect(t!.label).not.toBe(d.label.fallback);
                expect(t!.description).not.toBe(d.description.fallback);
                for (const [i, v] of d.variables!.entries()) expect(t!.variables![i]!.description).not.toBe(v.description.fallback);
            }
        }
    });
});
