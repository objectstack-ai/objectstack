// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notify node's `dedupKey` (`NotifyConfigSchema`): this step sends one
 * notification per key.
 *
 * `MessagingService.emit` takes a key and skips the fan-out when an event with
 * it exists; the UNIQUE index on `sys_notification.dedup_key` decides when two
 * runs overlap. That index is installation-wide, over every producer, so the
 * author's text is never handed on as it is: one organization's
 * `low-stock-A1` would silence every other's, two flows keyed
 * `{{ record.id }}` would silence each other, and a key could be written to
 * match one the platform's own notices use. {@link scopedDedupKey} is what the
 * node hands on instead.
 */

import { createHash } from 'node:crypto';
import type { AutomationContext, IDataEngine } from '@objectstack/spec/contracts';
import type { SystemWriteOrganizationDecision } from '@objectstack/core';
import type { AutomationEngine } from '../engine.js';
import type { NodeExecutionResult } from '../engine-node-contract.js';
import { qualifiedFlowKey } from '../flow-slots.js';

/** What every key a notify node hands on starts with: no platform producer's key does. */
const KEY_PREFIX = 'flow-notify';

/** `sys_notification.dedup_key`'s `maxLength`. */
const KEY_MAX_LENGTH = 255;

/** The event object the messaging service writes one row of per notification. */
const NOTIFICATION_OBJECT = 'sys_notification';

/** Where a rendered key counts. */
export interface DedupKeyScope {
    /** The organization that owns the notification; absent where the stack has none. */
    readonly organizationId: string | undefined;
    /** WHICH flow the run executes ({@link flowIdentityOfRun}). */
    readonly flow: string | undefined;
    readonly nodeId: string;
}

/** What {@link flowIdentityOfRun} asks of the engine. */
type FlowIdentityReader = Pick<AutomationEngine, 'flowKeyOfRun' | 'flowDispatchHolder' | 'getFlowSlots' | 'flowSlotKey'>;

/**
 * The flow the run `context` executes, spelled so that it stays the same while
 * other packages come and go: `PACKAGE/NAME`, or the bare name for a flow no
 * package holds.
 *
 * The key the engine files the flow under is NOT that: it is the bare name
 * while one package holds the name and gains the package once a second does
 * (./flow-slots.ts), so installing an unrelated package would send every
 * notification once more, and removing one would hand its keys to the other
 * package's flow. The package is the slot's own; a package's flow made in
 * Studio sits in a package-less slot while it is alone, and there the
 * registry's holder answers, as it does for a schedule's dispatch key.
 */
export function flowIdentityOfRun(engine: FlowIdentityReader, context: AutomationContext | undefined): string | undefined {
    const key = engine.flowKeyOfRun(context);
    if (key === undefined) return undefined;
    const holder = engine.flowDispatchHolder(key);
    const name = holder.name ?? key;
    const slot = engine.getFlowSlots(name).find((held) => engine.flowSlotKey(held.packageId, name) === key);
    const packageId = slot?.packageId ?? holder.packageId;
    return packageId === null ? name : qualifiedFlowKey(packageId, name);
}

/**
 * The key handed to `emit()` for the author's rendered `key`. Each scope part
 * is percent-encoded, so no part can spell a separator and two scopes never
 * meet; the author's text goes last, as rendered, so an administrator reads it
 * on the `sys_notification` row. A key the column cannot hold is replaced by
 * its digest, whole: a cut one would merge keys that differ in their tail.
 */
export function scopedDedupKey(scope: DedupKeyScope, key: string): string {
    const parts = [scope.organizationId ?? '', scope.flow ?? '', scope.nodeId].map(encodeURIComponent);
    const full = [KEY_PREFIX, ...parts, key].join(':');
    return full.length <= KEY_MAX_LENGTH
        ? full
        : `${KEY_PREFIX}:sha256:${createHash('sha256').update(full).digest('hex')}`;
}

/**
 * The organization a key counts in: the notification's own, or, when the node
 * hands `emit()` none, the one the engine will stamp on the event row
 * (`ObjectQL#systemWriteOrganization`, ADR-0131 D9). Without the second half,
 * one flow started by a person (who carries an organization) and by a schedule
 * (which carries none) would send the same key twice on a `single` install.
 *
 * Read for the key only; the emit still carries no organization, and a
 * decision that derives none leaves the refusal to the write. An engine that
 * does not answer the question has no such rule.
 */
export async function organizationOfKey(
    data: IDataEngine | undefined,
    own: string | undefined,
): Promise<string | undefined> {
    if (own !== undefined) return own;
    const source = data as { systemWriteOrganization?: () => Promise<SystemWriteOrganizationDecision> } | undefined;
    if (typeof source?.systemWriteOrganization !== 'function') return undefined;
    const decision = await source.systemWriteOrganization();
    return decision.kind === 'derived' ? decision.organizationId : undefined;
}

/**
 * The id of the notification already sent under `dedupKey`, if there is one.
 * `emit()` asks the same and stays the one that decides; the node asks first
 * only where it would otherwise spend something on a repeat (the per-address
 * limit of an email-field recipient).
 */
export async function notificationSentUnder(data: IDataEngine | undefined, dedupKey: string): Promise<string | undefined> {
    const row = await data?.findOne(
        NOTIFICATION_OBJECT,
        { where: { dedup_key: dedupKey }, fields: ['id'] },
        { context: { isSystem: true } },
    );
    return row?.id == null ? undefined : String(row.id);
}

/**
 * The step warning of a send that `dedupKey` skipped. A skip is what the
 * author asked for, so the step succeeds, but the run must not read as one
 * that notified somebody. The text names no key: it is one text per cause, so
 * the run summary folds a loop's skips into one line.
 */
export const DUPLICATE_SKIP_WARNING =
    'notify skipped: duplicate key. This step already sent a notification with the same `dedupKey`, so nothing was sent.';

/**
 * The step result of a send that `dedupKey` skipped whole. `selected` and
 * `acted` read as on every notify that reached nobody: the recipients the node
 * addressed, and a measured zero.
 */
export function duplicateSkipped(notificationId: string | undefined, recipients: number): NodeExecutionResult {
    return {
        success: true,
        warnings: [DUPLICATE_SKIP_WARNING],
        output: { notificationId, delivered: 0, enqueued: 0, failed: 0, skipped: true },
        metrics: { selected: recipients, acted: 0 },
    };
}
