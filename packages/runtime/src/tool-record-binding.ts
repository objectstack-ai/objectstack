// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The tool-record door's reading of a stored tool record, as pure functions:
 * its binding, whether its name is one a record never takes, and how a call's
 * arguments map onto the target's inputs (ADR-0109 amendment, "The `binding`
 * shape"). The door itself is `./tool-record-door.ts`.
 *
 * The record is read as the door finds it stored, never trusted to have
 * passed today's parse: a stored body can predate a rule. So each reader
 * fails closed: a binding the door cannot read whole opens nothing, and the
 * door says why.
 */

import { MCP_DOOR_TOOL_NAMES, PLATFORM_PROVIDED_TOOL_NAMES, PLATFORM_TOOL_FAMILY_PREFIXES } from '@objectstack/spec/system';

/** One value of `binding.input`: a scalar constant, `{ param }` or `{ context: 'current_user' }`. */
export type ToolBindingInputValue =
    | string | number | boolean | null
    | { readonly param: string }
    | { readonly context: 'current_user' };

/** A binding the door can run (A8, "The `binding` shape"). The `connector` form is not part of this release. */
export type ToolRecordBinding =
    | { readonly type: 'action'; readonly objectName?: string; readonly name: string; readonly input: Readonly<Record<string, ToolBindingInputValue>> }
    | { readonly type: 'flow'; readonly name: string; readonly input: Readonly<Record<string, ToolBindingInputValue>> };

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInputValue(value: unknown): value is ToolBindingInputValue {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!isPlainObject(value)) return false;
    const keys = Object.keys(value);
    if (keys.length !== 1) return false;
    if (keys[0] === 'param') return typeof value.param === 'string' && value.param !== '';
    if (keys[0] === 'context') return value.context === 'current_user';
    return false;
}

/**
 * The record's binding, or the reason the door cannot run it. A record with no
 * binding (A4's upgrade residue, or a platform record the boot mirror wrote),
 * a type other than `action` or `flow`, a missing name, or an `input` value
 * that is none of the three forms opens nothing.
 */
export function toolRecordBindingOf(record: unknown): ToolRecordBinding | { reason: string } {
    const binding = isPlainObject(record) ? record.binding : undefined;
    if (!isPlainObject(binding)) return { reason: 'it has no `binding`, so it names nothing to run' };
    const { type, name, objectName, input } = binding;
    if (type !== 'action' && type !== 'flow') return { reason: `its \`binding.type\` is ${JSON.stringify(type)}; the door runs 'action' and 'flow' bindings` };
    if (typeof name !== 'string' || name === '') return { reason: 'its `binding.name` names no target' };
    if (type === 'action' && objectName !== undefined && (typeof objectName !== 'string' || objectName === '')) {
        return { reason: 'its `binding.objectName` is not an object name' };
    }
    if (type === 'flow' && objectName !== undefined) return { reason: 'its flow binding carries `objectName`, which a flow binding does not take' };
    const known = type === 'action' ? ['type', 'objectName', 'name', 'input'] : ['type', 'name', 'input'];
    const extra = Object.keys(binding).filter((key) => !known.includes(key));
    if (extra.length > 0) return { reason: `its binding carries ${extra.map((k) => `\`${k}\``).join(', ')}, which a binding does not take` };
    if (input !== undefined && !isPlainObject(input)) return { reason: 'its `binding.input` is not an object' };
    const mapped: Record<string, ToolBindingInputValue> = {};
    for (const [key, value] of Object.entries(input ?? {})) {
        if (key === '' || !isInputValue(value)) {
            return { reason: `its \`binding.input.${key}\` is not a scalar constant, { param: NAME } or { context: 'current_user' }` };
        }
        mapped[key] = value;
    }
    return type === 'action'
        ? { type, name, input: mapped, ...(typeof objectName === 'string' ? { objectName } : {}) }
        : { type, name, input: mapped };
}

/**
 * Why a record under `name` opens nothing, or `undefined` when the name is the
 * author's to take ("The `binding` shape", "Reserved names"): a name the
 * platform registers, a name the MCP door registers, or the prefix of the
 * tools the platform materialises from actions. The same three lists the
 * parse reads (`packages/spec/src/system/constants/platform-tool-names.ts`).
 */
export function reservedToolRecordNameReason(name: string): string | undefined {
    if (PLATFORM_PROVIDED_TOOL_NAMES.has(name)) return `its name '${name}' is the name of a tool the platform registers`;
    if (MCP_DOOR_TOOL_NAMES.includes(name)) return `its name '${name}' is the name of a tool the MCP door registers`;
    const prefix = PLATFORM_TOOL_FAMILY_PREFIXES.find((p) => name.startsWith(p));
    if (prefix !== undefined) return `its name '${name}' starts with \`${prefix}\`, the prefix of the tools the platform materialises from actions`;
    return undefined;
}

