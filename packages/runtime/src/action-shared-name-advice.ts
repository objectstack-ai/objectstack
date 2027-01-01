// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44488, ADR-0126 §4] What the activation door tells a caller to do when it
 * refuses to switch an action name that several declarations share.
 *
 * Who can change a name depends on who owns the action, so the sentence names
 * only ways that work for the owners the refusal counted:
 *
 *  - one package: its author gives the actions distinct names;
 *  - an action of the environment: it is saved under a new name, and the old
 *    one removed. That works beside an app's action, while the app stays on;
 *  - save for one stored with NO package where an app ships the name as an
 *    action item: that seals the name, so a save and a delete of the stored one
 *    are both refused, also while the app is disabled. Only the app's author can
 *    part the two. An app that ships it only inside its object seals nothing;
 *  - several apps: the author of one of them.
 *
 * ⛔ "Disable the app, then switch the environment's action" is not among them:
 * the switch is stored by name, so it stops the app's action too once the app
 * is enabled again. Disabling the app is named for what it does, which is to
 * stop the app's own action; and only where the Packages page offers it,
 * because the disable door refuses an installed package of type `app`.
 */

import { isWritablePackage } from '@objectstack/metadata-protocol';

/** The owner of an action the environment stored with no package, where every other owner is a package id. */
export const ENVIRONMENT_OWNER = Symbol('environment');

/** A package id, {@link ENVIRONMENT_OWNER}, or `undefined` where the owner cannot be told. */
export type ActionOwner = string | typeof ENVIRONMENT_OWNER | undefined;

const ONE_AUTHOR = 'To switch one of them alone, give the actions distinct machine names.';

/** Does a read-only package ship an action ITEM of this name, which seals a package-less stored one? */
function sealedByApp(engine: unknown, actionName: string): boolean {
    const registry = (engine as { registry?: { listItems?(type: string): readonly unknown[] } } | null | undefined)?.registry;
    return (registry?.listItems?.('action') ?? []).some((item) => {
        const { name, _packageId: owner } = (item ?? {}) as { name?: unknown; _packageId?: unknown };
        return name === actionName && typeof owner === 'string' && owner !== 'sys_metadata' && !isWritablePackage(engine, owner);
    });
}

/** The advice for the owners of the declarations a refusal counted, one entry per declaration. */
export function sharedActionNameAdvice(engine: unknown, actionName: string, declared: readonly ActionOwner[]): string {
    const owners = new Set(declared);
    // One owner, or one that cannot be told: whoever develops them.
    if (owners.size < 2 || owners.has(undefined)) return ONE_AUTHOR;

    const packages = [...owners].filter((owner): owner is string => typeof owner === 'string');
    const apps = packages.filter((id) => !isWritablePackage(engine, id));
    const stored = owners.has(ENVIRONMENT_OWNER);
    const advice: string[] = [];
    if (apps.length < packages.length || (stored && !sealedByApp(engine, actionName))) {
        advice.push(
            `One of them is this environment's own: to switch one alone, save that one under a new name in a package of ` +
            `this environment, and remove the one with the old name.`,
        );
    } else if (stored) {
        advice.push(
            `One of them is this environment's own, stored in no package, and cannot be changed or removed while the app ` +
            `is installed: to switch one alone, the app's author has to give the app's action another name.`,
        );
    }
    if (apps.length > 1) {
        advice.push(`${advice.length > 0 ? 'The others' : 'They'} belong to different apps: to switch one alone, the author of one app has to give its action another name.`);
    }
    if (apps.length > 0) {
        advice.push(`To stop an app's action without that, disable the whole app, where Setup → Packages offers it.`);
    }
    return advice.join(' ');
}
