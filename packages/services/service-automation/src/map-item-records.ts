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
 * record and no object, its caller's included. An `id` is text or a whole number, read
 * as its text; any other value under that key fails the step. Two questions
 * about a record, kept apart:
 *
 *  - WHO MAY: before the item starts the row is read once for each supplier of
 *    the run's values (`run-value-suppliers.ts`), in that supplier's own scope
 *    and by the grants they hold at that moment, whatever the flow's `runAs`.
 *    One who came after the run's start, and none of whose values can be in the
 *    step's list, names no item of it and is not asked (`value-reach.ts`).
 *    Every one of them must be delivered it. A supplier that is not known, an
 *    account that is closed and grants that cannot be read deliver nothing. A
 *    run whose every such supplier is nobody, on a positive mark, asks nobody.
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

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { resolveRunDataContext, type SeededRunContext } from './runtime-identity.js';
import { suppliersWhoCanReach } from './run-value-suppliers.js';
import { readForSuppliers, rowIdOf, type HandedRecordRefusal, type SupplierReadsHost } from './supplier-record-reads.js';
import { listReads } from './value-reach.js';

const notReadable = (object: string, who: string) =>
    `an item names a record of '${object}' that ${who} cannot read, or that does not exist.`;
const notAnId = (object: string) =>
    `an item carries an \`id\` that is neither text nor a whole number, so it names no record of '${object}'. `
    + 'Give the item the id of its row. An item that names no stored row carries no `id`.';

/** What the read asks of the step. */
export interface MapItemRecordsStep {
    /** The step's name in an error. */
    label: string;
    /** The object the step names for its items (`itemObject`). */
    object: string;
    /** The step's config, whose `collection` is the list. */
    config: Readonly<Record<string, unknown>>;
}

/** The rows of a step's items, for one entry of the step. */
export interface MapItemRecords {
    /**
     * Load the rows of `ids`, the value under `id` of every item that has the
     * key: everybody whose values can be in the list is delivered each of them, or the
     * step is refused. The rows come by {@link rowIdOf}.
     */
    load(ids: readonly unknown[]): Promise<{ rows: ReadonlyMap<string, Record<string, unknown>> } | { refused: HandedRecordRefusal }>;
}

/** The reader of the rows of `step`'s items; `itemRunAs` is whom the item's flow runs as. */
export function mapItemRecords(
    host: SupplierReadsHost,
    step: MapItemRecordsStep,
    itemRunAs: FlowParsed['runAs'] | undefined,
    context: AutomationContext | undefined,
): MapItemRecords {
    const { label, object } = step;
    const suppliers = suppliersWhoCanReach(context, listReads(step.config)).filter((supplier) => supplier.kind !== 'system');
    const asSystem = itemRunAs === 'system' || suppliers.length === 0;
    return {
        async load(ids) {
            const named = ids.map(rowIdOf);
            const wanted = [...new Set(named.filter((id) => id !== undefined))];
            if (named.includes(undefined)) return { refused: { success: false, error: `${label}: ${notAnId(object)}` } };
            return readForSuppliers(host, context, {
                label,
                object,
                ids: wanted,
                suppliers,
                // Last, so that its rows are the ones handed on.
                ...(asSystem && wanted.length > 0 ? { last: resolveRunDataContext({ ...context, runAs: 'system' } as SeededRunContext)! } : {}),
                notReadable: notReadable(object, suppliers.length > 0 ? 'a person who supplied values to this run' : 'this run'),
            });
        },
    };
}
