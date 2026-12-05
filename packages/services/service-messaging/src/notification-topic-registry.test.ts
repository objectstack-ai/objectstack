// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notification topic registry (`notification-topic-registry.ts`) and the
 * preference options read over it (`readPreferenceOptions`):
 *
 *  - a sending feature registers a topic through the messaging service's
 *    member, and a malformed descriptor or a second registration of one topic
 *    is refused whole;
 *  - the texts render in the reader's language through the catalog, else their
 *    English fallback;
 *  - the door serves a registered topic with source `platform` and its label,
 *    description and variables, and a topic no feature registered with none.
 */

import { describe, it, expect } from 'vitest';
import { MessagingService } from './messaging-service.js';
import { NotificationTopicRegistry, type NotificationTopicDescriptor, type NotificationTopicI18n } from './notification-topic-registry.js';
import { readPreferenceOptions, type PreferenceOptionsSources } from './preference-options.js';

const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

const APPROVED: NotificationTopicDescriptor = {
    topic: 'approval.approved',
    label: { key: 'messages.approvalApprovedTopicLabel', fallback: 'Approval approved' },
    description: { key: 'messages.approvalApprovedTopicDescription', fallback: 'Sent to the submitter when their request is approved.' },
    variables: [{ name: 'record_name', description: { key: 'messages.approvalTopicRecordName', fallback: 'The name of the record under approval.' } }],
};

const REJECTED: NotificationTopicDescriptor = {
    topic: 'approval.rejected',
    label: { fallback: 'Approval rejected' },
    description: { fallback: 'Sent to the submitter when their request is rejected.' },
};

/** A catalog that knows the approved topic's texts in zh-CN alone. */
const ZH: Record<string, string> = {
    'messages.approvalApprovedTopicLabel': '审批已通过',
    'messages.approvalApprovedTopicDescription': '申请获批时通知提交人。',
    'messages.approvalTopicRecordName': '审批记录的名称。',
};
const i18n: NotificationTopicI18n = {
    t: (key, locale) => (locale === 'zh-CN' ? (ZH[key] ?? key) : key),
    getLocales: () => ['en', 'zh-CN'],
};

describe('MessagingService.registerNotificationTopics', () => {
    it('registers each topic once and keeps a copy the sender can no longer change', () => {
        const service = new MessagingService({ logger: silent });
        const mine = { ...REJECTED, label: { fallback: 'Approval rejected' } };
        service.registerNotificationTopics([APPROVED, mine]);
        (mine.label as { fallback: string }).fallback = 'changed';
        expect(service.notificationTopics.ids()).toEqual(['approval.approved', 'approval.rejected']);
        expect(service.notificationTopics.get('approval.rejected')?.label.fallback).toBe('Approval rejected');
    });

    it.each<[string, unknown, RegExp]>([
        ['not an array', APPROVED, /takes an array/],
        ['no topic', [{ ...REJECTED, topic: '' }], /is not a topic id/],
        ['the wildcard', [{ ...REJECTED, topic: '*' }], /preference wildcard/],
        ['an unknown member', [{ ...REJECTED, channel: 'email' }], /carrying 'channel'/],
        ['no label', [{ ...REJECTED, label: undefined }], /label of topic 'approval.rejected' is not/],
        ['an empty description', [{ ...REJECTED, description: { fallback: ' ' } }], /description of topic 'approval.rejected' has no fallback/],
        ['a one-segment key', [{ ...REJECTED, label: { key: 'label', fallback: 'x' } }], /is not a catalog key/],
        ['a variable that is no hole path', [{ ...REJECTED, variables: [{ name: 'a b', description: { fallback: 'x' } }] }], /not a template hole path/],
        ['a variable twice', [{ ...REJECTED, variables: [{ name: 'a', description: { fallback: 'x' } }, { name: 'a', description: { fallback: 'y' } }] }], /'a' of topic 'approval.rejected' twice/],
    ])('refuses %s with a TypeError and keeps nothing from the call', (_name, input, message) => {
        const registry = new NotificationTopicRegistry();
        const call = () => registry.register(Array.isArray(input) ? [APPROVED, ...input] : (input as never));
        expect(call).toThrow(TypeError);
        expect(call).toThrow(message);
        expect(registry.ids()).toEqual([]);
    });

    it('refuses a topic already registered, in the same call or an earlier one', () => {
        const registry = new NotificationTopicRegistry();
        expect(() => registry.register([REJECTED, REJECTED])).toThrow(/'approval.rejected' is already registered/);
        expect(registry.ids()).toEqual([]);
        registry.register([REJECTED]);
        expect(() => registry.register([APPROVED, REJECTED])).toThrow(/'approval.rejected' is already registered/);
        expect(registry.ids()).toEqual(['approval.rejected']);
    });
});

describe('NotificationTopicRegistry.render', () => {
    const registry = new NotificationTopicRegistry();
    registry.register([APPROVED, REJECTED]);

    it('renders each keyed text in the negotiated reader language', () => {
        const [approved] = registry.render(i18n, 'zh');
        expect(approved).toEqual({
            topic: 'approval.approved',
            label: '审批已通过',
            description: '申请获批时通知提交人。',
            variables: [{ name: 'record_name', description: '审批记录的名称。' }],
        });
    });

    it('serves the English fallback where the catalog has no entry, there is no i18n service, or no locale', () => {
        for (const [svc, locale] of [[i18n, 'ja-JP'], [undefined, 'zh-CN'], [i18n, undefined]] as const) {
            const [approved, rejected] = registry.render(svc, locale);
            expect(approved.label).toBe('Approval approved');
            expect(rejected).toEqual({
                topic: 'approval.rejected',
                label: 'Approval rejected',
                description: 'Sent to the submitter when their request is rejected.',
            });
            // Not declared is not "declares none": the rendering keeps the member absent.
            expect(rejected).not.toHaveProperty('variables');
        }
    });
});

describe('readPreferenceOptions over the registry', () => {
    it('serves a registered topic as platform with its texts, and lists no topic no feature registered', async () => {
        const service = new MessagingService({ logger: silent });
        service.registerNotificationTopics([APPROVED]);
        let askedLocale: string | undefined;
        const sources: PreferenceOptionsSources = {
            knownChannels: () => [],
            getData: () => undefined,
            readFlows: async () => [{ name: 'f', nodes: [{ id: 'n', type: 'notify', config: { topic: 'approval.approved' } }] }],
            registeredTopics: (locale) => {
                askedLocale = locale;
                return service.notificationTopics.render(i18n, locale);
            },
        };
        const { topics } = await readPreferenceOptions(sources, 'org_a', 'zh-CN');
        expect(askedLocale).toBe('zh-CN');
        const approved = topics.find((t) => t.value === 'approval.approved');
        expect(approved).toEqual({
            value: 'approval.approved',
            wildcard: false,
            sources: ['platform', 'flow'],
            label: '审批已通过',
            description: '申请获批时通知提交人。',
            variables: [{ name: 'record_name', description: '审批记录的名称。' }],
        });
        // The registry is the only platform source: there is no held list of ids beside it.
        expect(topics.map((t) => t.value)).toEqual(['*', 'approval.approved']);
    });
});
