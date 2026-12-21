// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#4127] The map claims a binding per slot. These tests keep the claim honest
// in both directions: every key must be a real `CoreServiceName` member, and a
// slot deliberately left unmapped must resolve to `unknown` rather than quietly
// widening to `any` — the difference between "no contract written yet" and
// "checked", which is the distinction this whole line of work exists to make.

import { describe, it, expect, expectTypeOf } from 'vitest';
import { CoreServiceName } from '../system/core-services.zod';
import type {
    CoreServiceContracts, CoreServiceContract, ServiceSlotContracts, ServiceSlotContract,
} from './core-service-contracts';
import type { IAutomationService } from './automation-service';
import type { INotificationService } from './notification-service';
import type { II18nService } from './i18n-service';
import type { IDataEngine } from './data-engine';
import type { IHttpServer } from './http-server';
import type { IObjectQLEngine } from './objectql-engine';
import type { ISecurityService } from './security-service';
import type { IShareLinkService } from './share-link-service';
import type { IWebhookService } from './webhook-service';
import type { ITriggerApiService } from './trigger-api-service';
import type { ICommentDoorsService } from './comment-doors-service';
import type { IPersonalViewDoorsService } from './personal-view-doors-service';
import type { ITaskNoteDoorsService } from './task-note-doors-service';
import type { ISegmenterService } from './segmenter-service';

/** Compile-time assertion helper: fails to typecheck unless `T` is exactly `true`. */
type Expect<T extends true> = T;
type Equals<A, B> = (<G>() => G extends A ? 1 : 2) extends (<G>() => G extends B ? 1 : 2) ? true : false;

describe('CoreServiceName → contract map', () => {
    it('maps every key to a declared CoreServiceName slot', () => {
        // The map's keys are checked against the enum at compile time below;
        // this asserts the same thing at runtime so a rename shows up as a
        // failing test and not only as a type error in an unrelated package.
        // ('workflow' left both lists with its slot, #4451 v17.)
        const mapped: Array<keyof CoreServiceContracts> = [
            'metadata', 'data', 'auth', 'storage', 'file-storage', 'search',
            'cache', 'queue',
            'automation', 'analytics', 'realtime', 'job', 'notification', 'ai',
            'i18n',
        ];
        const slots = new Set<string>(CoreServiceName.options);
        for (const key of mapped) {
            expect(slots.has(key), `'${key}' is not a CoreServiceName member`).toBe(true);
        }
    });

    it('leaves exactly the slots with no written contract unmapped', () => {
        const mapped = new Set<string>([
            'metadata', 'data', 'auth', 'storage', 'file-storage', 'search',
            'cache', 'queue',
            'automation', 'analytics', 'realtime', 'job', 'notification', 'ai',
            'i18n',
        ]);
        const unmapped = CoreServiceName.options.filter((s) => !mapped.has(s));
        // `ui` has a slot and a serving domain but no `IUiService` — mapping it
        // to a hand-rolled shape here would be a second, unwritten contract.
        expect(unmapped).toEqual(['ui']);
    });

    it('resolves a mapped slot to its contract', () => {
        type _Automation = Expect<Equals<CoreServiceContract<'automation'>, IAutomationService>>;
        type _Notification = Expect<Equals<CoreServiceContract<'notification'>, INotificationService>>;
        type _I18n = Expect<Equals<CoreServiceContract<'i18n'>, II18nService>>;
        expect(true).toBe(true);
    });

    it('resolves an unmapped slot to unknown, not any', () => {
        // `unknown` forces a deliberate cast at the call site. `any` would let
        // an undeclared call through silently — the failure mode #4087 shipped.
        type _Ui = Expect<Equals<CoreServiceContract<'ui'>, unknown>>;
        expect(true).toBe(true);
    });
});

