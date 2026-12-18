// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] The arrangement judge and the save door's gate that asks it:
 * `fieldGroups` and `relatedLists` on an object extension are the base's
 * paired `.custom` package's to write. Any other package is refused once per
 * key, with the active doors' envelope (`VALIDATION_ERROR` / 400, `issues[]`
 * locating the key) and the prescription naming `place`. Each refusal is
 * paired with a CONTROL through the same call that differs by one thing.
 */

import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { judgeExtensionArrangement, extensionArrangementRefusalError } from './protocol-extension-arrangement.js';
import { objectExtensionItemRefusal } from './protocol-object-extension-item.js';

const BASE = 'com.vendor.crm';
const PAIR = 'com.vendor.crm.custom';
const PARTNER = 'com.acme.partner';

const GROUPS = [{ key: 'basic', label: 'Basics', fields: ['name', 'region__c'] }];
const TABS = ['crm_contact', { list: 'crm_task', hidden: true }];
const LAYOUT = { record: { pinned: ['convert_lead'], more: ['log_call'] } };

describe('judgeExtensionArrangement — the rule', () => {
    it('a plain package writing `fieldGroups` is refused once, at the key, prescribing `place`', () => {
        const refusals = judgeExtensionArrangement({
            packageId: PARTNER,
            objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS }],
        });
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toMatchObject({
            path: 'objectExtensions[0].fieldGroups', object: 'crm_lead', key: 'fieldGroups', packageId: PARTNER,
        });
        expect(refusals[0]!.message).toContain('`place`');
        expect(refusals[0]!.message).toContain('`.custom`');
        expect(refusals[0]!.message.length).toBeLessThanOrEqual(500);
    });

    it('`relatedLists` is refused the same way; both keys are one row each, in the list\'s order', () => {
        const refusals = judgeExtensionArrangement({
            packageId: PARTNER,
            objectExtensions: [{ extend: 'crm_lead', relatedLists: TABS, fieldGroups: GROUPS }, { extend: 'crm_account', relatedLists: [] }],
            at: 'packages[1].manifest.',
        });
        expect(refusals.map((r) => r.path)).toEqual([
            'packages[1].manifest.objectExtensions[0].fieldGroups',
            'packages[1].manifest.objectExtensions[0].relatedLists',
            'packages[1].manifest.objectExtensions[1].relatedLists',
        ]);
        expect(refusals[1]!.message).toContain("place: [{ list: 'contract', after: 'opportunity' }]");
    });

    it('CONTROL: the same body in the base\'s paired `.custom` package is admitted', () => {
        expect(judgeExtensionArrangement({
            packageId: PAIR,
            objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS, relatedLists: TABS, actionLayout: LAYOUT }],
        })).toEqual([]);
    });

    it('[#36366] `actionLayout` is refused the same way, prescribing the action\'s own `locations` and `order`', () => {
        const refusals = judgeExtensionArrangement({
            packageId: PARTNER,
            objectExtensions: [{ extend: 'crm_lead', actionLayout: LAYOUT }],
        });
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toMatchObject({
            path: 'objectExtensions[0].actionLayout', object: 'crm_lead', key: 'actionLayout', packageId: PARTNER,
        });
        expect(refusals[0]!.message).toContain('`.custom`');
        expect(refusals[0]!.message).toContain('`locations` and `order`');
        expect(refusals[0]!.message.length).toBeLessThanOrEqual(500);
        const err = extensionArrangementRefusalError(refusals);
        expect(err.code).toBe('VALIDATION_ERROR');
        expect(err.status).toBe(400);
        // An empty arrangement is an arrangement written: refused too.
        expect(judgeExtensionArrangement({ packageId: PARTNER, objectExtensions: [{ extend: 'crm_lead', actionLayout: {} }] })).toHaveLength(1);
    });

    it('CONTROL: a plain package that writes neither key, and places with `place`, is admitted', () => {
        expect(judgeExtensionArrangement({
            packageId: PARTNER,
            objectExtensions: [{ extend: 'crm_lead', fields: { tier: { type: 'text' } }, place: [{ field: 'tier', group: 'basic' }] }],
        })).toEqual([]);
    });

    it.each([[undefined], [null], ['']])('a body bound to no package (%j) is not judged', (packageId) => {
        expect(judgeExtensionArrangement({ packageId, objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS }] })).toEqual([]);
    });

    it('the envelope: VALIDATION_ERROR / 400, the first sentence, every key located in `issues`', () => {
        const refusals = judgeExtensionArrangement({
            packageId: PARTNER,
            objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS, relatedLists: TABS }],
        });
        const err = extensionArrangementRefusalError(refusals);
        expect(err.code).toBe('VALIDATION_ERROR');
        expect(err.status).toBe(400);
        expect(err.message).toContain(refusals[0]!.message);
        expect(err.message).toContain('1 more key in `issues`');
        expect(err.issues.map((i) => i.path)).toEqual(['objectExtensions[0].fieldGroups', 'objectExtensions[0].relatedLists']);
    });
});

