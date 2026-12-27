// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an `object_extension` save would lose: the live fields of the
 * extension it overwrites that it removes or retypes, for the save door's
 * `409 DESTRUCTIVE_CHANGE` (`protocol-save.ts`, Phase 3a-destructive).
 *
 * A field a builder adds to an installed app's object is stored in the
 * extension of the app's paired package, never in the object. Removing it
 * there takes it off every record as removing it from an own object does, so
 * the save asks the same question, answers the same envelope and `issues`,
 * and is lifted by the same `force`.
 *
 * ## What is compared
 *
 * The live extension at the save's own address (the row this package holds
 * for this object) with the body being saved, never the body with the merged
 * object: the owner's fields and another package's are not this save's to
 * lose. A package's first extension of an object has no live one, and loses
 * nothing. Read through `readMetaItem`, as the object limb reads, so the
 * extension of a disabled package is judged too.
 *
 * ## What is a finding
 *
 * `field_removed` and `field_type_change`, as `detectDestructiveObjectChanges`
 * judges them. The detector's other findings (a field made required, a
 * currency or unit mode switched) remove no field and no value, and an
 * extension save that raises one alone is stored without a question.
 *
 * A removed field another layer still declares with the same type is no loss:
 * the column stays served from there. An extension may redeclare a field with
 * display changes only (ADR-0146 D10), so taking such an entry out gives the
 * other layer's own definition back.
 */

import type { ProtocolHost } from './protocol-host.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';
import type { DestructiveFinding } from './protocol-destructive-null-master.js';
import { detectDestructiveObjectChanges } from './protocol-write-face.js';

type AnyRec = Record<string, unknown>;

const isRecord = (v: unknown): v is AnyRec => v !== null && typeof v === 'object' && !Array.isArray(v);
const fieldsOf = (body: unknown): AnyRec => (isRecord(body) && isRecord(body.fields) ? body.fields : {});

/** The findings that take a field, or the values in it, off the records. */
const FIELD_LOSSES: ReadonlySet<string> = new Set(['field_removed', 'field_type_change']); // adr0112-ok: D6 field-addressed finding codes of the refusal's issues[], not error.codes

/** The registry members the comparison reads; a partial test double may hold none. */
interface ExtendedObjectRegistry {
    getObject?(name: string): unknown;
    getObjectContributors?(name: string): readonly unknown[];
    isPackageDisabled?(packageId?: string): boolean;
}

/** An extension save, as the destructive-change refusal reads it: the served object before and after it, and what it loses. */
export interface ObjectExtensionLoss {
    readonly prev: AnyRec;
    readonly next: AnyRec;
    readonly findings: DestructiveFinding[];
}

/** Whether a layer other than `packageId`'s extension declares `field` with the type `live` gives it. */
function declaredElsewhere(registry: ExtendedObjectRegistry | undefined, object: string, packageId: string, field: string, live: unknown): boolean {
    if (!isRecord(live) || typeof registry?.getObjectContributors !== 'function') return false;
    return registry.getObjectContributors(object).some((contributor) => {
        if (!isRecord(contributor)) return false;
        const owner = typeof contributor.packageId === 'string' ? contributor.packageId : undefined;
        if (contributor.ownership === 'extend' && (owner === packageId || registry.isPackageDisabled?.(owner) === true)) return false;
        const declared = fieldsOf(contributor.definition)[field];
        return isRecord(declared) && declared.type === live.type;
    });
}

/**
 * What saving `item` as `packageId`'s extension of `object` would lose, or
 * `undefined` when it loses nothing. `prev` and `next` are the served object
 * with the live extension's fields and with the saved ones: what the items
 * that still show a lost field are named from.
 */
export async function objectExtensionLoss(
    host: Pick<ProtocolHost, 'engine' | 'readMetaItem'>,
    save: { object: string; packageId: string; item: unknown },
): Promise<ObjectExtensionLoss | undefined> {
    const { object, packageId, item } = save;
    const read = await host.readMetaItem({ type: OBJECT_EXTENSION_TYPE, name: object, packageId });
    const liveFields = fieldsOf((read as { item?: unknown } | undefined)?.item);
    const nextFields = fieldsOf(item);
    const registry = host.engine?.registry as unknown as ExtendedObjectRegistry | undefined;

    const findings = detectDestructiveObjectChanges({ name: object, fields: liveFields }, { name: object, fields: nextFields })
        .filter(({ code, field }) => FIELD_LOSSES.has(code) && field !== undefined
            && !(!(field in nextFields) && declaredElsewhere(registry, object, packageId, field, liveFields[field])));
    if (findings.length === 0) return undefined;

    const served = registry?.getObject?.(object);
    const base: AnyRec = { ...(isRecord(served) ? served : {}), name: object };
    const kept = { ...fieldsOf(served) };
    for (const { field } of findings) delete kept[field as string];
    return {
        prev: { ...base, fields: { ...fieldsOf(served), ...liveFields } },
        next: { ...base, fields: { ...kept, ...nextFields } },
        findings,
    };
}
