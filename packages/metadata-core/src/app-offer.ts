// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which apps a signed-in person is OFFERED, in the launcher and by
 * `GET /me/apps`: the question, and the kernel service that answers it.
 *
 * `@objectstack/plugin-hono-server` serves `GET /me/apps` and does not depend
 * on `@objectstack/rest`, which owns the menu filter `GET /meta/app` applies.
 * So `rest` registers the judge under {@link APP_OFFER_SERVICE} and the
 * endpoint asks it when one is registered; the two share only these names.
 *
 * Being offered is not being allowed: an app that is not offered still opens
 * by its address, and what is in it stays protected by its own rights.
 */

/** The kernel service slot the judge is registered in. */
export const APP_OFFER_SERVICE = 'app-offer';

/** One question: of `apps`, which is `caller` offered? */
export interface AppOfferRequest<TApp> {
    /** The apps the person may enter, as the metadata protocol serves them. */
    readonly apps: readonly TApp[];
    /** The signed-in person's execution context, `systemPermissions` resolved. */
    readonly caller: { readonly userId?: unknown; readonly systemPermissions?: readonly string[] };
    /**
     * A service of the kernel that OWNS the request, or `undefined` when it has
     * none. On a host that serves several environments that is not the kernel
     * the judge is registered in.
     */
    readonly resolveService: (name: string) => Promise<unknown>;
}

/** The judge. Answers a subset of `apps`, the same objects in the same order. */
export interface IAppOfferService {
    offeredApps<TApp>(request: AppOfferRequest<TApp>): Promise<TApp[]>;
}