describe('slot → contract ledger beyond the enum', () => {
    it('keeps every core binding', () => {
        // The extension must not shadow or drop a core entry — `data` staying
        // `IDataEngine` is what makes the `objectql` alias below meaningful.
        type _Data = Expect<Equals<ServiceSlotContract<'data'>, IDataEngine>>;
        type _Automation = Expect<Equals<ServiceSlotContract<'automation'>, IAutomationService>>;
        expect(true).toBe(true);
    });

    it('maps the evidenced non-core slots', () => {
        type _Security = Expect<Equals<ServiceSlotContract<'security'>, ISecurityService>>;
        type _ShareLinks = Expect<Equals<ServiceSlotContract<'shareLinks'>, IShareLinkService>>;
        type _Http = Expect<Equals<ServiceSlotContract<'http.server'>, IHttpServer>>;
        expect(true).toBe(true);
    });

    it('resolves the deprecated http-server alias to the same contract as http.server', () => {
        // [#4251] Same instance, two registration names — hono-plugin and qa's
        // node-plugin register both two lines apart, the alias commented "for
        // backward compatibility". Two different contracts here would claim two
        // services. The alias dies at a release boundary; this pin moves to the
        // canonical entry alone when it does.
        type _Alias = Expect<Equals<ServiceSlotContract<'http-server'>, ServiceSlotContract<'http.server'>>>;
        expect(true).toBe(true);
    });

    it('resolves objectql to the FULL engine contract, a strict widening of data', () => {
        // Same instance, two views: `data` is the engine as IDataEngine (the
        // data plane), `objectql` is the whole engine. The subtype relation is
        // the claim that they cannot drift apart — every IObjectQLEngine IS an
        // IDataEngine, so code holding the objectql view can always be handed
        // where the data view is expected, never the reverse.
        type Extends<A, B> = A extends B ? true : false;
        type _Widens = Expect<Extends<ServiceSlotContract<'objectql'>, ServiceSlotContract<'data'>>>;
        type _IsFull = Expect<Equals<ServiceSlotContract<'objectql'>, IObjectQLEngine>>;
        // Deliberately NOT equal any more — `data` stays the narrow view.
        type _NotSame = Expect<Equals<Equals<ServiceSlotContract<'objectql'>, ServiceSlotContract<'data'>>, false>>;
        expect(true).toBe(true);
    });

    it('types the webhooks and trigger-api slots through the member a reader probes', () => {
        // [#22848] Both contracts declare every member optional, so a reader
        // resolves the slot and probes for the one member it calls. This
        // lookup has the runtime's keyed signature (`DomainHandlerDeps`'s
        // `resolveService` and `getRequestKernelService` take
        // `K extends keyof ServiceSlotContracts` and answer
        // `ServiceSlotContract<K> | undefined`); spec cannot import the
        // runtime, so it restates the one signature the map feeds.
        const getService = <K extends keyof ServiceSlotContracts>(_name: K): ServiceSlotContract<K> | undefined =>
            undefined;

        expectTypeOf(getService('webhooks')).toEqualTypeOf<IWebhookService | undefined>();
        expectTypeOf(getService('webhooks')?.handleRedeliver).toEqualTypeOf<IWebhookService['handleRedeliver']>();
        expectTypeOf(getService('trigger-api')).toEqualTypeOf<ITriggerApiService | undefined>();
        expectTypeOf(getService('trigger-api')?.handleInboundHook)
            .toEqualTypeOf<ITriggerApiService['handleInboundHook']>();
        // [#36469] The comment doors' slot, probed for its one member.
        expectTypeOf(getService('comments')).toEqualTypeOf<ICommentDoorsService | undefined>();
        expectTypeOf(getService('comments')?.handleCommentDoor)
            .toEqualTypeOf<ICommentDoorsService['handleCommentDoor']>();
        // [#36506] The personal-view door's slot, probed for its one member.
        expectTypeOf(getService('personal-views')).toEqualTypeOf<IPersonalViewDoorsService | undefined>();
        expectTypeOf(getService('personal-views')?.handlePersonalViewDoor)
            .toEqualTypeOf<IPersonalViewDoorsService['handlePersonalViewDoor']>();
        // [#40893] The task and note doors' slot, probed for its one member.
        expectTypeOf(getService('task-notes')).toEqualTypeOf<ITaskNoteDoorsService | undefined>();
        expectTypeOf(getService('task-notes')?.handleTaskNoteDoor)
            .toEqualTypeOf<ITaskNoteDoorsService['handleTaskNoteDoor']>();
        // The segmenter's slot, which a knowledge search reads at the moment it cuts a question.
        expectTypeOf(getService('segmenter')).toEqualTypeOf<ISegmenterService | undefined>();

        // CONTROL: the same lookup resolves the slots that were already
        // mapped exactly as before.
        expectTypeOf(getService('http.server')).toEqualTypeOf<IHttpServer | undefined>();
        expectTypeOf(getService('security')).toEqualTypeOf<ISecurityService | undefined>();
        expectTypeOf(getService('data')).toEqualTypeOf<IDataEngine | undefined>();
        expect(getService('webhooks')).toBeUndefined();
    });

    it('holds exactly the non-core slots whose contract is written', () => {
        const extra = [
            'security', 'shareLinks', 'objectql', 'http.server', 'http-server', 'webhooks', 'trigger-api', 'comments',
            'personal-views', 'task-notes', 'segmenter', 'calendar-feeds',
        ] as const;
        // Exact, not merely a subset: a key added to or dropped from the
        // non-core ledger without this list changing is a type error here.
        expectTypeOf<Exclude<keyof ServiceSlotContracts, keyof CoreServiceContracts>>()
            .toEqualTypeOf<(typeof extra)[number]>();
        const slots = new Set<string>(CoreServiceName.options);
        for (const key of extra) {
            // The point of the split: these are deliberately NOT enum members.
            // If one is ever promoted to a real core service, its entry moves
            // into `CoreServiceContracts` and this assertion is what catches it.
            expect(slots.has(key), `'${key}' is a CoreServiceName — move its entry into CoreServiceContracts`).toBe(false);
        }
        expect(extra).toHaveLength(12);
    });

    it('still resolves a slot with no written contract to unknown', () => {
        // `protocol` (22 call sites) and `mcp` have no contract, so they stay
        // out of the ledger and keep reading as open gaps.
        type _Protocol = Expect<Equals<ServiceSlotContract<'protocol'>, unknown>>;
        type _Mcp = Expect<Equals<ServiceSlotContract<'mcp'>, unknown>>;
        expect(true).toBe(true);
    });
});
