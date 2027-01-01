// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Declared renames, as the save door's `409 DESTRUCTIVE_CHANGE`
 * (`protocol-save.ts`, Phase 3a-destructive) reads them.
 *
 * A field that declares `renamedFrom: ['old_key']` takes the old column over,
 * values and all, when the object is published: the SQL driver renames the
 * column (`carryDeclaredRenames`, driver-sql `declared-rename.ts`).
 * `detectDestructiveObjectChanges` compares the two `fields` maps by key, so
 * it read every rename as a stored field removed, and the only way on was
 * `force`, which also lifts a real loss of the same save.
 *
 * ## The driver decides
 *
 * Whether a column is carried depends on the table (both columns may exist,
 * the type may not fit, a transport may rename nothing), so this module asks
 * the driver that would do it, with the object as the save leaves it. ⛔ It
 * never reads `renamedFrom` as a promise by itself:
 *
 * - a carry the driver plans: the previous object is read with that key
 *   already renamed, and the detector judges the rest. A removal is no
 *   finding then, and another type, or `required` with no default, still is;
 * - a declaration the driver refuses: the removal stays a finding, and says
 *   why the values would not move;
 * - no driver that renames, or one that cannot answer: the removal stays.
 *
 * A removal beside a new stored field that declares nothing says how to
 * declare a rename, where the driver carries one.
 *
 * It costs one plan (a read of the table's columns), and only for a save that
 * removes a stored field another one names as its earlier key.
 */

import { isVirtualSearchField, type SearchFieldMeta } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import type { DestructiveFinding } from './protocol-destructive-null-master.js';

type AnyRec = Record<string, unknown>;

/** The driver members this module asks. `SqlDriver` has them; another driver may have none. */
interface RenamingDriver {
    declaredRenameLimit(): string | null;
    planDeclaredRenames(
        table: string,
        object: { fields: AnyRec; indexes?: unknown[] },
    ): Promise<{
        carries: ReadonlyArray<{ from: string; to: string }>;
        refusals: ReadonlyArray<{ field: string; from: readonly string[]; message: string }>;
    }>;
}

/** The engine members this module reads; a partial test double may hold none. */
interface RenamingEngine {
    getDriverForObject?(object: string): unknown;
    registry?: { getObject?(name: string): unknown };
}

/** The previous object with its carried keys renamed, and the words a removal that stays takes on. */
export interface DeclaredRenameReading {
    readonly prev: unknown;
    explain(findings: DestructiveFinding[]): DestructiveFinding[];
}

const isRecord = (v: unknown): v is AnyRec => v !== null && typeof v === 'object' && !Array.isArray(v);
const fieldsOf = (body: unknown): AnyRec => (isRecord(body) && isRecord(body.fields) ? body.fields : {});
const isStored = (field: unknown): boolean => isRecord(field) && !isVirtualSearchField(field as SearchFieldMeta);
const quoted = (keys: readonly string[]): string => keys.map((key) => `'${key}'`).join(', ');
const renamedFromOf = (field: unknown): unknown[] => (isRecord(field) && Array.isArray(field.renamedFrom) ? field.renamedFrom : []);

/** A driver that renames columns, or `undefined`. A driver that throws here is one that cannot answer. */
function renamingDriver(engine: RenamingEngine | undefined, object: string): RenamingDriver | undefined {
    try {
        const driver = engine?.getDriverForObject?.(object) as Partial<RenamingDriver> | undefined;
        if (typeof driver?.planDeclaredRenames !== 'function' || typeof driver.declaredRenameLimit !== 'function') return undefined;
        return driver.declaredRenameLimit() === null ? driver as RenamingDriver : undefined;
    } catch {
        return undefined;
    }
}

/** A pointer to a sibling field (`code`, or `parent.code` through a reference), after the renames. */
const pointerAfter = (pointer: unknown, to: ReadonlyMap<string, string>): unknown => {
    if (typeof pointer !== 'string') return pointer;
    const [head, ...rest] = pointer.split('.');
    return [to.get(head as string) ?? head, ...rest].join('.');
};

/** A field definition whose currency or unit code pointer follows the renames: the row keeps the code it had. */
function fieldAfter(field: unknown, to: ReadonlyMap<string, string>): unknown {
    if (!isRecord(field)) return field;
    const { currencyConfig, unitConfig } = field;
    return {
        ...field,
        ...(isRecord(currencyConfig) ? { currencyConfig: { ...currencyConfig, currencyField: pointerAfter(currencyConfig.currencyField, to) } } : {}),
        ...(isRecord(unitConfig) ? { unitConfig: { ...unitConfig, unitField: pointerAfter(unitConfig.unitField, to) } } : {}),
    };
}

/** The declared indexes after the renames: each keyed on its columns' new names. */
const indexesAfter = (indexes: unknown, to: ReadonlyMap<string, string>): unknown => (Array.isArray(indexes)
    ? indexes.map((index) => (isRecord(index) && Array.isArray(index.fields)
        ? { ...index, fields: index.fields.map((column) => to.get(column) ?? column) } : index))
    : indexes);

/** Read the declared renames of a save of `object`: `prev` as it is served, `next` as this save leaves it. */
export async function declaredRenamesOf(
    engine: RenamingEngine | undefined,
    object: string,
    prev: unknown,
    next: unknown,
): Promise<DeclaredRenameReading> {
    const unread: DeclaredRenameReading = { prev, explain: (findings) => findings };
    const before = fieldsOf(prev);
    const after = fieldsOf(next);
    const removed = Object.keys(before).filter((key) => !(key in after) && isStored(before[key]));
    const added = Object.keys(after).filter((key) => !(key in before) && isStored(after[key]));
    const declared = Object.values(after).some((field) => renamedFromOf(field).some((old) => removed.includes(old as string)));
    if (removed.length === 0 || (added.length === 0 && !declared)) return unread;
    const driver = renamingDriver(engine, object);
    if (!driver) return unread;

    const carried = new Map<string, string>();
    const refused = new Map<string, string>();
    if (declared) {
        try {
            const table = StorageNameMapping.resolveTableName((engine?.registry?.getObject?.(object) ?? { name: object }) as { name: string });
            const indexes = isRecord(next) && Array.isArray(next.indexes) ? { indexes: next.indexes } : {};
            const plan = await driver.planDeclaredRenames(table, { fields: after, ...indexes });
            for (const { from, to } of plan.carries) if (removed.includes(from) && added.includes(to)) carried.set(from, to);
            for (const refusal of plan.refusals) for (const old of refusal.from) refused.set(old, refusal.message);
        } catch (error) {
            console.warn(
                `[Protocol] object '${object}': its declared renames could not be planned `
                + `(${(error as { message?: string } | null)?.message ?? String(error)}); each renamed field counts as removed.`,
            );
            return unread;
        }
    }

    const fields = Object.fromEntries(Object.entries(before).map(([key, field]) => [carried.get(key) ?? key, carried.size > 0 ? fieldAfter(field, carried) : field]));
    // A field that declares its own earlier key is not offered as the new name of another.
    const undeclared = added.filter((key) => renamedFromOf(after[key]).length === 0);
    const explain = (finding: DestructiveFinding): DestructiveFinding => {
        if (finding.code !== 'field_removed' || finding.field === undefined) return finding;
        const why = refused.get(finding.field);
        if (why !== undefined) return { ...finding, message: `${finding.message} Its declared rename cannot be carried out: ${why}` };
        if (undeclared.length === 0) return finding;
        const names = undeclared.length === 1 ? quoted(undeclared) : `one of ${quoted(undeclared.slice(0, 3))}${undeclared.length > 3 ? ', …' : ''}`;
        return { ...finding, message: `${finding.message} If ${names} is its new name, declare \`renamedFrom: ['${finding.field}']\` on that field, and the values move with it.` };
    };
    return {
        prev: carried.size > 0 ? { ...(prev as AnyRec), fields, indexes: indexesAfter((prev as AnyRec).indexes, carried) } : prev,
        explain: (findings) => findings.map(explain),
    };
}
