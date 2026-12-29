// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How MCP `list_actions` types one input of an action (`summarizeActionParams`
 * and `summarizeFlowInputParams`, `./action-execution.ts`): the JSON type of
 * the value to send, and the few words the type alone leaves unsaid.
 *
 * The type is read off `valueSchemaFor`, the schema `validateActionParams`
 * (`@objectstack/spec/ui`) judges a declared param by when the action runs. So
 * one field type with one `multiple` is listed as what that schema accepts, and
 * a new field type by its own value contract. The walk over every field type is
 * `action-param-listed-types-46717.test.ts`.
 *
 * That holds for the type and `multiple` handed in here. Which field they come
 * from is the caller's part (`summarizeActionParams`), and an input of a flow
 * action that declares no params is judged by nothing when it runs.
 */

import {
    FILE_REFERENCE_TYPES,
    REFERENCE_VALUE_TYPES,
    isMultiValueField,
    valueSchemaFor,
} from '@objectstack/spec/data';
import type { FlowInputParamSummary } from './action-execution.js';

/**
 * The word for a type whose value contract is open: `valueSchemaFor` takes
 * anything there, so it names no kind to list. `json` takes any JSON value,
 * usually a list or an object, and no one word says both, so
 * {@link listedValueNote} says it beside the word. An `autonumber` keeps the word it always had. Any other open
 * type (a `formula`, a word that is no field type, no type at all) is
 * `'string'`.
 */
const OPEN_VALUE_WORDS: ReadonlyMap<string, FlowInputParamSummary['type']> = new Map([
    ['json', 'object'],
    ['autonumber', 'number'],
]);

/** The JSON type of the value an input of this field type takes, one value or (`multiple`) a list. */
export function listedJsonType(type: string | undefined, multiple?: boolean): FlowInputParamSummary['type'] {
    switch (valueSchemaFor({ type: type ?? '', multiple }, 'stored').def.type) {
        case 'array':
            return 'array';
        case 'object': case 'record':
            return 'object';
        case 'number':
            return 'number';
        case 'boolean':
            return 'boolean';
        case 'unknown':
            return OPEN_VALUE_WORDS.get(type ?? '') ?? 'string';
        default:
            return 'string';
    }
}

/**
 * What the word of {@link listedJsonType} leaves unsaid: what a list holds, the
 * two keys a `location` needs, and that a list or an object goes to `json` as it
 * is. `undefined` where the word is enough, and for a list of options or of
 * `tags`: the row's `enum` names the option values that are strings.
 *
 * ⛔ It never names the object a reference points at: a caller who may not see
 * that object would learn its name here.
 */
export function listedValueNote(type: string | undefined, multiple?: boolean): string | undefined {
    switch (type) {
        case undefined:
            return undefined;
        case 'json':
            return 'JSON list or object: send the value itself, not its text';
        case 'location':
            return 'Object with lat and lng';
        case 'repeater':
            return 'List of objects';
        case 'vector':
            return 'List of numbers';
        default:
            if (!isMultiValueField({ type, multiple })) return undefined;
            if (REFERENCE_VALUE_TYPES.has(type)) return 'List of record ids';
            return FILE_REFERENCE_TYPES.has(type) ? 'List of file ids' : undefined;
    }
}
