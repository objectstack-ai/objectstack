// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, R7, M1] THE SHARING RULES FOLLOW A PACKAGE ACT THAT MOVES AN
 * OBJECT'S DEFAULT VISIBILITY.
 *
 * The customer's default visibility of an installed app's object is the
 * `sharingModel` of the object extension row of the app's paired `.custom`
 * package (ADR-0168 D2). Disabling the pair, enabling it again, or deleting it
 * changes the value served at once: the registry fold leaves a disabled or
 * withdrawn pair's extensions out. A sharing rule's grants are not written
 * while an object is public (`inertGrantReason`, `@objectstack/plugin-sharing`),
 * so an object the pair had widened to `public_read_write` holds no rule grant
 * on the records written in that window; when the act returns it to the app's
 * narrower value, the people a rule shares with read fewer records, with no
 * error, and a restart does not heal a declared rule (its backfill version does
 * not hash the default visibility). The Setup door reconciles after its own
 * write (`object-default-visibility.ts`); the package doors did not.
 *
 * The doors of `./packages.ts` (`PATCH /packages/:id/enable`,
 * `PATCH /packages/:id/disable`, `DELETE /packages/:id`) ask this module:
 *
 *  1. {@link servedDefaultVisibilities} before the registry changes;
 *  2. {@link reconcileChangedDefaultVisibilities} after it has, which names
 *     every object whose served default visibility differs and queues the
 *     reconcile of all its sharing rules (`sharingRules.evaluateAllRulesForObject`,
 *     declared and authored alike) behind the door's answer, so a large
 *     object never holds the request. That is the bulk-write re-grant's
 *     shape (`ruleRegrantQueue`, `@objectstack/plugin-sharing`): serialized,
 *     best-effort, a failure named at `warn`.
 *
 * The question is "did the served value change", in both directions: an
 * object returning to a narrower value gets its grants written, one returning
 * to a wider value has its rules reconciled too (the reconcile is idempotent,
 * and the boot pass would only ever see the narrower half). Nothing here
 * changes what the door answers, reads or refuses.
 */

import { servedSharingModelOf, type ServedSharingModel } from './object-default-visibility.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The registry member the snapshot reads. */
interface ServedObjectsRegistry {
    getAllObjects?(): unknown[];
}

/** The sharing-rule service member the reconcile calls. */
interface ObjectRuleReconciler {
    evaluateAllRulesForObject(object: string): Promise<number>;
}

/** Each served object's default visibility, by name, as the sharing service reads it. */
export function servedDefaultVisibilities(registry: unknown): Map<string, ServedSharingModel> {
    const out = new Map<string, ServedSharingModel>();
    const all = (registry as ServedObjectsRegistry | null | undefined)?.getAllObjects?.() ?? [];
    for (const served of all) {
        const name = (served as { name?: unknown } | null)?.name;
        if (typeof name === 'string' && name !== '') out.set(name, servedSharingModelOf(served));
    }
    return out;
}

/**
 * The objects served both before and after whose default visibility differs,
 * sorted. An object the act removed has no records left to share; one it added
 * is new to every rule.
 */
export function changedDefaultVisibilityObjects(
    before: ReadonlyMap<string, ServedSharingModel>,
    after: ReadonlyMap<string, ServedSharingModel>,
): string[] {
    const changed: string[] = [];
    for (const [name, value] of after) {
        const was = before.get(name);
        if (was !== undefined && was !== value) changed.push(name);
    }
    return changed.sort();
}

/** The serialized queue the reconciles run on: one at a time, never awaited by a door. */
let chain: Promise<void> = Promise.resolve();

/**
 * Resolves once every reconcile queued BEFORE this call has settled. The seam
 * the tests read the queued half through; no door awaits it.
 */
export function packageSharingReconcileIdle(): Promise<void> {
    return chain;
}

/**
 * After a package act: compare the served default visibilities with
 * `before`, and queue the reconcile of the sharing rules of every object that
 * changed. Answers the objects queued. Never throws, never waits on a
 * reconcile: a deployment with no sharing-rule service queues nothing.
 */
export async function reconcileChangedDefaultVisibilities(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    registry: unknown,
    before: ReadonlyMap<string, ServedSharingModel>,
    packageId: string,
): Promise<string[]> {
    const logger = deps.logger ?? console;
    let objects: string[];
    let rules: ObjectRuleReconciler | undefined;
    try {
        objects = changedDefaultVisibilityObjects(before, servedDefaultVisibilities(registry));
        if (objects.length === 0) return [];
        const service = await deps.resolveService(context, 'sharingRules', context.environmentId);
        rules = typeof service?.evaluateAllRulesForObject === 'function' ? service : undefined;
    } catch (err: any) {
        logger.warn?.(
            `[Packages] package '${packageId}' changed the default visibility of some objects, but their sharing rules `
            + 'were not reconciled, so a rule may share none of the records written while an object was public until '
            + `each is saved: ${err?.message ?? String(err)}`,
        );
        return [];
    }
    if (!rules) return [];
    const reconciler = rules;
    for (const object of objects) {
        chain = chain.then(async () => {
            try {
                await reconciler.evaluateAllRulesForObject(object);
            } catch (err: any) {
                try {
                    logger.warn?.(
                        `[Packages] package '${packageId}' changed the default visibility of object '${object}', but its `
                        + 'sharing rules were not reconciled, so a rule may share none of the records written while it '
                        + `was public until each is saved: ${err?.message ?? String(err)}`,
                    );
                } catch { /* a logger that throws must not poison the queue */ }
            }
        });
    }
    return objects;
}
