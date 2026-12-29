// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record a `map` step gives an item's flow: loaded from the store, never
 * taken from the item.
 *
 * ## The rule
 *
 * A flow works on a row a person sent only if that person may read it. An item
 * with a record id becomes its flow's record, so before the item starts the
 * row is read once for each supplier of the run's values
 * (`run-value-suppliers.ts`), in that supplier's own scope and by the grants
 * they hold at that moment, whatever the flow's `runAs`. Every one of them must
 * be delivered every row; the item's flow then gets the row as the first of
 * them reads it.
 *
 *  - The object is the one the step names (`itemObject`), else the object of
 *    the action or trigger that started the run. A name a request sent for it
 *    does not count, nor does one an item carries. Where neither names one,
 *    the item is data and no record.
 *  - A run whose every supplier is nobody, on a positive mark, takes its items
 *    as they are.
 *  - A supplier that is not known, an account that is closed and grants that
 *    cannot be read deliver nothing.
 *
 * ## What the step answers
 *
 * A failed step that carries `RECORD_NOT_FOUND`. It names no id and no number
 * of rows, and says the same for a row that is hidden and one that is absent.
 * A read that itself fails is a failed step without that code.
 */

import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { OBJECT_NAMED_BY_REQUEST_KEY, type ValueSupplier } from '@objectstack/core';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowUserGrants } from './engine-extension-contracts.js';
import { resolveRunDataContext, type RunDataContext, type SeededRunContext } from './runtime-identity.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The rows one read asks for at most. */
const READ_CHUNK = 500;

const NOT_READABLE = 'an item names a record that a person who supplied values to this run cannot read, or that does not exist.';
const NOT_KNOWN =
    'this run does not say who supplied its values, so no record its items name can be read for them. '
    + 'Start the flow again.';
const NOT_READ = 'the records its items name could not be read. Run the step again once the data can be read.';

/** Why a step's items start no flow. */
export interface MapItemRefusal { success: false; error: string; innerRefusal?: FlowInnerRefusal }

/** The rows of a step's items, for one entry of the step. */
export interface MapItemRecords {
    /** Load the rows of `ids`: every supplier of the run's values is delivered each of them, or the step is refused. */
    load(ids: readonly string[]): Promise<{ rows: ReadonlyMap<string, Record<string, unknown>> } | { refused: MapItemRefusal }>;
}

/** The members of the engine's collaborators this module reads. */
export type MapItemRecordsHost = Pick<EngineCollaborators, 'userGrantsResolver' | 'itemRecordReader' | 'logger'>;

/** The object of the items that are records: what the step names, else the run's own; never a request's word for it. */
export function mapItemObject(itemObject: string | undefined, context: AutomationContext | undefined): string | undefined {
    if (itemObject) return itemObject;
    return (context as Record<string, unknown> | undefined)?.[OBJECT_NAMED_BY_REQUEST_KEY] === true ? undefined : context?.object;
}

/** Whether nobody supplied the run's values, on a positive mark: its items are what the flow says they are. */
export function runTakesItemsAsTheyAre(context: AutomationContext | undefined): boolean {
    return runValueSuppliers(context).every((supplier) => supplier.kind === 'system');
}

/**
 * The reader of the rows of `step`'s items, or `undefined` for a run whose
 * values nobody supplied ({@link runTakesItemsAsTheyAre}).
 */
