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
 * The engine stays the only judge: nothing here reads a filter or a field.
 * ⛔ Only the objects the write CHANGES are stated: an object no draft touches is
 * judged on its live definition, with the answer it had before.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { RuntimePendingDeclarations } from './runtime-authoring-gate.js';

type FilterJudge = NonNullable<IObjectQLEngine['judgeFilter']>;

/** A body the engine can read a field map off: named, `fields` absent or a record. */
function isObjectDefinition(value: unknown): value is ServiceObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const { name, fields } = value as { name?: unknown; fields?: unknown };
    return typeof name === 'string' && name !== ''
        && (fields === undefined || (typeof fields === 'object' && fields !== null && !Array.isArray(fields)));
}

/**
 * The definitions of the objects this write changes: those its batch drafts or
 * extends, read out of `objects` (the live universe with the batch folded in),
 * and on an `object` write the written object itself, as it is judged.
 */
export function objectsChangedByWrite(args: {
    readonly type: string;
    readonly judgedBody: unknown;
    readonly objects: readonly unknown[];
    readonly pending?: RuntimePendingDeclarations | undefined;
}): readonly ServiceObject[] {
    const written = args.type === 'object' && isObjectDefinition(args.judgedBody) ? args.judgedBody : undefined;
    const changed = new Set<unknown>();
    for (const draft of args.pending?.objects ?? []) changed.add((draft as { name?: unknown } | null)?.name);
    for (const draft of args.pending?.objectExtensions ?? []) changed.add((draft as { extend?: unknown } | null)?.extend);
    const drafted = args.objects.filter((object): object is ServiceObject =>
        isObjectDefinition(object) && changed.has(object.name) && object.name !== written?.name);
    return written === undefined ? drafted : [...drafted, written];
}

/** `judge` with `changed` stated on every call; `judge` itself when there is none, or no judge. */
export function judgeOverWrite(
    judge: FilterJudge | undefined,
    changed: readonly ServiceObject[],
): FilterJudge | undefined {
    if (judge === undefined || changed.length === 0) return judge;
    return (objectName, where, options) => judge(objectName, where, { ...options, objects: changed });
}
