// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 23] The read-side conversion of a stored metadata item by
 * `ObjectStackProtocolImplementation`, moved out of `protocol.ts` whole: the
 * ADR-0087 conversion chain over a stored body with its notices and TODOs
 * handed back (`convertStoredItemDetailed`, #4327/#17321/#25279), and the
 * read every stored row goes through, which warns once per conversion, row
 * and process and fills a page's declared `type` default
 * (`convertStoredItem`, #20101).
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same `flow` exemption,
 * the same chain call, the same warn-once key and text, and the same page
 * default. Since the move, the notice names the item by its list-slot
 * identity (`listSlotNameOf`), so a stored `object_extension` is named by its
 * target (#29596).
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps both methods — the published `dist/*.d.ts` lists their
 * names, docblocks and declared signatures. `convertStoredItemDetailed`
 * reads no member, so its stub calls the plain function directly.
 * `convertStoredItem`'s stub is one literal of exactly the
 * {@link StoredItemConversionHost} members it reads, plus a `.call`: the
 * `convertStoredItemDetailed` method as a closure, and the
 * `storedConversionWarned` field as a getter, so the warn-once set the body
 * reads and adds to is the protocol's own. Every other reader of either
 * method keeps calling the class method.
 *
 * What the bodies read of `protocol.ts`'s own module-level declarations they
 * import from it; what they import from elsewhere, they import from where
 * `protocol.ts` imported it. Nothing re-exports this module, so the published
 * surface does not move.
 */

import { applyConversionsToStoredItem, storedBatchConversionIds, type ConversionNotice, type ConversionTodoNotice } from '@objectstack/spec';
import { pluralToSingular } from '@objectstack/spec/shared';
import type { ObjectStackProtocolImplementation } from './protocol.js';
import { withDeclaredPageTypeDefault } from './protocol.js';
import { listSlotNameOf } from './protocol-object-extension-item.js';
import { batchPassKeyOfNotice } from './stored-object-rows-batch.js';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; a function's `this` is the `Pick` of the
 * members it reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface StoredItemConversionHost {
    readonly convertStoredItemDetailed: ObjectStackProtocolImplementation['convertStoredItemDetailed'];
    readonly storedConversionWarned: ObjectStackProtocolImplementation['storedConversionWarned'];
}

/**
 * [#42392] The remedy a one-row read's conversion notice names. `awaiting`
 * is the row's keys the save door's own filter keeps
 * ({@link batchPassKeyOfNotice}), so the warning claims a refusal exactly
 * where the door makes one:
 *
 *  - an object row carrying such keys: run the whole pass first; the door
 *    refuses an object save over the row until then, so every notice of the
 *    row names that remedy, never a re-save;
 *  - a translation row's string a batch entry deletes here: where it goes is
 *    read off the object rows, so a save of the row alone drops it even where
 *    the pass would move it; the door refuses nothing, so none is claimed;
 *  - any other notice (a batch entry's on a non-relationship field, on a
 *    self-relationship, on an `object_extension` or a page row, and every
 *    other entry's): a re-save persists what the pass would.
 */
function oneRowRemedy(singular: string, n: ConversionNotice, awaiting: readonly string[]): string {
    if (awaiting.length > 0) {
        return `The row itself is unchanged, and it carries ${awaiting.join(', ')}, which only the stored pass ` +
            `can place: the value belongs on another row, which this read does not hold. Run ` +
            `"os migrate meta --stored --apply" over every type (no --type) before any edit of this row: the ` +
            `pass reads the rows together and places it. A save of this row alone would drop it, so the save ` +
            `door refuses an object save over this row until the pass has run.`;
    }
    if (singular === 'translation' && storedBatchConversionIds().includes(n.conversionId)) {
        return `The row itself is unchanged, and where the string moves is read off the stored object rows, ` +
            `which this read does not hold. Run "os migrate meta --stored --apply" over every type (no --type) ` +
            `before any edit of this row: the pass reads it beside them. A save of this row alone drops the ` +
            `string even where the pass would move it.`;
    }
    return `The row itself is unchanged — re-save it (Studio edit → save, or run ` +
        `"os migrate meta --stored --apply") to persist the canonical shape.`;
}

/** The body of `ObjectStackProtocolImplementation#convertStoredItem`; the method's docblock there is its contract. */
export function convertStoredItem(
    this: Pick<StoredItemConversionHost, 'convertStoredItemDetailed' | 'storedConversionWarned'>,
    type: string,
    data: unknown,
): unknown {
    const singular = pluralToSingular(type);
    const { item: converted, notices } = this.convertStoredItemDetailed(type, data);
    // [#42392] Judged over the whole row before any line prints: the first
    // notice of an entry is the one warned, and it may not be the key the
    // door refuses over.
    const awaiting: string[] = [];
    if (singular === 'object') {
        for (const n of notices) {
            const path = batchPassKeyOfNotice(data, n);
            if (path !== undefined && !awaiting.includes(path)) awaiting.push(path);
        }
    }
    for (const n of notices) {
        // [#29596] The item's identity, not its `name` key: an `object_extension`
        // body carries `extend` and no `name`, so reading `name` warned every
        // stored extension as `<unnamed>` and keyed them all to one notice.
        const name = listSlotNameOf(singular, data);
        const key = `${n.conversionId}|${singular}|${String(name ?? '')}`;
        if (this.storedConversionWarned.has(key)) continue;
        this.storedConversionWarned.add(key);
        console.warn(
            `[Protocol] stored ${singular}/${String(name ?? '<unnamed>')} carries a pre-protocol shape; ` +
            `${n.message} ` + oneRowRemedy(singular, n, awaiting),
        );
    }
    return withDeclaredPageTypeDefault(singular, converted);
}

/** The body of `ObjectStackProtocolImplementation#convertStoredItemDetailed`; the method's docblock there is its contract. */
export function convertStoredItemDetailed(
    type: string,
    data: unknown,
    onNotice?: (notice: ConversionNotice) => void,
    knownDatasources?: ReadonlyMap<string, { readonly schemaMode?: unknown }>,
): { item: unknown; notices: ConversionNotice[]; todos: ConversionTodoNotice[] } {
    const singular = pluralToSingular(type);
    if (singular === 'flow') return { item: data, notices: [], todos: [] };
    const notices: ConversionNotice[] = [];
    const todos: ConversionTodoNotice[] = [];
    const item = applyConversionsToStoredItem(singular, data, {
        onNotice: (n) => {
            notices.push(n);
            onNotice?.(n);
        },
        onTodo: (t) => {
            todos.push(t);
        },
        ...(knownDatasources ? { knownDatasources } : {}),
    });
    return { item, notices, todos };
}
