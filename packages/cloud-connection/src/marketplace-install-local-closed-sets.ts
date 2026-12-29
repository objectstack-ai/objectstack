// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The install door's warning for a permission set an upgrade leaves granting
 * nothing.
 *
 * ## What it says
 *
 * A customer's adjustment that no longer composes with the app's set closes
 * the whole set (ADR-0168 D4.7): every holder loses what it gave. The access
 * upgrade check lists that finding (`unreadable`), and by ruling 7882563871 it
 * asks no acknowledgement for it, so the upgrade installs. This module turns
 * each such set into one `advisories` element, a `warning`: the set, how many
 * people hold it, and the way back. The success answer carries it, and so does
 * a refusal the upgrade got for another finding, where it is said as what
 * would follow, since nothing was written.
 *
 * Only what THIS upgrade causes: a finding the check marks `unchanged` was so
 * under the installed version, and is not said here.
 *
 * ## Who counts the holders
 *
 * `ISecurityService.describePermissionSetUsage`, the reading Setup's
 * permission-set list shows: a person counts once, held directly or through a
 * position, in the caller's active organization. ⛔ Nothing is counted here. It
 * is asked as the person installing, so the service decides whether they may
 * see the number. Every way of having no number (no service, no organization, a
 * caller who may not see it, a failed read) is `holderCount: null` and is said
 * as unread, never as `0`.
 */

import { resolveStackCollection, type PluginContext } from '@objectstack/core';
import type { ISecurityService, SecurityContext } from '@objectstack/spec/contracts';
import type { AccessFinding } from './access-upgrade-findings.js';

/** The rule id of the warning. */
export const SET_GRANTS_NOTHING = 'access-adjustment-set-grants-nothing';

/** One permission set the upgrade leaves granting nothing: the advisory shape of `advisories`, plus what a client draws without parsing a sentence. */
export interface InstallClosedSetAdvisory {
    rule: typeof SET_GRANTS_NOTHING;
    severity: 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
    /** The set's machine name, its label in the incoming version, and the app package that ships it. */
    permissionSet: string;
    label?: string;
    packageId: string;
    /** Why the adjustment cannot be applied: a schema's own words, for whoever repairs it. */
    reason?: string;
    /** People holding the set in the caller's active organization; `null`: not read. */
    holderCount: number | null;
}

/** The listed adjustments that close a permission set and did not before this upgrade. */
function closedByThisUpgrade(adjustments: readonly AccessFinding[] | null | undefined): AccessFinding[] {
    return (adjustments ?? []).filter(
        (f) => f?.type === 'permission_extension' && f.class === 'unreadable' && f.unchanged !== true && typeof f.name === 'string',
    );
}

async function readHolderCounts(
    ctx: PluginContext,
    manifestId: string,
    sets: string[],
    caller: SecurityContext | undefined,
): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    let security: Partial<ISecurityService> | undefined;
    try { security = ctx.getService<Partial<ISecurityService>>('security'); } catch { /* no security service */ }
    if (typeof security?.describePermissionSetUsage !== 'function' || !caller) return counts;
    try {
        for (const usage of await security.describePermissionSetUsage(sets, caller)) {
            if (typeof usage.holderCount === 'number') counts.set(usage.permissionSet, usage.holderCount);
        }
    } catch (err: any) {
        ctx.logger?.warn?.(
            `[MarketplaceInstallLocal] upgrade of ${manifestId}: the holders of ${sets.map((s) => `'${s}'`).join(', ')} `
            + `could not be read: ${err?.message ?? err}`,
        );
    }
    return counts;
}

/** What happened (`done`), or what would (an upgrade that was stopped), in one sentence each. */
function messageOf(set: string, count: number | null, done: boolean): string {
    const outcome = `Permission set '${set}' ${done ? 'grants nothing now' : 'would grant nothing after this upgrade'}: the `
        + `adjustment made to it in this system ${done ? 'no longer fits' : 'would no longer fit'} the app's new version.`;
    if (count === null) return `${outcome} How many people hold it could not be read.`;
    if (count === 0) return `${outcome} Nobody in your organization holds it.`;
    const loses = done ? (count === 1 ? 'has lost' : 'have lost') : 'would lose';
    return `${outcome} ${count === 1 ? '1 person' : `${count} people`} in your organization ${count === 1 ? 'holds' : 'hold'} it `
        + `and ${loses} what it gave.`;
}

/**
 * One warning per permission set this upgrade leaves granting nothing; `[]`
 * when there is none, and then no holder is read. Never fails the install.
 */
export async function closedSetAdvisories(
    ctx: PluginContext,
    manifestId: string,
    incoming: unknown,
    adjustments: readonly AccessFinding[] | null | undefined,
    caller: SecurityContext | undefined,
): Promise<InstallClosedSetAdvisory[]> {
    const closed = closedByThisUpgrade(adjustments);
    if (closed.length === 0) return [];
    const counts = await readHolderCounts(ctx, manifestId, [...new Set(closed.map((f) => f.name as string))], caller);
    const labels = new Map((resolveStackCollection(incoming, 'permissions') as Array<{ name?: unknown; label?: unknown } | null>)
        .map((set) => [set?.name, set?.label]));
    return closed.map((f) => {
        const holderCount = counts.get(f.name) ?? null;
        const label = labels.get(f.name);
        const reason = typeof f.reason === 'string' && f.reason !== '' ? f.reason : undefined;
        return {
            rule: SET_GRANTS_NOTHING,
            severity: 'warning',
            where: `permission set "${f.name}"`,
            path: 'permissions',
            message: messageOf(f.name, holderCount, true),
            hint: 'To give it back, open Upgrade Notices in Setup and choose "Delete this adjustment" to return to the app\'s '
                + `set, or open the set, choose Adjust and save your changes again.${reason ? ` Reason: ${reason}` : ''}`,
            permissionSet: f.name,
            ...(typeof label === 'string' && label !== '' ? { label } : {}),
            packageId: f.package,
            ...(reason ? { reason } : {}),
            holderCount,
        };
    });
}

/**
 * A refusal the upgrade got for something else, saying these too: in its
 * `details.advisories` and at the end of its message. They stand beside what
 * the refusal asks to confirm, so no token covers them.
 */
export function withClosedSets(body: Record<string, unknown>, closedSets: readonly InstallClosedSetAdvisory[] | undefined): Record<string, unknown> {
    if (!closedSets || closedSets.length === 0) return body;
    const error = body.error as { message?: string; details?: Record<string, unknown> };
    // Nothing was installed: what would follow, not what did.
    const advisories = closedSets.map((a) => ({
        ...a, message: messageOf(a.permissionSet, a.holderCount, false), hint: a.hint.replace(/^To give it back,/, 'After the upgrade, to give it back,'),
    }));
    return {
        ...body,
        error: {
            ...error,
            message: `${error.message ?? ''} Beside that: ${advisories.map((a) => `${a.message} ${a.hint}`).join(' ')}`,
            details: { ...error.details, advisories },
        },
    };
}

/** Say each of them in the server log too, once the upgrade is installed. */
export function logClosedSets(ctx: PluginContext, manifestId: string, closedSets: readonly InstallClosedSetAdvisory[]): void {
    for (const advisory of closedSets) ctx.logger?.warn?.(`[MarketplaceInstallLocal] installed ${manifestId}: ${advisory.message}`);
}
