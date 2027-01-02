// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which apps a person is offered (`./app-offer.ts`): an app whose menu leaves
 * them nothing to open is not, unless they administer the environment.
 *
 * The judge is driven over doubles of the services it reads. The whole path, a
 * real kernel and both doors, is `app-offer-48373.dogfood.test.ts` in
 * `packages/qa/dogfood`.
 */

import { describe, it, expect } from 'vitest';
// The menu filter reaches this by `import()`: pay its load at collection, not in a test's window.
import '@objectstack/spec/ui';
import { createAppOfferService } from './app-offer.js';

const field = { type: 'text' };
const object = (name: string, extra: object = {}) => ({ name, label: name, fields: { id: field }, ...extra });
const OBJECTS = [object('deal'), object('secret'), object('no_list', { enable: { apiEnabled: false } })];

const entry = (type: string, extra: object = {}) => ({ id: `n_${type}`, type, label: type, ...extra });
const DEAL = entry('object', { objectName: 'deal' });
const SECRET = entry('object', { objectName: 'secret' });
const LINK = entry('url', { url: 'https://example.com' });
const group = (...children: object[]) => entry('group', { children });
const area = (...navigation: object[]) => ({ id: 'a', label: 'Area', navigation });
const app = (name: string, navigation?: object[], extra: object = {}) => ({ name, label: name, ...(navigation ? { navigation } : {}), ...extra });

interface World {
    readable?: string[];
    capabilities?: string[];
    services?: Record<string, unknown>;
    objects?: () => unknown;
}

async function ask<T extends object>(apps: T[], { readable = ['deal'], capabilities = [], services = {}, objects = () => ({ items: OBJECTS }) }: World = {}) {
    const asked: unknown[][] = [];
    const all: Record<string, unknown> = {
        protocol: { getMetaItems: async ({ type }: { type: string }) => (type === 'object' ? objects() : { items: [] }) },
        security: {
            canReadObject: async (...question: unknown[]) => { asked.push(question); return readable.includes(question[0] as string); },
        },
        ...services,
    };
    const caller = { userId: 'u1', systemPermissions: capabilities };
    const offered = await createAppOfferService().offeredApps({ apps, caller, resolveService: async (name) => all[name] });
    return { offered, asked, caller };
}
const isOffered = async (navigation: object[] | undefined, world?: World, extra?: object) => (
    (await ask([app('crm', navigation, extra)], world)).offered.length === 1);

describe('what is left of a menu', () => {
    it.each<[string, object[] | undefined, object | undefined]>([
        ['an object the person may read', [DEAL], undefined],
        ['a readable object in a group', [group(DEAL)], undefined],
        ['a readable object in an area', undefined, { areas: [area(), area(SECRET), area(group(DEAL))] }],
        ['an unreadable object and a link', [SECRET, LINK], undefined],
        ['only a link', [LINK], undefined],
        ['only a page', [entry('page', { pageName: 'home' })], undefined],
        ['only a component', [entry('component', { componentRef: 'ai:chat' })], undefined],
        ['only an action', [entry('action', { actionDef: { actionName: 'go' } })], undefined],
        ['only the report index', [entry('report')], undefined],
        ['an entry the browser hides by `visible`', [{ ...LINK, visible: 'false' }], undefined],
        ['an entry whose `requiresObject` is registered', [{ ...LINK, requiresObject: 'deal' }], undefined],
    ])('offered: %s', async (_case, navigation, extra) => {
        expect(await isOffered(navigation, {}, extra)).toBe(true);
    });

    it.each<[string, object[] | undefined, object | undefined]>([
        ['only an object the person may not read', [SECRET], undefined],
        ['that object in nested groups', [group(group(SECRET))], undefined],
        ['that object in an area', [], { areas: [area(SECRET)] }],
        ['a child of an object entry the person may not read', [{ ...SECRET, children: [LINK] }], undefined],
        ['only separators and empty groups', [entry('separator'), group()], undefined],
        ['an entry asking for a capability the person lacks', [{ ...LINK, requiredPermissions: ['qa.nobody'] }], undefined],
        ['an entry whose `requiresObject` is not registered', [{ ...LINK, requiresObject: 'not_installed' }], undefined],
        ['an entry whose service is not running', [{ ...LINK, requiresService: 'not_running' }], undefined],
        ['an object that serves no list', [entry('object', { objectName: 'no_list' })], undefined],
        ['an area with no entries', undefined, { areas: [area()] }],
        ['an empty menu', [], undefined],
        ['no menu at all, whatever landing it names', undefined, { landing: [{ item: 'n_gone' }] }],
    ])('not offered: %s', async (_case, navigation, extra) => {
        expect(await isOffered(navigation, { readable: ['deal', 'no_list'] }, extra)).toBe(false);
    });
});

describe('who administers the environment', () => {
    it.each(['setup.access', 'studio.access'])('%s: every app is offered, and nothing is read for it', async (capability) => {
        const apps = [app('unreadable', [SECRET]), app('no_menu')];
        const { offered, asked } = await ask(apps, { capabilities: [capability] });
        expect(offered).toEqual(apps);
        expect(asked).toEqual([]);
    });

    it('another capability is not enough', async () => {
        expect(await isOffered([SECRET], { capabilities: ['manage_users'] })).toBe(false);
    });
});

describe('the answer', () => {
    it('two apps of one name are judged each on its own, and answered as they were asked', async () => {
        const closed = app('crm', [SECRET], { _packageId: 'com.a' });
        const open = app('crm', [SECRET, LINK], { _packageId: 'com.b' });
        const { offered } = await ask([closed, open, closed]);
        // The same object, its whole menu included: what is offered is not rewritten.
        expect(offered).toHaveLength(1);
        expect(offered[0]).toBe(open);
    });

    it('asks each object once, as the person, for a read by grant', async () => {
        const { asked, caller } = await ask([app('a', [SECRET]), app('b', [SECRET, DEAL]), app('c', [DEAL])]);
        expect(asked.map(([name]) => name).sort()).toEqual(['deal', 'secret']);
        for (const question of asked) expect(question.slice(1)).toEqual([caller, { byGrant: true }]);
    });
});

describe('a person who reads particular records of an object only', () => {
    // A pending approver, or a delegated administrator of business units: the
    // security service admits the read, but not by a grant.
    const security = { canReadObject: async (_object: string, _context: unknown, question?: { byGrant?: boolean }) => question?.byGrant !== true };

    it('has no list to open, so the object entry does not count; another entry does', async () => {
        expect(await isOffered([DEAL], { services: { security } })).toBe(false);
        expect(await isOffered([DEAL, LINK], { services: { security } })).toBe(true);
    });
});

describe('when it cannot tell', () => {
    it('a read check that throws is a no', async () => {
        const security = { canReadObject: async () => { throw new Error('store down'); } };
        expect(await isOffered([DEAL], { services: { security } })).toBe(false);
        expect(await isOffered([DEAL, LINK], { services: { security } })).toBe(true);
    });

    it('a security service without the read check withholds no object entry', async () => {
        expect(await isOffered([SECRET], { services: { security: {} } })).toBe(true);
    });

    it('objects that cannot be listed withhold no entry for `requiresObject`', async () => {
        const objects = () => { throw new Error('metadata down'); };
        expect(await isOffered([{ ...LINK, requiresObject: 'deal' }], { objects })).toBe(true);
    });
});