describe('objectExtensionItemRefusal — the save, publish and restore gate asks it', () => {
    const item = (extra: Record<string, unknown>) => ({ extend: 'crm_lead', ...extra });
    const ask = (binding: string, body: Record<string, unknown>) => objectExtensionItemRefusal('object_extension', {
        item: body, name: 'crm_lead', binding, registry: undefined, scope: undefined,
    }) as (Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> }) | undefined;

    it('an `object_extension` item written into a plain package with `fieldGroups` is refused, located at the key', () => {
        const err = ask(PARTNER, item({ fieldGroups: GROUPS }));
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues).toHaveLength(1);
        expect(err?.issues?.[0]?.path).toBe('fieldGroups');
        expect(err?.message).toContain('`place`');
    });

    it('…and with `relatedLists`, located at that key', () => {
        const err = ask(PARTNER, item({ relatedLists: TABS }));
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['relatedLists']);
    });

    it('[#36366] …and with `actionLayout`, located at that key', () => {
        const err = ask(PARTNER, item({ actionLayout: LAYOUT }));
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['actionLayout']);
        expect(err?.message).toContain('`locations` and `order`');
    });

    it('CONTROL: the same item written into the paired `.custom` package is admitted', () => {
        expect(ask(PAIR, item({ fields: { region__c: { type: 'text' } }, fieldGroups: GROUPS, relatedLists: TABS, actionLayout: LAYOUT }))).toBeUndefined();
    });

    it('CONTROL: the plain package\'s item without the keys is admitted', () => {
        expect(ask(PARTNER, item({ fields: { tier: { type: 'text' } }, place: [{ field: 'tier', group: 'basic' }] }))).toBeUndefined();
    });

    it(`the base (${BASE}) extending its own object is refused too: its own arrangement is the object's`, () => {
        const err = ask(BASE, item({ fieldGroups: GROUPS }));
        expect(err?.issues?.map((i) => i.path)).toEqual(['fieldGroups']);
    });
});

/**
 * The maintainer's ruling on a `.custom` writer that is not the object's pair,
 * verbatim: 「保存和安装都拒绝」. Where the door can read the installed packages
 * (the save, restore and draft-promotion gate, through the engine's registry),
 * the writer is judged by ROLE: `pairsOf` of the object's owner, the lookup the
 * registry fold serves by. Each non-pair target kind is refused naming the
 * object's pair in the first sentence; the pair and an older per-package pair
 * on its own package's objects are admitted; a target whose owner the registry
 * does not know is not judged by role.
 */
