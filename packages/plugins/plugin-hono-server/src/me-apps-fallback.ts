// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The apps `GET /me/apps` lists where no protocol service answers: the engine
 * registry's, then the metadata service's for what the registry does not hold.
 *
 * With a protocol service the endpoint takes its served list (the one
 * `GET /meta/app` serves) as the whole answer and never comes here. This
 * composition keeps that list's rules over the two stores, so a degraded
 * answer names the same apps:
 *
 * - An app is its name AND the package that holds it. Two packages that hold
 *   one name hold two apps, and both are here for the caller to be judged
 *   against each on its own.
 * - The app of a `.custom` package stands in for its base's app (ADR-0146 D8
 *   item 2), and an app no package holds stands in for a package's of its name
 *   (ADR-0048). This is settled BEFORE any permission is judged: a caller who
 *   may not open the app that stands in is not offered the one it replaces.
 * - A disabled package holds no name (ADR-0150): neither its own app nor a
 *   customization of it is here.
 */

import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import type { IMetadataService, IObjectQLEngine } from '@objectstack/spec/contracts';

/** An app as either store holds it: the members this module and its caller read. */
export interface HeldApp {
    name: string;
    requiredPermissions?: unknown;
    /** The package that holds the app, stamped on every item of both stores. */
    _packageId?: unknown;
    /** ADR-0146 D2: the package whose item of this name a `.custom` package replaces. */
    overrides?: unknown;
}

/** The items of `list` that are apps with a name. */
export function namedApps(list: readonly unknown[]): HeldApp[] {
    return list.filter((app): app is HeldApp => {
        const name = (app as { name?: unknown } | null | undefined)?.name;
        return typeof name === 'string' && name !== '';
    });
}

/** The package that holds `app`; `undefined` for the environment's own (`sys_metadata` marks a stored row, not a package). */
function packageOf(app: HeldApp): string | undefined {
    const id = app._packageId;
    return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}

/** The package whose app a `.custom` package's `app` says it replaces (ADR-0146 D2). */
function declaredBaseOf(app: HeldApp): string | undefined {
    if (!isCustomizationPackage(packageOf(app))) return undefined;
    const base = (app.overrides as { package?: unknown } | null | undefined)?.package;
    return typeof base === 'string' && base !== '' ? base : undefined;
}

/** Whether `candidate` is listed in the place of `app`. */
function standsInFor(candidate: HeldApp, app: HeldApp): boolean {
    const holder = packageOf(app);
    if (candidate === app || candidate.name !== app.name || holder === undefined) return false;
    // A module's customizations live in its App's pair, so the declaration can
    // name a package that the pair's id does not.
    return packageOf(candidate) === undefined
        || (declaredBaseOf(candidate) ?? customizationBasePackageId(packageOf(candidate))) === holder;
}

/**
 * The registry's own answer to "is this package disabled?". The member is not
 * on the contract's registry view, so it is asked when present; a registry
 * without it disables nothing.
 */
function packageDisabledReader(registry: unknown): (packageId: string | undefined) => boolean {
    const predicate = (registry as { isPackageDisabled?: unknown } | null | undefined)?.isPackageDisabled;
    return (packageId) => packageId !== undefined && typeof predicate === 'function' && predicate.call(registry, packageId) === true;
}

/**
 * The apps both stores hold, by the rules above. A store that is absent or
 * fails contributes nothing, as the endpoint has always answered.
 */
export async function appsWithoutProtocol(ctx: { getService<T>(name: string): T | undefined }): Promise<HeldApp[]> {
    let registry: IObjectQLEngine['registry'] | undefined;
    const apps: HeldApp[] = [];
    try {
        registry = ctx.getService<IObjectQLEngine>('objectql')?.registry;
        apps.push(...namedApps(registry?.getAllApps?.() ?? []));
    } catch { /* registry unavailable: the metadata service answers alone */ }
    try {
        const registered = [...apps];
        const listed = await ctx.getService<IMetadataService>('metadata')?.list?.('app');
        for (const app of namedApps(listed ?? [])) {
            // The registry's app of this name and package is the current one.
            // Where either names no package they cannot be told apart, so the
            // metadata service's copy is not another app: it could state fewer
            // `requiredPermissions` than the one the registry holds.
            const holder = packageOf(app);
            const held = registered.some((a) => {
                if (a.name !== app.name) return false;
                const other = packageOf(a);
                return holder === undefined || other === undefined || other === holder;
            });
            if (!held) apps.push(app);
        }
    } catch { /* metadata service optional */ }
    const isDisabled = packageDisabledReader(registry);
    const enabled = apps.filter((app) => !isDisabled(packageOf(app)) && !isDisabled(declaredBaseOf(app)));
    return enabled.filter((app) => !enabled.some((candidate) => standsInFor(candidate, app)));
}
