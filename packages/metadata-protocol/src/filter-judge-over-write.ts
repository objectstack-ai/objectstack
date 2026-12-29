// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] The engine's filter judge, told what the objects this write changes
 * will be once it lands.
 *
 * The host's `judgeFilter` reads the LIVE registry. A package publish judges a
 * permission set together with the object drafts beside it, and a row rule that
 * reads a formula of such an object passed here and answered `INVALID_FILTER` on
 * the first read after the publish; a rule that reads a stored field the same
 * package adds was refused although it would run. So the definitions the write
 * will leave are stated to the engine
 * (`EngineFilterJudgementOptions.objects`), and it judges with them.
 *
 * An object is served with the fields of every enabled package's extension laid
 * over its owner's, so a drafted body alone is not what it will be. The registry
 * answers that ({@link fieldsServedAfterWrite}): it folds the layers this write
 * drafts, in place of their live versions, with the layers it holds.
 *
 * The engine stays the only judge and the registry the only fold: nothing here
 * reads a filter or a field, or decides which layer wins.
 * ⛔ Only the objects the write CHANGES are stated: an object no draft touches is
 * judged on its live definition, with the answer it had before.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { classifyObjectContribution, type ObjectOwnerHost } from './protocol-object-owner.js';
import type { RuntimePendingDeclarations } from './runtime-authoring-gate.js';

type FilterJudge = NonNullable<IObjectQLEngine['judgeFilter']>;
type Fields = Record<string, unknown>;

/** Object name → the fields it will be served with once the write lands. */
export type FieldsServedAfterWrite = ReadonlyMap<string, Readonly<Fields>>;

/** `SchemaRegistry.resolveObjectWithLayers`, as this module asks it. */
interface LayeringRegistry {
    resolveObjectWithLayers(
        fqn: string,
        layers: ReadonlyArray<{ ownership: 'own' | 'overlay' | 'extend'; packageId: string; definition: unknown; priority?: number }>,
    ): { fields?: unknown } | undefined;
}

const isRec = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A body the engine can read a field map off: named, `fields` absent or a record. */
function isObjectDefinition(value: unknown): value is ServiceObject {
    if (!isRec(value)) return false;
    const { name, fields } = value;
    return typeof name === 'string' && name !== '' && (fields === undefined || isRec(fields));
}

/**
 * The fields each object this write changes will be served with, answered by the
 * registry over the layers the write drafts: the written object or the batch's
 * object draft in its owner's (or the environment's overlay) slot, and the
 * batch's extension draft in the written package's extension slot.
 *
 * An object the registry cannot answer for is left out, and the caller keeps the
 * drafted body: a registry without the verb (a test double), an object no owner
 * will serve, a draft of an object another package owns (its publish refuses
 * it), or a fold that throws.
 */
export function fieldsServedAfterWrite(
    engine: ObjectOwnerHost['engine'],
    write: {
        readonly type: string;
        readonly name: string;
        readonly body: unknown;
        readonly packageId: string | null | undefined;
        readonly pending?: RuntimePendingDeclarations | undefined;
    },
): FieldsServedAfterWrite {
    const answered = new Map<string, Readonly<Fields>>();
    const registry = (engine as { registry?: Partial<LayeringRegistry> } | null | undefined)?.registry;
    if (typeof registry?.resolveObjectWithLayers !== 'function') return answered;

    const bodies = new Map<string, unknown>();
    for (const draft of write.pending?.objects ?? []) if (isObjectDefinition(draft)) bodies.set(draft.name, draft);
    if (write.type === 'object' && isObjectDefinition(write.body)) bodies.set(write.name, write.body);
    // A package holds one extension per object, and a row bound to no package
    // contributes none. Several stated for one object are read as one, the later
    // field winning, as `foldPendingObjectExtensions` reads them: a file judged
    // item by item states the served ones beside its own (`protocol-save-judge.ts`).
    const extensions = new Map<string, Fields>();
    const extender = write.packageId || undefined;
    if (extender !== undefined) {
        for (const draft of write.pending?.objectExtensions ?? []) {
            if (!isRec(draft) || typeof draft.extend !== 'string' || draft.extend === '') continue;
            const before = extensions.get(draft.extend);
            extensions.set(draft.extend, before === undefined
                ? draft
                : { ...before, ...draft, fields: { ...(before.fields as Fields | undefined), ...(draft.fields as Fields | undefined) } });
        }
    }

    for (const name of new Set([...bodies.keys(), ...extensions.keys()])) {
        try {
            const layers: Array<Parameters<LayeringRegistry['resolveObjectWithLayers']>[1][number]> = [];
            if (bodies.has(name)) {
                const slot = classifyObjectContribution.call({ engine }, name, write.packageId);
                if (slot.kind === 'mismatch') continue;
                layers.push({ ownership: slot.kind, packageId: slot.packageId, definition: bodies.get(name) });
            }
            const extension = extensions.get(name);
            if (extension !== undefined && extender !== undefined) {
                const { extend: _extend, priority, ...definition } = extension;
                layers.push({
                    ownership: 'extend', packageId: extender, definition,
                    ...(typeof priority === 'number' ? { priority } : {}),
                });
            }
            const fields = registry.resolveObjectWithLayers(name, layers)?.fields;
            if (isRec(fields)) answered.set(name, fields);
        } catch {
            // Best-effort, as every other host fact of this gate: the drafted
            // body is judged instead.
        }
    }
    return answered;
}

/** `objects` with each one `served` names carrying the fields it will be served with. */
export function withFieldsServed<T>(objects: readonly T[], served: FieldsServedAfterWrite | undefined): readonly T[] {
    if (served === undefined || served.size === 0) return objects;
    return objects.map((object) => {
        const fields = isObjectDefinition(object) ? served.get(object.name) : undefined;
        return fields === undefined ? object : { ...object, fields };
    });
}

/**
 * The definitions of the objects this write changes: those its batch drafts or
 * extends, read out of `objects` (the live universe with the batch folded in),
 * and on an `object` write the written object itself, as it is judged. Each with
 * the fields it will be `served` with, where the registry answered.
 */
export function objectsChangedByWrite(args: {
    readonly type: string;
    readonly judgedBody: unknown;
    readonly objects: readonly unknown[];
    readonly pending?: RuntimePendingDeclarations | undefined;
    readonly served?: FieldsServedAfterWrite | undefined;
}): readonly ServiceObject[] {
    const written = args.type === 'object' && isObjectDefinition(args.judgedBody) ? args.judgedBody : undefined;
    const changed = new Set<unknown>();
    for (const draft of args.pending?.objects ?? []) changed.add((draft as { name?: unknown } | null)?.name);
    for (const draft of args.pending?.objectExtensions ?? []) changed.add((draft as { extend?: unknown } | null)?.extend);
    const drafted = args.objects.filter((object): object is ServiceObject =>
        isObjectDefinition(object) && changed.has(object.name) && object.name !== written?.name);
    return withFieldsServed(written === undefined ? drafted : [...drafted, written], args.served);
}

/** `judge` with `changed` stated on every call; `judge` itself when there is none, or no judge. */
export function judgeOverWrite(
    judge: FilterJudge | undefined,
    changed: readonly ServiceObject[],
): FilterJudge | undefined {
    if (judge === undefined || changed.length === 0) return judge;
    return (objectName, where, options) => judge(objectName, where, { ...options, objects: changed });
}