describe('objectExtensionItemRefusal — a `.custom` writer is judged by role where the registry knows the owner', () => {
    const SALES = 'com.vendor.crm-sales';
    const SERVICE = 'com.vendor.crm-service';
    const LEGACY = `${SALES}.custom`;
    const PARTNER_PAIR = `${PARTNER}.custom`;
    // A business package the platform delivers (scope `project`, as Tasks and Notes is): an
    // extension of a kernel package's object is refused before this step (step 5a).
    const PLATFORM_BUSINESS = 'com.objectstack.platform-objects.work';
    const manifests: Record<string, Record<string, unknown>> = {
        [BASE]: { id: BASE, type: 'app' },
        [PAIR]: { id: PAIR, type: 'app', dependencies: { [BASE]: '*' } },
        [SALES]: { id: SALES, type: 'module', dependencies: { [BASE]: '*' } },
        [SERVICE]: { id: SERVICE, type: 'module', dependencies: { [BASE]: '*' } },
        // The per-package pair an earlier version created for the sales module, still installed.
        [LEGACY]: { id: LEGACY, type: 'app', dependencies: { [SALES]: '*' } },
        [PARTNER]: { id: PARTNER, type: 'app', dependencies: { [BASE]: '*' } },
        [PARTNER_PAIR]: { id: PARTNER_PAIR, type: 'app', dependencies: { [PARTNER]: '*' } },
        [PLATFORM_BUSINESS]: { id: PLATFORM_BUSINESS, type: 'plugin', scope: 'project', namespace: 'work' },
    };
    /** object → its owner's package id (`null` = registered by no package). */
    const owners: Record<string, string | null> = {
        crm_lead: BASE,
        crm_quote: SALES,
        crm_case: SERVICE,
        sys_task: PLATFORM_BUSINESS,
        crm_region__c: PAIR,
        loose_note: null,
    };
    const registry = {
        getObject: (name: string) => (name in owners ? { name } : undefined),
        getObjectOwner: (name: string) => (name in owners
            ? { packageId: owners[name] ?? undefined, definition: { name } }
            : undefined),
        getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
    };
    const ask = (binding: string, target: string, body: Record<string, unknown>, reg: unknown = registry) =>
        objectExtensionItemRefusal('object_extension', {
            item: { extend: target, ...body }, name: target, binding, registry: reg as never, scope: undefined,
        }) as (Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> }) | undefined;
    const firstSentence = (message: string | undefined) => (message ?? '').split('(ADR-0146 D10)')[0]!;

    it.each([
        ['an object of another App the writer\'s base depends on', PARTNER_PAIR, 'crm_lead', `is '${PAIR}'`],
        ['an object of a business package the platform delivers', PAIR, 'sys_task', `is '${PLATFORM_BUSINESS}.custom'`],
        ['an object the `.custom` package itself owns', PAIR, 'crm_region__c', 'has no paired `.custom` package'],
        ['an object registered by no package', PAIR, 'loose_note', 'has no paired `.custom` package'],
        ['a sibling module\'s object, from an older per-package pair', LEGACY, 'crm_case', `is '${PAIR}'`],
    ])('%s: refused VALIDATION_ERROR / 400 at each key, the first sentence naming the object\'s pair', (_kind, writer, target, pair) => {
        const err = ask(writer, target, { fieldGroups: GROUPS, relatedLists: TABS, actionLayout: LAYOUT });
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['fieldGroups', 'relatedLists', 'actionLayout']);
        expect(firstSentence(err?.message)).toContain(`object '${target}'`);
        expect(firstSentence(err?.message)).toContain(pair);
        for (const issue of err?.issues ?? []) expect(issue.message.length).toBeLessThanOrEqual(500);
    });

    it('CONTROL: the object\'s App pair is admitted, on the App\'s object and on a module\'s', () => {
        expect(ask(PAIR, 'crm_lead', { fieldGroups: GROUPS, relatedLists: TABS, actionLayout: LAYOUT })).toBeUndefined();
        expect(ask(PAIR, 'crm_quote', { fieldGroups: GROUPS })).toBeUndefined();
    });

    it('CONTROL: an older per-package pair is admitted on its own package\'s object while it is installed', () => {
        expect(ask(LEGACY, 'crm_quote', { fieldGroups: GROUPS, relatedLists: TABS })).toBeUndefined();
        // …and once it is not installed, it is no pair of that object any more.
        const { [LEGACY]: _gone, ...rest } = manifests;
        const uninstalled = { ...registry, getPackage: (id: string) => (id in rest ? { manifest: rest[id] } : undefined) };
        expect(ask(LEGACY, 'crm_quote', { fieldGroups: GROUPS }, uninstalled)?.status).toBe(400);
    });

    it('CONTROL: the same non-pair body without an arrangement key is admitted', () => {
        expect(ask(PARTNER_PAIR, 'crm_lead', { fields: { tier__c: { type: 'text' } } })).toBeUndefined();
    });

    it('a registry that does not answer the owner leaves the role unasked: the suffix rule alone', () => {
        const { getObjectOwner: _owner, ...noOwner } = registry;
        expect(ask(PARTNER_PAIR, 'crm_lead', { fieldGroups: GROUPS }, noOwner)).toBeUndefined();
        // The suffix rule still refuses a plain package there.
        expect(ask(PARTNER, 'crm_lead', { fieldGroups: GROUPS }, noOwner)?.status).toBe(400);
    });
});

describe('judgeExtensionArrangement — the pair lookup a door passes', () => {
    it('absent: a `.custom` package is admitted by its suffix (the `os validate` / `os build` doors)', () => {
        expect(judgeExtensionArrangement({ packageId: `${PARTNER}.custom`, objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS }] })).toEqual([]);
    });

    it('answering `undefined` for a target: that target is not judged by role, the others are', () => {
        const refusals = judgeExtensionArrangement({
            packageId: `${PARTNER}.custom`,
            objectExtensions: [{ extend: 'ghost', fieldGroups: GROUPS }, { extend: 'crm_lead', relatedLists: TABS }],
            pairsOf: (object) => (object === 'crm_lead' ? [PAIR] : undefined),
        });
        expect(refusals.map((r) => [r.path, r.object])).toEqual([['objectExtensions[1].relatedLists', 'crm_lead']]);
        expect(refusals[0]!.message).toContain(`is '${PAIR}'`);
    });

    it('a plain package is refused with the suffix rule\'s sentence whatever the lookup answers', () => {
        const refusals = judgeExtensionArrangement({
            packageId: PARTNER, objectExtensions: [{ extend: 'crm_lead', fieldGroups: GROUPS }], pairsOf: () => [PAIR],
        });
        expect(refusals).toHaveLength(1);
        expect(refusals[0]!.message).toContain('only the object extension of a base\'s paired `.custom` package');
    });
});

