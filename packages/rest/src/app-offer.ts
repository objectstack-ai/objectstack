// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which apps a person is OFFERED: an app is offered when its menu leaves them
 * at least one thing to open, or when they administer the environment.
 *
 * ## What is left of a menu
 *
 * First what `GET /meta/app` serves this person, by that door's own gate
 * ({@link createMetaListReadGate}): ⛔ never a second reading of it here. An app
 * that door withholds whole is not offered. Of the entries it serves, all
 * count but these:
 *
 *  - a separator, and a group or an area with nothing left in it;
 *  - an `object` entry whose object the person may not read, with its
 *    children, as the console's side menu drops it. Asked `byGrant`: whoever
 *    reads one record as its pending approver has no list to open;
 *  - an entry whose `requiresObject` is not registered.
 *
 * A link, page, component, action or the report index counts: nothing the
 * server knows refuses it. So does an entry hidden by `visible`, a predicate
 * only the browser evaluates.
 *
 * ## Who administers
 *
 * Whoever holds `setup.access` or `studio.access`, the capabilities that
 * already admit a person to an app that is not published. They are offered
 * every app they may enter, so an app nobody was granted yet does not
 * disappear from the one who has to grant it.
 *
 * ## When it cannot tell
 *
 * A read check that throws is a "no", as its contract requires. A deployment
 * whose security service has no read check, or whose objects cannot be listed,
 * withholds nothing on that ground.
 */

import type { AppOfferRequest, IAppOfferService } from '@objectstack/metadata-core';
import {
    createMetaListReadGate,
    loadObjectItems,
    type MetaItemReadGateSources,
    type MetaReadGatePermissionSetResolver,
} from './meta-item-read-gate.js';

/** The capabilities that make a person an administrator of the environment. */
const ADMINISTRATOR_CAPABILITIES: readonly string[] = ['setup.access', 'studio.access'];

/** The faces of the metadata protocol the judge reads, each feature-detected. */
interface AppOfferProtocol {
    getMetaItems?(request: { type: string }): Promise<unknown>;
    getMetaItemsForExecution?(request: { type: string }): Promise<unknown>;
}

/** The read check, feature-detected (`ISecurityService.canReadObject`). */
interface ObjectReadCheck {
    canReadObject?(object: string, context: unknown, question: { byGrant: true }): Promise<boolean>;
}

/** Carries an app's place in the question through the gate, which answers copies. */
const PLACE = Symbol('app-offer.place');

/** The gate's inputs, read from the services of the kernel that owns the request. */
function gateSources(
    { caller, resolveService }: AppOfferRequest<unknown>,
    protocol: AppOfferProtocol | undefined,
    navPruneLogged: Set<string>,
): MetaItemReadGateSources {
    const lists = new Map<string, Promise<unknown>>();
    const resolveSecurityService = async () => (
        await resolveService('security') as MetaReadGatePermissionSetResolver | undefined);
    return {
        resolveCaller: async () => caller,
        resolveSecurityService,
        // Each list is read once for one question: the gate and the
        // `requiresObject` check below both ask for the objects.
        listMetaItems: (type) => {
            let list = lists.get(type);
            if (!list) {
                list = (async () => (type === 'object' && typeof protocol?.getMetaItemsForExecution === 'function'
                    ? protocol.getMetaItemsForExecution({ type })
                    : protocol?.getMetaItems?.({ type })))();
                lists.set(type, list);
            }
            return list;
        },
        serviceProbe: () => async (name) => {
            try { return (await resolveService(name)) != null; } catch { return false; }
        },
        navPruneLogged,
        navDatasetReads: {
            protocol,
            resolveAnalyticsService: () => resolveService('analytics'),
            resolveSecurityService,
            resolveDataEngine: () => resolveService('objectql'),
        },
    };
}

/** An entry's own verdict: `false` takes its children with it. */
type EntryCheck = (entry: any) => Promise<boolean>;

/** Does `entries` hold one thing to open? Stops at the first. */
async function opensSomething(entries: unknown, mayOpen: EntryCheck): Promise<boolean> {
    if (!Array.isArray(entries)) return false;
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || entry.type === 'separator') continue;
        if (!(await mayOpen(entry))) continue;
        if (entry.type !== 'group' || await opensSomething(entry.children, mayOpen)) return true;
    }
    return false;
}

/** The judge `GET /me/apps` asks, registered by `createRestApiPlugin`. */
export function createAppOfferService(): IAppOfferService {
    const navPruneLogged = new Set<string>();
    return {
        async offeredApps<TApp>(request: AppOfferRequest<TApp>): Promise<TApp[]> {
            const { apps, caller, resolveService } = request;
            if (ADMINISTRATOR_CAPABILITIES.some((capability) => caller.systemPermissions?.includes(capability))) {
                return [...apps];
            }
            const protocol = await resolveService('protocol') as AppOfferProtocol | undefined;
            const sources = gateSources(request, protocol, navPruneLogged);
            const served = await createMetaListReadGate(sources, 'app')(
                apps.map((app, place) => ({ ...app, [PLACE]: place })));

            const security = await resolveService('security') as ObjectReadCheck | undefined;
            const reads = new Map<string, Promise<boolean>>();
            const mayRead = (object: string): Promise<boolean> => {
                if (typeof security?.canReadObject !== 'function') return Promise.resolve(true);
                let read = reads.get(object);
                if (!read) {
                    read = (async () => (await security.canReadObject!(object, caller, { byGrant: true })) === true)()
                        .catch(() => false);
                    reads.set(object, read);
                }
                return read;
            };
            let registered: Promise<Set<string>> | undefined;
            const isRegistered = async (object: string): Promise<boolean> => {
                registered ??= loadObjectItems(sources).then((items) => new Set(items.map((item) => item?.name)));
                const names = await registered;
                return names.size === 0 || names.has(object);
            };
            const mayOpen: EntryCheck = async (entry) => {
                if (typeof entry.requiresObject === 'string' && !(await isRegistered(entry.requiresObject))) return false;
                return entry.type !== 'object' || typeof entry.objectName !== 'string' || mayRead(entry.objectName);
            };

            const offered = await Promise.all(served.map(async (app) => (
                await opensSomething(app.navigation, mayOpen)
                || await opensSomething(
                    (Array.isArray(app.areas) ? app.areas : []).flatMap((area: any) => area?.navigation ?? []), mayOpen))));
            return served.flatMap((app, index) => (offered[index] ? [apps[app[PLACE]]!] : []));
        },
    };
}
