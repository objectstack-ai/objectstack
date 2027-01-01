// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether everybody who supplied values to a run may read the rows a step is
 * about to hand to a flow: asked by a `map` step of its items
 * (`map-item-records.ts`) and by the `subflow` and `map` steps of the inputs
 * they hand on (`handed-on-record-ids.ts`).
 *
 * Each supplier (`run-value-suppliers.ts`) is asked in their own scope, by the
 * grants they hold in this segment of the run. A supplier that is not known, an
 * account that is closed and grants that cannot be read deliver nothing.
 *
 * A row not delivered is a failed step that carries `RECORD_NOT_FOUND`. It
 * names the object, no id and no number of rows, and says the same for a row
 * that is hidden and one that is absent. A read that itself fails is a failed
 * step without that code.
 */

import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { type ValueSupplier } from '@objectstack/core';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowItemRecordReader, FlowUserGrants } from './engine-extension-contracts.js';
import { resolveRunDataContext, type RunDataContext, type SeededRunContext } from './runtime-identity.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The rows one read asks for at most. */
const READ_CHUNK = 500;

const NOT_KNOWN =
    'this run does not say who supplied its values, so no record they name can be read for them. '
    + 'Start the flow again.';
const NOT_READ =
    'the records its values name could not be read. Check that each id is one its object can hold, '
    + 'and run the step again once the data can be read.';

/** Why a step starts no flow. */
export interface HandedRecordRefusal { success: false; error: string; innerRefusal?: FlowInnerRefusal }

/** The members of the engine's collaborators this module reads. */
export type SupplierReadsHost = Pick<EngineCollaborators, 'userGrantsResolver' | 'itemRecordReader' | 'logger'>;

export type Rows = Map<string, Record<string, unknown>>;

/** The id of the row a value names, or `undefined` where it can name none: text, or a whole number read as its text. */
export function rowIdOf(id: unknown): string | undefined {
    if (typeof id === 'string') return id || undefined;
    return typeof id === 'bigint' || Number.isSafeInteger(id) ? String(id) : undefined;
}

/** A failed step that carries `RECORD_NOT_FOUND`. */
export function recordNotFound(label: string, message: string): { refused: HandedRecordRefusal } {
    return { refused: { success: false, error: `${label}: ${message}`, innerRefusal: { code: 'RECORD_NOT_FOUND', message } } };
}

/** What is read for one step. */
export interface SupplierReadsAsk {
    /** The step's name in an error. */
    label: string;
    /** The object of the rows. */
    object: string;
    ids: readonly string[];
    suppliers: readonly ValueSupplier[];
    /** A last read, in this scope, whose rows are the ones answered. */
    last?: RunDataContext;
    /** The words for a row that is not delivered. */
    notReadable: string;
}

/**
 * The rows of `ids`, delivered to every supplier, or why the step starts no
 * flow. The rows are the ones of the last scope, else of the first supplier.
 */
export async function readForSuppliers(
    host: SupplierReadsHost,
    context: AutomationContext | undefined,
    ask: SupplierReadsAsk,
): Promise<{ rows: Rows } | { refused: HandedRecordRefusal }> {
    const { label, object, ids, suppliers, last } = ask;
    let rows: Rows = new Map();
    if (ids.length === 0) return { rows };
    if (suppliers.some((supplier) => supplier.kind === 'unknown')) return recordNotFound(label, NOT_KNOWN);
    const reader = host.itemRecordReader;
    try {
        if (!reader) throw new Error('no reader of the records is wired');
        const scopes = await Promise.all(suppliers.map((supplier) => scopeIn(host, context, supplier)));
        if (last) scopes.push(last);
        for (const [index, scope] of scopes.entries()) {
            const delivered: Rows = scope === null ? new Map() : await readRows(reader, object, ids, scope);
            if (ids.some((id) => !delivered.has(id))) return recordNotFound(label, ask.notReadable);
            if (index === 0 || last) rows = delivered;
        }
        return { rows };
    } catch (err) {
        host.logger.warn(
            `[automation] ${label}: the records its values name could not be read, so no flow was started. `
                + `The failure is in this record's meta.`,
            describeThrownForLog(err),
        );
        return { refused: { success: false, error: `${label}: ${NOT_READ}` } };
    }
}

/** The scopes resolved in one segment of a run, by the context the segment runs on. */
const scopesOfSegment = new WeakMap<object, Map<string, Promise<RunDataContext | null>>>();

/** {@link scopeOf}, resolved once for a segment. A failure is not kept. */
function scopeIn(host: SupplierReadsHost, context: AutomationContext | undefined, supplier: ValueSupplier): Promise<RunDataContext | null> {
    if (!context) return scopeOf(host, supplier);
    const known: Map<string, Promise<RunDataContext | null>> = scopesOfSegment.get(context) ?? new Map();
    scopesOfSegment.set(context, known);
    const key = JSON.stringify(supplier);
    const held = known.get(key);
    if (held) return held;
    const scope = scopeOf(host, supplier);
    known.set(key, scope);
    scope.catch(() => known.delete(key));
    return scope;
}

/** The rows of `ids` that `scope` is delivered. An object it may not read at all delivers none. */
async function readRows(
    reader: FlowItemRecordReader,
    object: string,
    ids: readonly string[],
    scope: RunDataContext,
): Promise<Rows> {
    const delivered: Rows = new Map();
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
async function scopeOf(host: SupplierReadsHost, supplier: ValueSupplier): Promise<RunDataContext | null> {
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