/**
 * [ADR-0168 D3, D5 rows 2–4] The access key `sharingModel` (an installed
 * object's default visibility as the customer sets it) is judged by the same
 * rule at the same doors: only the object's pair writes it. Written by the
 * pair, the item gate refuses it on an object that takes no adjustment.
 */
describe('[ADR-0168 D3] `sharingModel` — only the object\'s pair writes it', () => {
    const OTHER_PAIR = `${PARTNER}.custom`;
    const manifests: Record<string, Record<string, unknown>> = {
        [BASE]: { id: BASE, type: 'app' },
        [PAIR]: { id: PAIR, type: 'app', dependencies: { [BASE]: '*' } },
        [PARTNER]: { id: PARTNER, type: 'app', dependencies: { [BASE]: '*' } },
        [OTHER_PAIR]: { id: OTHER_PAIR, type: 'app', dependencies: { [PARTNER]: '*' } },
    };
    const definitions: Record<string, Record<string, unknown>> = {
        crm_opportunity: { name: 'crm_opportunity', label: 'Opportunity', sharingModel: 'public_read_write', fields: { name: { type: 'text' } } },
        crm_line: {
            name: 'crm_line', sharingModel: 'controlled_by_parent',
            fields: { opportunity: { type: 'master_detail', reference: 'crm_opportunity', required: true } },
        },
        crm_region: { name: 'crm_region', ownership: 'org', fields: { name: { type: 'text' } } },
        crm_audit: { name: 'crm_audit', isSystem: true, fields: { name: { type: 'text' } } },
    };
    const registry = {
        getObject: (name: string) => definitions[name],
        getObjectOwner: (name: string) => (name in definitions ? { packageId: BASE, definition: definitions[name] } : undefined),
        getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
    };
    const ask = (binding: string, target: string, body: Record<string, unknown>, reg: unknown = registry) =>
        objectExtensionItemRefusal('object_extension', {
            item: { extend: target, ...body }, name: target, binding, registry: reg as never, scope: undefined,
        }) as (Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> }) | undefined;

    it('acceptance 3: a package that is not a `.custom` one is refused at the key, by every door\'s judge', () => {
        const refusals = judgeExtensionArrangement({ packageId: PARTNER, objectExtensions: [{ extend: 'crm_opportunity', sharingModel: 'private' }] });
        expect(refusals.map((r) => [r.path, r.key])).toEqual([['objectExtensions[0].sharingModel', 'sharingModel']]);
        expect(refusals[0]!.message).toContain("default visibility (ADR-0168 D3)");
        const err = ask(PARTNER, 'crm_opportunity', { sharingModel: 'private' });
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['sharingModel']);
    });

    it('a `.custom` package that is not the object\'s pair is refused, naming the pair', () => {
        const err = ask(OTHER_PAIR, 'crm_opportunity', { sharingModel: 'private' });
        expect(err?.status).toBe(400);
        expect(err?.message).toContain(`is '${PAIR}'`);
    });

    it('CONTROL: the pair is admitted, tighter or wider', () => {
        expect(ask(PAIR, 'crm_opportunity', { sharingModel: 'private' })).toBeUndefined();
        expect(ask(PAIR, 'crm_opportunity', { sharingModel: 'public_read_write' })).toBeUndefined();
    });

    it.each([
        ['a detail, naming its master by label', 'crm_line', "its master 'Opportunity' (crm_opportunity)"],
        ['an object with no owner field', 'crm_region', 'has no owner field'],
        ['a platform object', 'crm_audit', 'is a platform object'],
    ])('the pair writing it on %s is refused at the key', (_kind, target, phrase) => {
        const err = ask(PAIR, target, { sharingModel: 'private' });
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['sharingModel']);
        expect(err?.message).toContain(phrase);
    });

    it('CONTROL: the pair\'s row on those objects without the key is admitted', () => {
        expect(ask(PAIR, 'crm_line', { fields: { note__c: { type: 'text' } } })).toBeUndefined();
    });
});
