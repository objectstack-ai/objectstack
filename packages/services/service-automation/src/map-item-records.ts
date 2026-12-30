// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record a `map` step gives an item's flow: loaded from the store, never
 * taken from the item.
 *
 * ## The rule
 *
 * A flow works on a row a person sent only if that person may read it. An item
 * is a record where the step names the object of its items (`itemObject`) and
 * the item carries an `id`; every other item is data, and its flow starts with no
 * record and no object, its caller's included. An `id` is text or a number, read
 * as its text; any other value under that key fails the step. Two questions
 * about a record, kept apart:
 *
 *  - WHO MAY: before the item starts the row is read once for each supplier of
 *    the run's values (`run-value-suppliers.ts`), in that supplier's own scope
 *    and by the grants they hold at that moment, whatever the flow's `runAs`.
 *    Every one of them must be delivered it. A supplier that is not known, an
 *    account that is closed and grants that cannot be read deliver nothing. A
 *    run whose every supplier is nobody, on a positive mark, asks nobody.
 *  - WHAT THE RECORD IS: the stored row, in the scope the item's flow runs in.
 *    A `runAs: 'system'` flow gets it as its own `get_record` would; so does
 *    the item of a run nobody supplied values to. Any other flow gets it as
 *    the first supplier reads it. Either way it is served as that step serves
 *    a row: one function reads for both (`serveFamilyRead`).
 *
 * ## What the step answers
 *
 * One row not delivered is a failed step that carries `RECORD_NOT_FOUND`. It
 * names the object, no id and no number of rows, and says the same for a row
 * that is hidden and one that is absent. A read that itself fails is a failed
 * step without that code.
 */

import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { type ValueSupplier } from '@objectstack/core';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowItemRecordReader, FlowUserGrants } from './engine-extension-contracts.js';
import { resolveRunDataContext, type RunDataContext, type SeededRunContext } from './runtime-identity.js';
import { runValueSuppliers } from './run-value-suppliers.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The rows one read asks for at most. */
const READ_CHUNK = 500;

const notReadable = (object: string, who: string) =>
    `an item names a record of '${object}' that ${who} cannot read, or that does not exist.`;
const notAnId = (object: string) =>
    `an item carries an \`id\` that is neither text nor a number, so it names no record of '${object}'. `
    + 'Give the item the id of its row. An item that names no stored row carries no `id`.';
const NOT_KNOWN =
    'this run does not say who supplied its values, so no record its items name can be read for them. '
    + 'Start the flow again.';
const NOT_READ = 'the records its items name could not be read. Run the step again once the data can be read.';

/** Why a step's items start no flow. */
export interface MapItemRefusal { success: false; error: string; innerRefusal?: FlowInnerRefusal }

/** What the read asks of the step. */
export interface MapItemRecordsStep {
    /** The step's name in an error. */
    label: string;
    /** The object the step names for its items (`itemObject`); without one they are data (`map-data-items.ts`). */
    object: string | undefined;
    /** The flow each item starts. */
    flowName: string;
}

/** The id of the row an item's `id` names, or `undefined` where it can name none. */
export function rowIdOf(id: unknown): string | undefined {
    if (typeof id === 'string') return id || undefined;
    return typeof id === 'bigint' || (typeof id === 'number' && Number.isFinite(id)) ? String(id) : undefined;
}

/** The rows of a step's items, for one entry of the step. */
export interface MapItemRecords {
    /**
     * Load the rows of `ids`, the value under `id` of every item that has the
     * key: every supplier of the run's values is delivered each of them, or the
     * step is refused. The rows come by {@link rowIdOf}.
     */
    load(ids: readonly unknown[]): Promise<{ rows: ReadonlyMap<string, Record<string, unknown>> } | { refused: MapItemRefusal }>;
}

/** The members of the engine's collaborators this module reads. */
export type MapItemRecordsHost = Pick<EngineCollaborators, 'userGrantsResolver' | 'itemRecordReader' | 'logger'>;

/** The reader of the rows of `step`'s items; `itemRunAs` is whom the item's flow runs as. */
export function mapItemRecords(
    host: MapItemRecordsHost,
    step: MapItemRecordsStep & { object: string },
    itemRunAs: FlowParsed['runAs'] | undefined,
    context: AutomationContext | undefined,
): MapItemRecords {
    const { label, object } = step;
    const suppliers = runValueSuppliers(context).filter((supplier) => supplier.kind !== 'system');
    const asSystem = itemRunAs === 'system' || suppliers.length === 0;
    const refuse = (message: string) => ({
        refused: { success: false as const, error: `${label}: ${message}`, innerRefusal: { code: 'RECORD_NOT_FOUND' as const, message } },
    });
    /** Whom the rows are read for, resolved once for the entry: `null` for a supplier who reads nothing. */
    let readers: Promise<Array<RunDataContext | null>> | undefined;

    return {
        async load(ids) {
            const named = ids.map(rowIdOf);
            const wanted = [...new Set(named.filter((id) => id !== undefined))];
            if (named.includes(undefined)) return { refused: { success: false as const, error: `${label}: ${notAnId(object)}` } };
            let rows = new Map<string, Record<string, unknown>>();
            if (wanted.length === 0) return { rows };
            if (suppliers.some((supplier) => supplier.kind === 'unknown')) return refuse(NOT_KNOWN);
            const reader = host.itemRecordReader;
            try {
                if (!reader) throw new Error('no reader of the records is wired');
                readers ??= Promise.all(suppliers.map((supplier) => scopeOf(host, supplier)));
                const scopes = [...await readers];
                // Last, so that its rows are the ones handed on.
                if (asSystem) scopes.push(resolveRunDataContext({ ...context, runAs: 'system' } as SeededRunContext)!);
                for (const [index, scope] of scopes.entries()) {
                    const delivered = scope === null ? new Map() : await readRows(reader, object, wanted, scope);
                    if (wanted.some((id) => !delivered.has(id))) return refuse(notReadable(object, suppliers.length > 0 ? 'a person who supplied values to this run' : 'this run'));
                    if (index === 0 || asSystem) rows = delivered;
                }
                return { rows };
            } catch (err) {
                host.logger.warn(
                    `[automation] ${label}: the records its items name could not be read, so no item was started. `
                        + `The failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
                return { refused: { success: false as const, error: `${label}: ${NOT_READ}` } };
            }
        },
    };
}

/** The rows of `ids` that `scope` is delivered. An object it may not read at all delivers none. */
async function readRows(
    reader: FlowItemRecordReader,
    object: string,
    ids: readonly string[],
    scope: RunDataContext,
): Promise<Map<string, Record<string, unknown>>> {
    const delivered = new Map<string, Record<string, unknown>>();
    try {
        for (let at = 0; at < ids.length; at += READ_CHUNK) {
            for (const row of await reader.read(object, ids.slice(at, at + READ_CHUNK), scope)) delivered.set(String(row.id), row);
        }
    } catch (err) {
        if (isPermissionRefusal(err)) return new Map();
        throw err;
    }
    return delivered;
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
