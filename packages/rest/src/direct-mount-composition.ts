// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The composition step that mounts `@objectstack/rest`'s direct-mount
 * registrars and records what they mounted (#5822).
 *
 * ## Why this is a module and not four blocks inside `rest-api-plugin.ts`
 *
 * It is the one place that knows WHICH registrars bypass `RouteManager` and
 * under which conditions each is called. Before #5822 that knowledge existed
 * twice: once in the plugin's `start()`, and once — copied by hand — in
 * `rest-route-ledger.conformance.test.ts`, which re-invoked the two registrars
 * against a mock server to enumerate them. A third registrar added to the
 * plugin would have been mounted, undocumented and unguarded, with every test
 * still green. Now the guard drives THIS function, so the set of registrars is
 * declared once and the ledger sees whatever production mounts.
 *
 * ## The honesty contract, in both directions
 *
 * Each registrar returns the array it iterated to mount, and that array is what
 * gets recorded on the `RestServer`. So:
 *
 *  - a route this boot mounted ⇒ it is enumerable through `getRoutes()` and
 *    appears in `GET {apiPath}/openapi.json`;
 *  - a route this boot skipped ⇒ nothing is recorded, nothing is documented,
 *    and the 404 a caller would get from that deployment is what the document
 *    says too. (No registrar takes that branch today — both mount
 *    unconditionally, see below — so it is the contract for the next one.)
 *
 * [#7563] That second bullet promised a 404 and, for `POST /packages/publish`,
 * did not get one: with no owner for the path, the dispatcher's
 * `/packages/:id` matched it (`id = "publish"`) and the router answered 405
 * with THAT route's `Allow` set. The publish route therefore mounts on every
 * boot and answers its own honest 404. [#14503] The three package routes that
 * used to sit behind the `package`-service gate beside it (`GET /packages`,
 * `GET /packages/:id`, `DELETE /packages/:id`) are gone from the registrar
 * altogether — `packages/runtime`'s `/packages` domain is their single
 * implementation — so the package registrar carries no service gate at all
 * now, and neither does this step.
 *
 * What is deliberately NOT recorded is any verdict about a service that a
 * later phase could still contradict: the federation routes mount
 * unconditionally and decide per request whether the `external-datasource`
 * service is there (503 if not), and the publish route resolves the `package`
 * service per request (404 if none is composed), so this file records both as
 * mounted and says nothing about either service being available.
 */

import type { PluginContext } from '@objectstack/core';
import type { IHttpServer } from '@objectstack/spec/contracts';
import type { PackageService } from '@objectstack/service-package';
import { registerPackageRoutes, type PackageRoutesOptions } from './package-routes.js';
import { registerExternalDatasourceRoutes } from './external-datasource-routes.js';
import type { DirectMountRecorder } from './direct-mount.js';
import { tenancyPostureInForce } from './direct-mount-tenancy-posture.js';

export interface DirectMountComposition {
    /** The host server the registrars mount on — the same one `RestServer` wraps. */
    server: IHttpServer;
    /** Where the mounted facts land, so `getRoutes()` reports them. */
    recorder: DirectMountRecorder;
    /** Service lookups (`package`) and the logger this step reports through. */
    ctx: PluginContext;
    /** The configured API base, e.g. `/api/v1`. */
    versionedBase: string;
    /**
     * [#7033 / #7023] Resolves the caller's execution context for the direct-
     * mount gates — the `RestServer`'s own resolver, so the checks read the
     * same identity the rest of the surface does.
     *
     * [#9686] Handed to BOTH registrars this step mounts. It used to reach only
     * `registerPackageRoutes`, and that asymmetry was the whole of the
     * federation family's exposure: one registrar got the identity and applied
     * the shared anonymous floor while the other got nothing and checked
     * nothing — including on the two routes that write. There is no reading of
     * this composition under which one direct mount needs the caller's identity
     * and its neighbour does not, so the resolver is passed to every registrar
     * mounted here, and a registrar added later inherits the same wiring.
     */
    resolveExecutionContext?: PackageRoutesOptions['resolveExecutionContext'];
    /** What a package route's caller is served of a package ({@link PackageRoutesOptions.resolvePackageAnswer}). */
    resolvePackageAnswer?: PackageRoutesOptions['resolvePackageAnswer'];
    /** ADR-0006 project scoping — mirrors the package routes under the scoped base. */
    enableProjectScoping?: boolean;
    /** `'auto'` (both bases) or `'required'` (scoped only). */
    projectResolution?: string;
}

/**
 * Mount the direct-mount registrars for this boot and record every route they
 * mounted on {@link DirectMountComposition.recorder}.
 */
export function mountAndRecordDirectRoutes(composition: DirectMountComposition): void {
    const { server, recorder, ctx, versionedBase, resolveExecutionContext } = composition;
    const enableProjectScoping = composition.enableProjectScoping ?? false;
    const projectResolution = composition.projectResolution ?? 'auto';

    // Package management routes. [#7563] The registrar is called on EVERY boot
    // and the `package` service is handed to it as a RESOLVER, not as a
    // resolved instance — the gate did not move, it stopped being a
    // boot-instant snapshot. `objectstack serve` registers the capability
    // providers (`requires: ['marketplace']` → `PackageServicePlugin`) after
    // `createRestApiPlugin`, and start order follows registration order for
    // plugins with no edge between them, so asking once here answered "no
    // package service" on precisely the deployments that have one.
    //
    // `registerPackageRoutes` mounts `POST /packages/publish` either way
    // (nobody else serves it, and an unowned path is answered by a
    // `/packages/:id` sibling's 405 instead of a 404 — #7563) and, since
    // #14503, nothing else: the three read/delete routes it used to gate on
    // that resolver are served by the dispatcher's `/packages` domain alone.
    // It reports back exactly what it mounted, so the record is the mount.
    const resolvePackageService = () => {
        try {
            return ctx.getService<PackageService>('package');
        } catch {
            // Not registered (yet) — an absence, not a failure.
            return undefined;
        }
    };
    try {
        // `required` scoping serves ONLY the scoped variant; `auto` serves
        // both. Unchanged from the pre-#5822 plugin — expressed as the list
        // of bases so the mount and the record cannot disagree about it.
        const scopedBase = `${versionedBase}/environments/:environmentId`;
        const bases = enableProjectScoping
            ? (projectResolution === 'required' ? [scopedBase] : [versionedBase, scopedBase])
            : [versionedBase];
        for (const base of bases) {
            recorder.recordDirectMountedRoutes(
                registerPackageRoutes(server, resolvePackageService, base, {
                    resolveExecutionContext,
                    resolvePackageAnswer: composition.resolvePackageAnswer,
                    // The posture of the kernel `resolvePackageService` reads,
                    // through the reader the federation registrar below uses.
                    resolveTenancyPosture: () => tenancyPostureInForce(ctx),
                }),
            );
        }
        ctx.logger.info('Package management routes registered');
    } catch (e: any) {
        // Nothing is recorded on this path, for the same reason the federation
        // arm below records nothing when it throws: a registrar that failed
        // part-way may have mounted some rows, and under-claiming is the safe
        // direction.
        ctx.logger.warn('Package management routes registration failed', { error: e?.message });
    }

    // External Datasource Federation routes (ADR-0015): catalog / draft /
    // import / validate. Registered unconditionally — they degrade gracefully
    // (503) when the `external-datasource` service is absent.
    // NOTE: the datasource *lifecycle* routes (ADR-0015 Addendum:
    // list / test / create / update / remove) moved to the private
    // `@objectstack/datasource-admin` package, which registers its own.
    try {
        recorder.recordDirectMountedRoutes(
            // [#9686] The resolver is the SAME one the package registrar above
            // receives — this family's anonymous floor reads the identity the
            // rest of the surface reads, and a deployment that wires no
            // resolver refuses rather than serves (the registrar fails closed).
            registerExternalDatasourceRoutes(server, ctx, versionedBase, { resolveExecutionContext }),
        );
        ctx.logger.info('Datasource federation routes registered');
    } catch (e: any) {
        // Nothing is recorded on this path: a registrar that threw part-way
        // may have mounted some routes, and under-claiming a mounted route is
        // the safe direction — a document that omits a live route is visibly
        // incomplete, one that invents a dead route is not.
        ctx.logger.warn('Datasource federation routes registration failed', { error: e?.message });
    }
}