/**
 * The record's policy fields as the door reads them (ADR-0109 amendment,
 * "Policy fields"), from the stored body and failing closed:
 *
 *  - `effect`: `'read'` only when the record says exactly that; absent, or any
 *    other stored value, reads as `'write'` (a reader that meets a record
 *    without it treats the call as `write`);
 *  - `requiresConfirmation`: the record's own key asks for a confirmation
 *    whenever it is present and not `false` (the parse admits `true` alone).
 *
 * `effect` is read on a flow binding only; on an action binding the parse
 * refuses it and the door asks the action's own flag instead.
 */
export interface ToolRecordPolicy {
    readonly effect: 'read' | 'write';
    readonly requiresConfirmation: boolean;
}

/** See {@link ToolRecordPolicy}. */
export function toolRecordPolicyOf(record: unknown): ToolRecordPolicy {
    const effect = isPlainObject(record) ? record.effect : undefined;
    const own = isPlainObject(record) ? record.requiresConfirmation : undefined;
    return { effect: effect === 'read' ? 'read' : 'write', requiresConfirmation: own !== undefined && own !== false };
}

/** The names the record's `parameters` declare (`parameters.properties`), none when it declares no object there. */
export function declaredToolParameters(record: unknown): string[] {
    const parameters = isPlainObject(record) ? record.parameters : undefined;
    const properties = isPlainObject(parameters) ? parameters.properties : undefined;
    return isPlainObject(properties) ? Object.keys(properties) : [];
}

/** What {@link mapToolRecordInput} answers. */
export type ToolRecordInputMapping =
    | { ok: true; values: Record<string, unknown> }
    | { ok: false; field: string; message: string };

/**
 * The target's inputs for one call ("The `binding` shape"):
 *
 *  - an argument the record's `parameters` do not declare is refused, never
 *    forwarded;
 *  - each key of `binding.input` takes its source: the constant; `{ param }`,
 *    the value the model supplied for that declared parameter (none when it
 *    supplied none); `{ context: 'current_user' }`, the caller the turn runs
 *    as, refused when the call names no user;
 *  - a target input `binding.input` does not name takes the record's
 *    parameter of the same name, when the record declares it and the model
 *    supplied it. A parameter a `{ param }` entry already maps under another
 *    key is not passed on a second time under its own name, and a key
 *    `binding.input` fixes is never taken from the model.
 *
 * Which keys are inputs of the target is the target's own door's to judge
 * (an action's declared `params`, ADR-0104), so a passed-through name the
 * target does not take is refused there, as for any caller.
 */
export function mapToolRecordInput(args: {
    binding: ToolRecordBinding;
    declared: readonly string[];
    supplied: Readonly<Record<string, unknown>>;
    currentUserId: string | undefined;
}): ToolRecordInputMapping {
    const { binding, declared, supplied, currentUserId } = args;
    const undeclared = Object.keys(supplied).filter((key) => !declared.includes(key));
    if (undeclared.length > 0) {
        return {
            ok: false,
            field: undeclared[0],
            message:
                `${undeclared.map((k) => `'${k}'`).join(', ')} ${undeclared.length === 1 ? 'is' : 'are'} not a parameter of this tool `
                + `(${declared.length === 0 ? 'it declares none' : `it declares ${declared.map((p) => `'${p}'`).join(', ')}`}): `
                + 'an argument the tool does not declare is never forwarded. Send only the declared parameters.',
        };
    }
    const values: Record<string, unknown> = {};
    const mappedParams = new Set<string>();
    for (const [key, source] of Object.entries(binding.input)) {
        if (source !== null && typeof source === 'object' && 'param' in source) {
            mappedParams.add(source.param);
            if (Object.prototype.hasOwnProperty.call(supplied, source.param)) values[key] = supplied[source.param];
        } else if (source !== null && typeof source === 'object' && 'context' in source) {
            if (currentUserId === undefined) {
                return {
                    ok: false,
                    field: key,
                    message: `This tool passes the current user as '${key}', and this call runs as no user: a person, or an agent acting for one, calls it.`,
                };
            }
            values[key] = currentUserId;
        } else {
            values[key] = source;
        }
    }
    for (const name of declared) {
        if (!Object.prototype.hasOwnProperty.call(supplied, name)) continue;
        if (Object.prototype.hasOwnProperty.call(binding.input, name) || mappedParams.has(name)) continue;
        values[name] = supplied[name];
    }
    return { ok: true, values };
}