export function mapItemRecords(
    host: MapItemRecordsHost,
    step: string,
    object: string,
    context: AutomationContext | undefined,
): MapItemRecords | undefined {
    if (runTakesItemsAsTheyAre(context)) return undefined;
    const suppliers = runValueSuppliers(context).filter((supplier) => supplier.kind !== 'system');
    const refuse = (message: string) => ({
        refused: { success: false as const, error: `${step}: ${message}`, innerRefusal: { code: 'RECORD_NOT_FOUND' as const, message } },
    });
    const notRead = { refused: { success: false as const, error: `${step}: ${NOT_READ}` } };
    /** Whom the rows are read for, resolved once for the entry: `null` for a supplier who reads nothing. */
    let readers: Promise<Array<RunDataContext | null>> | undefined;

    return {
        async load(ids) {
            const wanted = [...new Set(ids)];
            const rows = new Map<string, Record<string, unknown>>();
            if (wanted.length === 0) return { rows };
            if (suppliers.some((supplier) => supplier.kind === 'unknown')) return refuse(NOT_KNOWN);
            const reader = host.itemRecordReader;
            if (!reader) return notRead;
            try {
                readers ??= Promise.all(suppliers.map((supplier) => scopeOf(host, supplier)));
                const scopes = await readers;
                for (const [index, scope] of scopes.entries()) {
                    if (scope === null) return refuse(NOT_READABLE);
                    const delivered = new Map<string, Record<string, unknown>>();
                    for (let at = 0; at < wanted.length; at += READ_CHUNK) {
                        for (const row of await reader.read(object, wanted.slice(at, at + READ_CHUNK), scope)) {
                            delivered.set(String(row.id), row);
                        }
                    }
                    if (wanted.some((id) => !delivered.has(id))) return refuse(NOT_READABLE);
                    if (index === 0) for (const id of wanted) rows.set(id, delivered.get(id)!);
                }
                return { rows };
            } catch (err) {
                // An object the supplier may not read at all delivers no row.
                if (isPermissionRefusal(err)) return refuse(NOT_READABLE);
                host.logger.warn(
                    `[automation] ${step}: the records its items name could not be read, so no item was started. `
                        + `The failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
                return notRead;
            }
        },
    };
}

function isPermissionRefusal(err: unknown): boolean {
    const thrown = err as { code?: unknown; status?: unknown; statusCode?: unknown } | null | undefined;
    return thrown?.code === 'PERMISSION_DENIED' || thrown?.status === 403 || thrown?.statusCode === 403;
}

/**
 * The data context `supplier` reads in now, or `null` for one who reads
 * nothing: an account that is closed, or grants nobody could answer.
 */
async function scopeOf(host: MapItemRecordsHost, supplier: ValueSupplier): Promise<RunDataContext | null> {
    if (supplier.kind === 'guest') {
        return {
            isSystem: false,
            principalKind: 'guest',
            positions: ['guest'],
            permissions: [],
            ...(supplier.tenantId ? { tenantId: supplier.tenantId } : {}),
            ...(supplier.accessible_org_ids ? { accessible_org_ids: [...supplier.accessible_org_ids] } : {}),
        } as unknown as RunDataContext;
    }
    if (supplier.kind !== 'person' && supplier.kind !== 'agent') return null;
    if (!(await host.itemRecordReader!.accountIsOpen(supplier.userId))) return null;
    const grants = await host.userGrantsResolver?.(supplier.userId, supplier.tenantId);
    if (!grants) return null;
    return resolveRunDataContext(supplier.kind === 'person' ? asPerson(supplier, grants) : asAgent(supplier, grants)) ?? null;
}

/** What a person's own request carries beside their positions and sets. */
function personFacts(userId: string, tenantId: string | undefined, grants: FlowUserGrants): SeededRunContext {
    const tenant = tenantId ?? grants.tenantId;
    return {
        runAs: 'user',
        userId,
        ...(tenant ? { tenantId: tenant } : {}),
        ...(grants.org_user_ids ? { org_user_ids: grants.org_user_ids } : {}),
        // A membership the resolver does not answer is none.
        accessible_org_ids: grants.accessible_org_ids ?? [],
        ...(grants.email ? { email: grants.email } : {}),
    } as SeededRunContext;
}

function asPerson(supplier: Extract<ValueSupplier, { kind: 'person' }>, grants: FlowUserGrants): SeededRunContext {
    return {
        ...personFacts(supplier.userId, supplier.tenantId, grants),
        positions: grants.positions,
        permissions: grants.permissions,
        ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
        ...(grants.posture ? { posture: grants.posture } : {}),
        ...(grants.principalKind ? { principalKind: grants.principalKind } : {}),
    } as SeededRunContext;
}

/** The agent on its own ceiling; the security plugin intersects it with the delegator's grants. */
function asAgent(supplier: Extract<ValueSupplier, { kind: 'agent' }>, grants: FlowUserGrants): SeededRunContext {
    return {
        ...personFacts(supplier.userId, supplier.tenantId, grants),
        positions: [],
        permissions: [...supplier.permissions],
        principalKind: 'agent',
        onBehalfOf: { userId: supplier.userId, principalKind: 'human' },
        ...(supplier.clientId ? { performedBy: { clientId: supplier.clientId } } : {}),
    } as SeededRunContext;
}
