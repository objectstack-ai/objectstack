// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import {
    defineActionDescriptor,
    flowFilterOperands,
    isExpressionEnvelopeShaped,
    isFlowTextEnvelopeShaped,
    GetRecordConfigSchema,
    CreateRecordConfigSchema,
    UpdateRecordConfigSchema,
    DeleteRecordConfigSchema,
} from '@objectstack/spec/automation';
import type {
    GetRecordConfigParsed,
    CreateRecordConfigParsed,
    UpdateRecordConfigParsed,
    DeleteRecordConfigParsed,
} from '@objectstack/spec/automation';
import type { AutomationContext, IDataEngine } from '@objectstack/spec/contracts';
import { isAcceptedFilterComparand, isListComparandOperator, type DroppedFieldsEvent } from '@objectstack/spec/data';
import { StandardErrorCode } from '@objectstack/spec/api';
import { isStoredMetadataBodyObject, STORED_METADATA_BODY_PRESCRIPTION } from '@objectstack/spec/kernel';
import { flowRecordFieldTextKey } from '@objectstack/spec/system';
import {
    collectStoredMetadataFilterFields,
    ephemeralStoredHashDigest,
    redactStoredMetadataRows,
    serveStoredMetadataHashColumnRows,
    storedMetadataBodyPredicateRefusal,
    storedMetadataBodyProjection,
    storedMetadataHashEvaluateRefusal,
    storedMetadataRelationEvaluateRefusal,
    type StoredHashDigest,
} from '@objectstack/metadata-protocol';
import type { AutomationEngine } from '../engine.js';
import { renderTextSlot, type VariableMap } from './template.js';
import { resolveValueSlot, resolveValueSlotMap } from './value-slot-map.js';
import { refuseNode } from '../guard-refusal.js';
import { parseNodeConfig } from './parse-config.js';
import { resolveRunDataContext, stampSystemInsertOwner } from '../runtime-identity.js';
import { dryRunDataEngine } from '../dry-run.js';
import { refusalCarriedBy } from '../inner-refusal.js';
import { staleSummaryAnswerLines, staleSummaryRefusalOrThrow } from '@objectstack/types';
import { createRecordList } from './create-record-list.js';

/**
 * Resolve a node's `filter` to the one the query runs (#19939, Fork R17 → A;
 * ADR-0032 Decision 2: a computed filter value is a CEL envelope).
 *
 * Each OPERAND of the filter — a field's value, an operator's comparand, each
 * element of a list comparand — is a value slot, located by the spec's
 * `flowFilterOperands`, the walk every door reads, so "which positions the
 * doors judge" and "which positions the executor evaluates" cannot drift
 * apart. An operand that is a CEL value envelope is EVALUATED by
 * `AutomationEngine.evaluateValueEnvelope` in the run's scope and context —
 * the call every value slot makes; a malformed one, or one that faults on the
 * live variables (an absent variable or key), throws with its source, before
 * any query. Every other operand is handed to the query as written: a literal,
 * or a query placeholder (`{current_user_id}`, `{today}`) the query engine
 * resolves itself. A flow `{…}` token never reaches this point: the
 * executor's `parseNodeConfig` refused it through the node contract (the
 * judge `registerFlow` and `objectstack validate` call). The filter is copied,
 * so the node's config is never written into.
 *
 * **The #3810 guard, kept.** An operand envelope that evaluates to `null` (or
 * to nothing) REFUSES the node. A condition whose comparand is nothing is not
 * a narrower query, it is a different one — dropped, it matches MORE rows; as
 * `null`, it matches every row whose field is empty. When the erased condition
 * was the only one, `{}` handed to `deleteMany` is every row in the table. The
 * 17.x template reached this state silently through a mistyped field name, an
 * input the run did not receive or a lookup hop, until this guard refused it;
 * an operand that evaluates to `null` is the same state, and it is refused
 * whatever the operator. An author who means "the field is empty" writes the
 * literal `null` (or `{ $null: true }`), never a computed one. The guard is
 * keyed on "an operand the author wrote is nothing", not on "the filter is
 * empty": losing ONE of two conditions still widens the blast radius from "my
 * open records" to "all open records".
 *
 * **A computed operand is a value, never filter structure.** The filter's
 * structure — its fields, its operators, its `$and` / `$or` / `$not`
 * conditions — is what the author wrote; an operand envelope supplies only
 * what a condition compares against. So an operand must evaluate to a value
 * the query takes as a literal ({@link operandValueRefusal}): a string, a
 * number, a bigint, a boolean or a date, and, at the comparand of an operator
 * whose comparand is a list (`$in`, `$nin`, `$between`), a list of them with
 * no empty entry. Anything else — an object, a list where one value belongs,
 * a list holding anything but values, a list with an entry that is nothing
 * (like an operand that is nothing, it adds "the field is empty" to a
 * condition the author never wrote that way) — REFUSES the node before any
 * query, whatever the value's origin (a start input, an assignment, a node
 * output) and whatever the key: handed to the query, a plain object at an
 * operand position is read as structure (an operator map, a nested
 * condition, a field reference), which changes
 * which rows the filter matches instead of what it compares against. It is
 * refused as the nothing guard above is, a guard {@link refuseNode}: the
 * filter the author wrote is not the filter that would run. An operand the
 * author wrote as a literal is not judged here; the query engine judges it.
 *
 * `consequence` names the operation in the refusal, so the message says what
 * WOULD have happened ("would have matched every remaining row and deleted it").
 */
function resolveNodeFilter(
    engine: AutomationEngine,
    rawFilter: unknown,
    variables: VariableMap,
    context: AutomationContext,
    nodeType: string,
    consequence: string,
): { filter: Record<string, unknown> } | { error: string } {
    const authored = rawFilter ?? {};
    const filter = copyFilter(authored) as Record<string, unknown>;
    const nothing: Array<{ path: string; source: string }> = [];
    const notValues: Array<{ path: string; source: string; kind: string }> = [];
    for (const operand of flowFilterOperands(authored)) {
        if (!isExpressionEnvelopeShaped(operand.value)) continue;
        const at = filterOperandPath(operand.path);
        const value = engine.evaluateValueEnvelope(operand.value, variables, at, context);
        const source = (operand.value as { source?: unknown }).source;
        if (value === null || value === undefined) {
            nothing.push({ path: at, source: typeof source === 'string' ? source : '' });
            continue;
        }
        const kind = operandValueRefusal(value, operand.path);
        if (kind !== undefined) {
            notValues.push({ path: at, source: typeof source === 'string' ? source : '', kind });
            continue;
        }
        setFilterOperand(filter, operand.path, value);
    }
    if (nothing.length > 0) {
        const detail = nothing.map((e) => `\`${e.source}\` (at ${e.path})`).join(', ');
        return {
            error:
                `${nodeType}: refusing to run — ${nothing.length} filter operand(s) evaluated to nothing: ${detail}. ` +
                `An absent condition does not narrow a query, it widens it, so this ${consequence}. A filter ` +
                `operand must evaluate to a value on every run that reaches this node: check the expression and ` +
                `confirm the variable is set on this run, and where the value may be absent, route around this node ` +
                `with a \`decision\`. To match an empty field, write the literal \`null\` as the operand.`,
        };
    }
    if (notValues.length > 0) {
        const detail = notValues.map((e) => `\`${e.source}\` (at ${e.path}) evaluated to ${e.kind}`).join(', ');
        return {
            error:
                `${nodeType}: refusing to run — ${notValues.length} filter operand(s) evaluated to something other ` +
                `than a value: ${detail}. A computed filter operand is the value a condition compares against — a ` +
                `string, number, bigint, boolean or date, or a list of them with no empty entry at an \`$in\` / ` +
                `\`$nin\` / \`$between\` comparand — and is never read as part of the filter's structure, so the ` +
                `query was not run. Make the expression evaluate to that value (for a record, read its \`id\`), and ` +
                `check the input that feeds it; a condition the flow needs is written in the filter itself.`,
        };
    }
    return { filter };
}

/**
 * What an evaluated filter operand is when it is NOT a value its position
 * takes, worded for the refusal (`an object`, `a list`, `a list whose entry
 * [1] is an object`); `undefined` when it is one ({@link resolveNodeFilter}).
 *
 * A value is a literal comparand of the accepted set
 * (`isAcceptedFilterComparand`, `@objectstack/spec/data`: a string, number,
 * bigint, boolean, `null` or `Date`); an operand that IS `null` never gets
 * here, the nothing guard owns it. At the comparand of a list operator
 * (`isListComparandOperator`, `@objectstack/spec/data`: the operand's path
 * ends in that operator) a list of such values is one too, provided no entry
 * is `null`: an entry that is nothing is refused as the nothing guard refuses an operand
 * that is nothing, since it adds "the field is empty" to the condition, a
 * match the author never wrote. Every other position takes one
 * value: a field's implicit equality, a scalar operator's comparand, a list
 * operator's single element, and a combinator's member or `$not`, which take
 * a condition: a condition is written in the filter, never supplied by an
 * expression, so there too only a value passes on, for the query engine to
 * judge. The value itself is never echoed: an input may carry it from a
 * caller.
 */
function operandValueRefusal(value: unknown, path: readonly (string | number)[]): string | undefined {
    if (isAcceptedFilterComparand(value)) return undefined;
    if (!Array.isArray(value)) return kindOfOperand(value);
    const last = path[path.length - 1];
    if (typeof last !== 'string' || !isListComparandOperator(last)) return 'a list';
    const index = value.findIndex((member) => member === null || !isAcceptedFilterComparand(member));
    return index < 0 ? undefined : `a list whose entry [${index}] is ${kindOfOperand(value[index])}`;
}

/** A non-value's kind, in words (`nothing`, `an object`, `a list`, `a function`). */
function kindOfOperand(value: unknown): string {
    if (value === null || value === undefined) return 'nothing';
    if (Array.isArray(value)) return 'a list';
    if (typeof value === 'object') return 'an object';
    return `a ${typeof value}`;
}

/** A filter operand's path, in the ledger's spelling (`filter.id.$in[0]`). */
function filterOperandPath(path: readonly (string | number)[]): string {
    let out = 'filter';
    for (const segment of path) out += typeof segment === 'number' ? `[${segment}]` : `.${segment}`;
    return out;
}

/** A copy of a filter's plain objects and lists; every other value is shared, as the query only reads it. */
function copyFilter(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(copyFilter);
    const proto = value !== null && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
    if (proto === Object.prototype || proto === null) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = copyFilter(v);
        return out;
    }
    return value;
}

/** Write an evaluated operand into the copied filter, at the path `flowFilterOperands` located it. */
function setFilterOperand(filter: Record<string, unknown>, path: readonly (string | number)[], value: unknown): void {
    let at: Record<PropertyKey, unknown> = filter;
    for (const segment of path.slice(0, -1)) at = at[segment] as Record<PropertyKey, unknown>;
    at[path[path.length - 1]!] = value;
}

/**
 * #3407 — render a data-layer strip event as a step warning. The write itself
 * SUCCEEDED; the warning tells the flow author which requested fields never
 * landed and why, so the run trace is not a silent 3ms `success` (#3356's
 * masked approval stage write-backs). `readonlyWhen` wording covers the bulk
 * "locked in ≥1 matched row" semantics too — a multi-row update drops a
 * conditionally-locked field for the whole batch.
 */
const DROPPED_REASON_LABEL: Record<DroppedFieldsEvent['reason'], string> = {
    readonly: 'the field is read-only (readonly: true)',
    readonly_when: 'the field is conditionally read-only (readonlyWhen; on multi-row updates: locked in ≥1 matched row)',
    // [#6437] The map is `Record<DroppedFieldsEvent['reason'], string>` on
    // purpose: a reason added in `packages/spec` fails THIS file's typecheck
    // until it is worded, which is how the flow author keeps getting a true
    // sentence instead of a fall-through label. Keep it exhaustive.
    primary_key: "the field is the object's primary key and the value sent is not an identifier — the row(s) are identified by the id argument or the filter, so writing it would have overwritten their primary key (pass a scalar id, or put an id set in the filter)",
    // [#20805]
    computed: 'the field is a computed formula — its value is computed each time the record is read, so there is nothing to write (leave it out of the fields map)',
    // [#24690] The field IS written — with the value its expression computes,
    // not the one requested — so the closing sentence differs too (below).
    stored_expression: 'the field is computed from its declared expression on every write, and the value requested differs from the computed one, which was stored instead (leave it out of the fields map, or change the fields its expression reads)',
};

function droppedFieldsWarning(nodeType: string, e: DroppedFieldsEvent): string {
    const fields = `[${e.fields.join(', ')}]`;
    const why = DROPPED_REASON_LABEL[e.reason] ?? e.reason;
    // A `stored_expression` field WAS written — with its computed value — so
    // both "were NOT written" and "succeeded without them" would be false of
    // it: what did not land is the requested VALUE, not the field.
    if (e.reason === 'stored_expression') {
        return `${nodeType}(${e.object}): the requested value(s) for field(s) ${fields} were NOT stored — ${why}. The write succeeded with the computed value(s).`;
    }
    return `${nodeType}(${e.object}): requested field(s) ${fields} were NOT written — ${why}. The write succeeded without them.`;
}

/**
 * [#28861] A record node's write that the data engine STORED, but whose parent
 * roll-up summary it could not recompute after it, is the node's success
 * (seat ruling 6570987196, seat 5's addendum 6567869052): the result the write
 * earned, read off the engine's refusal (objectql's `SummaryRecomputeError`,
 * `ERR_SUMMARY_RECOMPUTE`, "the triggering records WERE written", carrying as
 * `written` exactly what the call returns on a healthy recompute). Answering
 * it `success: false` failed the run at this node with the write committed —
 * no transaction wraps a run — so every later node went unrun and a re-run
 * wrote it twice.
 *
 * The stale column is said once per field per process at `error`, the line
 * the data doors log (`staleSummaryAnswerLines`, `@objectstack/types`). Every
 * other error, a refusal raised before the write was stored among them, is
 * rethrown to the node's own `catch`, which answers it exactly as before.
 * The node answers the same output on both paths; nothing is added to it.
 */
function landedWriteResult(e: unknown, nodeType: string, objectName: string, logger: PluginContext['logger']): unknown {
    const stale = staleSummaryRefusalOrThrow(e);
    for (const line of staleSummaryAnswerLines(stale, objectName)) logger.error(`[${nodeType}] ${line}`);
    return stale.written;
}

/**
 * How many rows an `update` / `delete` actually touched (#4354).
 *
 * The data engine returns a DIFFERENT shape per route, by design: a bulk write
 * lands on `driver.updateMany` / `deleteMany`, whose contract is
 * `Promise<number>` (the row count), while a by-id write returns the updated
 * record — or, for delete, whatever the driver reports (typically a boolean).
 * The executor is the only place that knows which route it asked for, which is
 * exactly why {@link NodeExecutionResult.metrics} is declared by the node and
 * not sniffed by the engine.
 *
 * `null` / `false` / `undefined` ⇒ nothing was written. Anything else the driver
 * hands back that is neither a count nor a list is one row — the write returned,
 * so a row was touched.
 */
function writtenRowCount(result: unknown): number {
    if (typeof result === 'number') return Number.isFinite(result) && result > 0 ? Math.trunc(result) : 0;
    if (Array.isArray(result)) return result.length;
    if (result === null || result === undefined || result === false) return 0;
    return 1;
}

/**
 * Resolve a `create_record` / `update_record` `fields` map to the values the
 * write carries (#11182 ruling D — the executor half of the `fields.*` value
 * slot #19938 declares in the expression ledger).
 *
 * The rule — an envelope-shaped top-level value is evaluated by
 * `AutomationEngine.evaluateValueEnvelope`, every other value is a literal —
 * is {@link resolveValueSlotMap}'s, shared since #19939 with the other maps
 * the ledger declares as value slots (a `subflow` / `map` `input`, a
 * `script`'s `inputs`), so one resolver decides what every value-slot map
 * hands on. Since #19939 (the C half of #11182 ruling D) a `{token}` of the
 * retired template dialect never reaches it: the executor's `parseNodeConfig`
 * refuses it through `FlowValueSlotSchema` (the same judge `registerFlow` and
 * `objectstack validate` call) — the retirement keeps no spelling, the date
 * macros included (`isoDate(today())` is their CEL string form). The run's
 * `context` reaches the envelope too: it is what `current_user` is in the CEL
 * scope.
 *
 * Before #19938, the executor handed the whole map to `interpolate()`, which
 * recursed into an envelope as plain data: a text or JSON column received the
 * literal `{"dialect":"cel","source":"…"}` with the run reporting success, and
 * a number column was refused by the data engine.
 *
 * [ruling 6913660232] A value MARKED as text — a text envelope — is written
 * in the organization's language (see the body); a map that marks none
 * resolves exactly as before, with no read of that language. Answers
 * `{ error }`, a runtime failure, when that language could not be read.
 */
async function resolveFieldValues(
    engine: AutomationEngine,
    node: { id: string },
    nodeType: 'create_record' | 'update_record',
    fields: Record<string, unknown> | undefined,
    variables: VariableMap,
    context: AutomationContext,
    readLocale: () => Promise<string | undefined> = () => engine.organizationLocale(context),
): Promise<{ fields: Record<string, unknown> } | { error: string }> {
    const entries = Object.entries(fields ?? {});
    if (!entries.some(([, value]) => isFlowTextEnvelopeShaped(value))) {
        return { fields: resolveValueSlotMap(engine, fields, variables, 'fields', context) };
    }
    // [ruling 6913660232] A value MARKED as text — `{ dialect: 'template',
    // source }` (`FlowRecordFieldValueSchema`) — is a sentence the record keeps
    // for the whole organization to read, so it is written in the
    // ORGANIZATION's language (parameter 2: never the starter's, so the run's
    // own `locale` is replaced, not consulted): the translated template is
    // picked at `flowRecordFieldTextKey` first, then its `{{ }}` holes are
    // filled (parameter 1, the #22507 rule through `renderFlowTextSlot`, the one
    // text renderer and the one `i18n` channel). No translation, or no language
    // to pick, writes the authored text and the run goes on (parameter 5).
    // Read once per node, and only for a map that marks text: a `create_record`
    // over a list calls this per item and hands in a `readLocale` that reads once.
    let locale: string | undefined;
    try {
        locale = await readLocale();
    } catch (err: unknown) {
        // The organization's language could not be READ — not "it has none".
        // Writing the authored text would store another language over a choice
        // that may exist, with the run reporting success, so the node fails:
        // a runtime failure a `fault` edge routes, and a re-run succeeds once
        // the read does.
        return {
            error:
                `${nodeType}: the organization's language could not be read `
                + `(${err instanceof Error ? err.message : String(err)}), so nothing was written: the text marked for `
                + `${entries.filter(([, v]) => isFlowTextEnvelopeShaped(v)).map(([k]) => `'${k}'`).join(', ')} `
                + 'would otherwise be stored in a language the organization may not use. Re-run the flow once the '
                + 'Localization setting can be read.',
        };
    }
    const flowName = typeof context.flowName === 'string' && context.flowName.length > 0 ? context.flowName : undefined;
    const textContext: AutomationContext = { ...context, locale };
    const out: Record<string, unknown> = {};
    for (const [field, value] of entries) {
        if (!isFlowTextEnvelopeShaped(value)) {
            out[field] = resolveValueSlot(engine, value, variables, `fields.${field}`, context);
            continue;
        }
        const authored = (value as { source?: unknown }).source;
        // An executor driven outside a run has no flow name, so no key: the
        // authored text renders, as on a screen.
        const text = flowName === undefined
            ? renderTextSlot(authored, variables, context.currency)
            : engine.renderFlowTextSlot(
                {
                    key: flowRecordFieldTextKey(flowName, node.id, field),
                    authored,
                    subject: `flow '${flowName}' ${nodeType} '${node.id}' field '${field}'`,
                    shownAs: 'the field',
                },
                variables,
                textContext,
            );
        // A sentence whose every hole came out empty renders no text: the
        // field is written empty (`null`), never with its holes as written.
        out[field] = text ?? null;
    }
    return { fields: out };
}

/**
 * [#21519] The keyed digest a stored content hash is served under: the data
 * engine's registered crypto provider's (`getKeyedDigest`, read at the moment
 * of use, because a host registers the provider after the kernel starts), else
 * `@objectstack/metadata-protocol`'s process-scoped ephemeral key. The same two
 * sources, in the same order, the generic data door reads, so the hash this
 * node serves is the hash the door serves for the same row: one key, never a
 * second one.
 */
function storedHashDigestOf(data: IDataEngine): StoredHashDigest {
    const accessor = (data as { getKeyedDigest?: () => StoredHashDigest | undefined }).getKeyedDigest;
    const provider = typeof accessor === 'function' ? accessor.call(data) : undefined;
    return provider ?? ephemeralStoredHashDigest;
}

/**
 * The declared field map of `objectName`, from the engine's registry (the one
 * the generic data door reads), or nothing for an object it does not know.
 */
function declaredFieldsOf(data: IDataEngine | undefined, objectName: string): Record<string, unknown> | undefined {
    const engine = (data ?? {}) as {
        getObject?: (name: string) => unknown;
        registry?: { getObject?: (name: string) => unknown };
    };
    const schema = (typeof engine.getObject === 'function' ? engine.getObject(objectName) : undefined)
        ?? (typeof engine.registry?.getObject === 'function' ? engine.registry.getObject(objectName) : undefined);
    const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
    return fields !== null && typeof fields === 'object' && !Array.isArray(fields)
        ? (fields as Record<string, unknown>)
        : undefined;
}

/**
 * [#21519] Run one `get_record` read and serve its answer the way the generic
 * data door serves the same rows.
 *
 * The stored-metadata-body family (`sys_metadata` / `sys_metadata_history`,
 * judged by the family's own predicate, `isStoredMetadataBodyObject`) holds a
 * stored metadata body, credential material included, and a content hash over
 * that whole body. Every door that serves either serves the body as its type's
 * read projection and the hash in keyed form. A flow's read node is such a
 * door: what it reads becomes the run's output, a flow caller is handed that
 * back, and any record the flow writes from it is a copy. Both run identities
 * are served the same way: `runAs: 'system'` reads elevated, so the engine
 * cannot tell this read from the platform's own internal readers, which need
 * the stored form. The rule is therefore applied here, at the node.
 *
 * Built only from the door's own functions (`@objectstack/metadata-protocol`),
 * never a copy: the projection (`storedMetadataBodyProjection`, which adds the
 * `type` column a body-only projection needs to choose its redactor; it is
 * taken back off the served rows), the redactor (`redactStoredMetadataRows`)
 * and the keyed serve (`serveStoredMetadataHashColumnRows`, under
 * {@link storedHashDigestOf}). Any other object is read and returned as is.
 *
 * The one read for every row a run is handed by its id or a filter: the plugin
 * reads the rows of a `map` step's items through it too (`../map-item-records.ts`).
 */
export async function serveFamilyRead<A>(
    data: IDataEngine,
    objectName: string,
    fields: string[] | undefined,
    read: (fields: string[] | undefined) => Promise<A>,
): Promise<A> {
    if (!isStoredMetadataBodyObject(objectName)) return read(fields);
    const projection = storedMetadataBodyProjection(objectName, fields);
    const answer = await read(projection.fields as string[] | undefined);
    const opts = { dropType: projection.addedType };
    const digest = storedHashDigestOf(data);
    if (Array.isArray(answer)) {
        return (await serveStoredMetadataHashColumnRows(
            objectName,
            redactStoredMetadataRows(objectName, answer, opts),
            digest,
        )) as A;
    }
    if (answer !== null && typeof answer === 'object') {
        const [served] = await serveStoredMetadataHashColumnRows(
            objectName,
            redactStoredMetadataRows(objectName, [answer], opts),
            digest,
        );
        return served as A;
    }
    return answer;
}

/**
 * [#22344] The projection `get_record`'s single-row (`findOne`) branch hands
 * the engine: the author's `fields`, with `id` named.
 *
 * That branch answers `output.id` from the row it read, and a later node reads
 * it as `{<node>.id}`. The SQL drivers return exactly the columns a projection
 * names, so the author's `fields` handed over unchanged read a row with no
 * `id` whenever they left it out: `output.id` was `undefined`, with no error.
 * Naming `id` here makes the declared output independent of the author's
 * projection, on every driver and on the stored-metadata family path alike
 * ({@link serveFamilyRead} takes this projection as the node's own).
 *
 * `record` then carries the `id` the engine returned, so `{var.id}` through the
 * node's `outputVariable` agrees with `{<node>.id}`; it is not taken back off,
 * which would be a second projection layer over the engine's answer.
 *
 * Only a non-empty projection is touched: no `fields` is a whole-row read
 * already, an empty list is handed over as written for the engine to refuse
 * (#27008: an empty projection is never read as the whole row), and a
 * projection that names `id` is handed over as written. The `find` branch (`limit > 1`) answers rows only, with no
 * top-level `id`, and does not come through here.
 */
function projectionNamingId(fields: string[] | undefined): string[] | undefined {
    if (!fields || fields.length === 0 || fields.includes('id')) return fields;
    return [...fields, 'id'];
}

/**
 * [#21623] Refuse a node whose filter or sort EVALUATES the stored-metadata
 * family's body or content hash, the way the generic data door refuses the
 * same query.
 *
 * {@link serveFamilyRead} closes the node's serve and copy exits; this closes
 * its evaluate exit. A filter over the stored body column, or over a stored
 * content-hash column, is evaluated against the stored values row by row, so
 * whether a row comes back answers the predicate even though the row itself
 * is served projected: a guessed prefix of withheld credential material, or a
 * guessed hash, returns the row exactly when it is right (the predicate oracle
 * the family's refusals name). A sort over either column answers how the
 * stored values compare, in the order of the projected rows, so it is refused
 * the same way. Under `runAs: 'system'` the engine reads
 * elevated and cannot tell this read from the platform's own internal
 * readers, so the rule is applied here, before the engine is asked.
 *
 * Built only from the door's own functions (`@objectstack/metadata-protocol`),
 * in the door's own order, never a copy:
 *  - the columns the filter reads come from the family's ONE filter-field
 *    collector (`collectStoredMetadataFilterFields`): every key's head and
 *    every cross-field `{ $field }` comparand, at any depth;
 *  - the columns the sort reads are its entries' `field`s;
 *  - the body refusal (`storedMetadataBodyPredicateRefusal`) is asked first,
 *    then the content-hash refusal (`storedMetadataHashEvaluateRefusal`).
 *
 * `query` is the option bag the node hands the engine, so the collector reads
 * exactly the filter the engine would run: the RESOLVED one. An operand
 * envelope evaluates to a value only ({@link resolveNodeFilter} refuses
 * anything else, a `{ $field }` reference among them), so the resolved filter
 * names no column the authored one does not; reading it keeps the collector
 * on what the engine runs. A sort entry's `field` is a literal name, read as
 * authored. The node configs declare no grouping, so none is fed.
 *
 * The answer is a guard refusal ({@link refuseNode}: the metadata is wrong,
 * and re-running it unchanged never succeeds) carrying the door's own error
 * code, read off the door's refusal rather than spelled again. `undefined`
 * outside the family ({@link isStoredMetadataBodyObject}) and for a query that
 * reads neither column.
 */
function storedMetadataQueryRefusal(
    nodeType: string,
    objectName: string,
    query: { where: Record<string, unknown>; orderBy?: ReadonlyArray<{ field: string }> },
    data: IDataEngine | undefined,
): (ReturnType<typeof refuseNode> & { code: string }) | undefined {
    const refuse = (refusal: Error) =>
        ({ ...refuseNode(`${nodeType}: ${refusal.message}`), code: (refusal as Error & { code: string }).code });
    // A filter of ANY object that reaches the family through a reference field
    // evaluates the family's columns on the related read, elevated under
    // `runAs: 'system'` like the node's own. The door's own function, fed the
    // field maps of the engine's registry.
    const relationRefusal = storedMetadataRelationEvaluateRefusal(objectName, query, (name) => declaredFieldsOf(data, name));
    if (relationRefusal) return refuse(relationRefusal);
    if (!isStoredMetadataBodyObject(objectName)) return undefined;
    const filterFields = collectStoredMetadataFilterFields(objectName, query);
    const sortFields = query.orderBy?.map(({ field }) => field);
    const bodyPredicateRefusal = storedMetadataBodyPredicateRefusal(objectName, { filterFields, sortFields });
    if (bodyPredicateRefusal) return refuse(bodyPredicateRefusal);
    const hashEvaluateRefusal = storedMetadataHashEvaluateRefusal(objectName, { filterFields, sortFields });
    if (hashEvaluateRefusal) return refuse(hashEvaluateRefusal);
    return undefined;
}

/** [#21624] What each write node would have done, in its refusal's own words. */
const STORED_METADATA_WRITE_VERB = {
    create_record: 'create a record in',
    update_record: 'update',
    delete_record: 'delete from',
} as const;

/**
 * [#21624] Refuse a WRITE node aimed at the stored-metadata family
 * (`sys_metadata` / `sys_metadata_history`, judged by the family's own
 * predicate, {@link isStoredMetadataBodyObject}).
 *
 * The family has one writer for app-authored work: the metadata protocol,
 * where a change is validated and its provenance recorded (the ruling that
 * refuses a hook body bound to these tables, or a body's direct write to them,
 * applied to its own reason: a flow is app-authored automation too). Under
 * `runAs: 'system'` the engine writes elevated and cannot tell this write from
 * the platform's own internal writers, so the rule is applied here, at the
 * node. ⛔ Not routed through the protocol from inside the node: that would be
 * a second write path into the family.
 *
 * Judged on the object name the engine would be handed, before the node
 * resolves its `filter` or its `fields`, so a refused node answers the same
 * whatever it names: its filter is never evaluated against a family table
 * (the write nodes' evaluate exit) and nothing it would write is computed.
 *
 * The answer is a guard refusal ({@link refuseNode}: the metadata is wrong, and
 * re-running it unchanged never succeeds) carrying the standard catalog's
 * `PERMISSION_DENIED`: the code the data door's in-process write path answers
 * a non-platform principal's write to these tables with in a secured
 * composition, and the code the body-write boundary for the same ruling
 * carries. No code is minted. `undefined` for any other object.
 *
 * Its message names the node, the verb and the table, then ends on the
 * family's ONE prescription, `STORED_METADATA_BODY_PRESCRIPTION`, imported from
 * `@objectstack/spec/kernel`: the sentence `FlowSchema`'s save-time refusal of
 * the same node ends on, so the save and the run tell an author the same thing.
 */
function storedMetadataWriteRefusal(
    nodeType: keyof typeof STORED_METADATA_WRITE_VERB,
    objectName: string,
): (ReturnType<typeof refuseNode> & { code: string }) | undefined {
    if (!isStoredMetadataBodyObject(objectName)) return undefined;
    return {
        ...refuseNode(
            `${nodeType}: refusing to ${STORED_METADATA_WRITE_VERB[nodeType]} '${objectName}': it holds stored `
            + 'metadata, and a flow may not write it directly, so the write was not run. '
            + STORED_METADATA_BODY_PRESCRIPTION,
        ),
        code: StandardErrorCode.enum.PERMISSION_DENIED,
    };
}

/**
 * CRUD built-in nodes — `get_record` / `create_record` / `update_record` /
 * `delete_record`, wired to the runtime data layer (ObjectQL / IDataEngine).
 * Part of the platform baseline, so the core {@link AutomationServicePlugin}
 * seeds them directly (ADR-0018) rather than shipping a separate plugin.
 *
 * Each executor:
 *  1. Parses its config as authored against its contract, then evaluates its
 *     value slots in the running flow's scope — the `create_record` /
 *     `update_record` `fields` map ({@link resolveFieldValues}) and each
 *     operand of the `filter` ({@link resolveNodeFilter}): a CEL value
 *     envelope is evaluated, every other value is a literal, and the `{…}`
 *     template dialect is retired from both (#19939) — a query placeholder in
 *     a filter is the query engine's, handed on.
 *  2. Calls the resolved data engine via `ctx.getService('data')`.
 *  3. Writes the result back to the variable context under `outputVariable`
 *     (or under `<nodeId>.id` / `<nodeId>.records` by default), so downstream
 *     nodes can read fields like `leadRecord.company`.
 *
 * If no data engine is registered, executors degrade to a no-op success so
 * test environments without ObjectQL still complete the flow without errors.
 */
export function registerCrudNodes(engine: AutomationEngine, ctx: PluginContext): void {
        const getData = (): IDataEngine | undefined => {
            let real: IDataEngine | undefined;
            try {
                real = ctx.getService<IDataEngine>('data') ?? ctx.getService<IDataEngine>('objectql');
            } catch {
                real = undefined;
            }
            // [#33661] Inside a dry run (`AutomationEngine.dryRun`) the node
            // reaches the dry run's stand-in: live reads, simulated writes.
            // Outside one this is `undefined` and the node reaches `real`.
            const dry = dryRunDataEngine(real, () => ctx.getService('security')) as IDataEngine | undefined;
            return dry ?? real;
        };

        // ── get_record ────────────────────────────────────────
        engine.registerNodeExecutor({
            type: 'get_record',
            descriptor: defineActionDescriptor({
                type: 'get_record', version: '1.0.0', name: 'Get Records',
                description: 'Query records from an object.',
                icon: 'search', category: 'data', source: 'builtin',
                // Structured designer form (ADR-0018, #3304) — mirrors objectui's
                // hardcoded `get_record` field group. `filter` is a free-form
                // string-keyed map (JSON-Schema `additionalProperties`), which the
                // designer renders with its flat keyValue editor; values stay
                // `true`-permissive because real metadata carries operator objects
                // (e.g. `{"$ne": null}`) alongside CEL value envelopes, query
                // placeholders and literals (#19939: each operand a value slot).
                configSchema: {
                    type: 'object',
                    properties: {
                        objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
                        filter: { type: 'object', additionalProperties: true, title: 'Filter', description: 'Field/value pairs to match (e.g. status → active). Operator values like {"$ne": null} are preserved; each operand is a CEL value envelope evaluated before the query, a query placeholder such as {today}, or a literal.' },
                        // Declared in #4045: the executor has always passed this
                        // straight into find/findOne as the projection, but no
                        // form offered it — authorable only by hand until now.
                        // `minItems: 1` mirrors the contract: an empty
                        // `GetRecordConfigSchema.fields` is refused at every
                        // flow save door (#27166), as `limit` below is.
                        fields: {
                            type: 'array', items: { type: 'string' }, minItems: 1, title: 'Fields',
                            description: 'Field projection — only these fields are read; leave it out to read all. An empty list is refused.',
                        },
                        // `GetRecordConfigSchema.sort`: the query's own sort
                        // entries. No `default` on the direction: an entry
                        // without one is saved so, and the contract reads it as
                        // `asc`. `minItems: 1` mirrors the contract.
                        sort: {
                            type: 'array', minItems: 1, title: 'Sort',
                            description: 'The order the records are read in, applied before the limit; each later row decides the ties before it. Leave it out for no particular order.',
                            items: {
                                type: 'object',
                                properties: {
                                    field: { type: 'string', title: 'Field', xRef: { kind: 'object-field', objectSource: 'objectName' } },
                                    order: { type: 'string', enum: ['asc', 'desc'], title: 'Direction' },
                                },
                                required: ['field'],
                            },
                        },
                        // `minimum: 1` mirrors the contract: `GetRecordConfigSchema.limit`
                        // is a positive integer, refused below 1 at every flow save
                        // door, so the form never offers a value the save refuses.
                        limit: { type: 'integer', minimum: 1, title: 'Limit' },
                        outputVariable: { type: 'string', title: 'Output variable' },
                    },
                    required: ['objectName'],
                },
            }),
            async execute(node, variables, context) {
                // `filters` → `filter` and `object` → `objectName` are handled at
                // load by the ADR-0087 D2 conversion layer ('flow-node-crud-filter-alias',
                // 'flow-node-crud-object-alias'), so the parse sees canonical keys
                // (PD #12 fallbacks retired). Parsed as authored: every typed
                // slot the contract declares beyond strings is read raw by this
                // executor too (`limit` never honored a template), and a flow
                // `{…}` token at a filter operand is refused here (#19939).
                const parsed = parseNodeConfig<GetRecordConfigParsed>('get_record', node.id, GetRecordConfigSchema, node.config);
                if (!parsed.ok) return parsed.refusal;
                const cfg = parsed.config;
                const objectName = cfg.objectName;
                if (!objectName) return refuseNode('get_record: objectName required');

                const filterResult = resolveNodeFilter(
                    engine, cfg.filter, variables, context, 'get_record',
                    'would have read rows the filter was written to exclude',
                );
                if ('error' in filterResult) return refuseNode(filterResult.error);
                const filter = filterResult.filter;
                const fields = cfg.fields;
                const limit = cfg.limit;
                const outputVariable = cfg.outputVariable;

                // The order rides the query itself, so it is applied before
                // `limit` cuts and before `findOne` takes its row. No sort, no
                // key: the engine is handed the query it always was.
                const order = cfg.sort ? { orderBy: cfg.sort } : {};

                // [#21623] A filter or a sort that evaluates the
                // stored-metadata family's body or content hash is refused
                // before the engine is asked, with the data door's own code,
                // under either run identity. It reads the resolved filter and
                // the order, in the slots both engine reads below hand them in.
                const familyRefusal = storedMetadataQueryRefusal('get_record', objectName, { where: filter, ...order }, getData());
                if (familyRefusal) return familyRefusal;

                const data = getData();
                if (!data) {
                    ctx.logger.warn(`[get_record] no data engine; skipping ${objectName}`);
                    return { success: true, output: { records: [], object: objectName }, metrics: { selected: 0 } };
                }

                // #1888 — honor flow.runAs: read under the run's effective identity
                // (system → RLS-bypassing; user → the triggering user).
                const dataCtx = resolveRunDataContext(context);
                // [#21519] A read of the stored-metadata family is served the
                // data door's way under either identity: body projected, hash keyed.
                try {
                    if (limit && limit > 1) {
                        const records = await serveFamilyRead(data, objectName, fields, (projection) =>
                            data.find(objectName, { where: filter, fields: projection, ...order, limit, context: dataCtx }));
                        if (outputVariable) variables.set(outputVariable, records);
                        // #4354 — the `selected` half of the broken-sweep signal:
                        // this is the count that made #4347 diagnosable at all
                        // ("found every stalled deal and nudged nobody").
                        return {
                            success: true,
                            output: { records, object: objectName },
                            metrics: { selected: Array.isArray(records) ? records.length : 0 },
                        };
                    }
                    // [#22344] `output.id` is read off the row, so the
                    // projection the engine is handed names `id`.
                    const record = await serveFamilyRead(data, objectName, projectionNamingId(fields), (projection) =>
                        data.findOne(objectName, { where: filter, fields: projection, ...order, context: dataCtx }));
                    if (outputVariable) variables.set(outputVariable, record);
                    return {
                        success: true,
                        output: { record, id: record?.id, object: objectName },
                        metrics: { selected: record ? 1 : 0 },
                    };
                } catch (err) {
                    // [#24914, ruling B′] The refusal the read met rides out
                    // structurally beside the unchanged `error` text — see
                    // `refusalCarriedBy` (`../inner-refusal.ts`).
                    return {
                        success: false,
                        error: `get_record(${objectName}) failed: ${(err as Error).message}`,
                        ...refusalCarriedBy(err),
                    };
                }
            },
        });

        // ── create_record ─────────────────────────────────────
        engine.registerNodeExecutor({
            type: 'create_record',
            descriptor: defineActionDescriptor({
                type: 'create_record', version: '1.0.0', name: 'Create Record',
                description: 'Insert a new record into an object.',
                icon: 'plus-circle', category: 'data', source: 'builtin',
                // Designer form (ADR-0018, #3304) — see get_record for the
                // keyValue-map rationale.
                configSchema: {
                    type: 'object',
                    properties: {
                        objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
                        // The slot a `map` iterates, declared the way `map` declares it:
                        // the marker rides here, ⛔ not on the contract, so one channel
                        // declares it.
                        collection: { title: 'Create one per item of', description: 'Leave it out to create one record. With a list, one record is created per item, at most 10,000: a CEL value envelope evaluated to a list in the run\'s scope (e.g. { dialect: \'cel\', source: \'people\' }), or an inline array of the items.', xExpression: 'value' },
                        // No `default` in the form: a name without a list is refused at save.
                        iteratorVariable: { type: 'string', title: 'Item variable', description: 'With a list: variable holding the current item while the field values are computed (item when left out).' },
                        indexVariable: { type: 'string', title: 'Index variable', description: 'With a list: optional variable holding the current zero-based index while the field values are computed.' },
                        fields: { type: 'object', additionalProperties: true, title: 'Field values', description: 'Field values to write on the new record. With a list, computed once per item.' },
                        outputVariable: { type: 'string', title: 'Output variable', description: 'Holds the created record, or with a list { total, created, refused, ids, refusals }.' },
                    },
                    required: ['objectName'],
                },
            }),
            async execute(node, variables, context) {
                const parsed = parseNodeConfig<CreateRecordConfigParsed>('create_record', node.id, CreateRecordConfigSchema, node.config);
                if (!parsed.ok) return parsed.refusal;
                const cfg = parsed.config;
                const objectName = cfg.objectName;
                if (!objectName) return refuseNode('create_record: objectName required');
                // [#21624] A stored-metadata family target is refused before
                // anything is resolved or written, under either run identity.
                const familyRefusal = storedMetadataWriteRefusal('create_record', objectName);
                if (familyRefusal) return familyRefusal;

                // One record per item of a list. Told by the key's presence, so
                // every reader of a saved flow knows which result the node answers.
                if (cfg.collection !== undefined) {
                    let locale: Promise<string | undefined> | undefined;
                    const readLocale = () => (locale ??= engine.organizationLocale(context));
                    const data = getData();
                    return createRecordList(node, { ...cfg, objectName }, variables, context, {
                        engine,
                        logger: ctx.logger,
                        data,
                        security: () => { try { return ctx.getService('security'); } catch { return undefined; } },
                        dataContext: () => resolveRunDataContext(context),
                        resolveFields: (scope) => resolveFieldValues(engine, node, 'create_record', cfg.fields, scope, context, readLocale),
                        stamp: (fields, dataCtx) => stampSystemInsertOwner(fields, dataCtx, data, objectName),
                        droppedFieldsWarning: (event) => droppedFieldsWarning('create_record', event),
                    });
                }

                // #19938 / #11182 ruling D — a CEL value envelope in `fields.*` is
                // evaluated; every other value is a literal (#19939 retired the
                // `{…}` dialect there — `parseNodeConfig` above refused it).
                const resolvedFields = await resolveFieldValues(engine, node, 'create_record', cfg.fields, variables, context);
                if ('error' in resolvedFields) return { success: false, error: resolvedFields.error };
                const fields = resolvedFields.fields;
                const outputVariable = cfg.outputVariable;

                const data = getData();
                if (!data) {
                    ctx.logger.warn(`[create_record] no data engine; skipping ${objectName}`);
                    const mockId = `mock-${objectName}-${Date.now()}`;
                    if (outputVariable) variables.set(outputVariable, { id: mockId });
                    // `acted: 0` — the mock id is a placeholder for downstream
                    // templates, not a row. A summary that counted it would
                    // report writes that never happened (#4354).
                    return { success: true, output: { id: mockId, object: objectName }, metrics: { acted: 0 } };
                }

                // #1888 — honor flow.runAs (system → RLS-bypassing; user → trigger user).
                // #5494 — a BORN row must not escape the platform stamps. The run
                // context now carries the trigger's user + org even under system
                // elevation (so the audit hook stamps `created_by` and the driver's
                // tenant machinery fills `organization_id`, exactly like a user-path
                // insert); the ownership anchor has no such engine-side channel for
                // system writes — the security middleware that stamps it
                // short-circuits on `isSystem` — so the writer fills it here.
                // Fill-only — flow-authored `fields` win. Policy + rationale live
                // beside `resolveRunDataContext` in runtime-identity.ts.
                const dataCtx = resolveRunDataContext(context);
                stampSystemInsertOwner(fields, dataCtx, data, objectName);
                try {
                    // #3407 — symmetric with update_record, and LIVE since
                    // #14147. It was wired in #3407 against an insert path that
                    // stripped nothing (INSERT was readonly-exempt; FLS write
                    // denial throws), i.e. for a signal it could not then
                    // receive — the maintainer ruling of 2026-09-03 put the
                    // static-`readonly` strip inside `engine.insert` under an
                    // `isSystem` gate, so a flow WITHOUT `runAs: 'system'` that
                    // seeds a readonly column now lands here: `output.dropped-
                    // Fields` plus a node warning, instead of a clean success
                    // over a column that never landed. Driven end to end in
                    // `create-record-readonly-drop.test.ts`.
                    const dropped: DroppedFieldsEvent[] = [];
                    let created: unknown;
                    try {
                        created = await data.insert(objectName, fields, {
                            context: dataCtx,
                            onFieldsDropped: (e: DroppedFieldsEvent) => { dropped.push(e); },
                        });
                    } catch (e) {
                        // [#28861] A landed insert under a failing roll-up is this node's success.
                        created = landedWriteResult(e, 'create_record', objectName, ctx.logger);
                    }
                    const createdRecord = Array.isArray(created) ? created[0] : created;
                    const insertedId =
                        createdRecord && typeof createdRecord === 'object'
                            ? (createdRecord as Record<string, unknown>).id
                            : createdRecord;
                    if (outputVariable) {
                        // #1873 — expose the created RECORD so later nodes can reference
                        // `{var.id}` (and other fields), not just the bare id string. When the
                        // driver returns a bare id, wrap it as `{ id }` so `{var.id}` still works.
                        variables.set(
                            outputVariable,
                            createdRecord && typeof createdRecord === 'object' ? createdRecord : { id: insertedId },
                        );
                    }
                    const droppedFields = dropped.flatMap((e) => e.fields);
                    return {
                        success: true,
                        output: {
                            id: insertedId,
                            record: createdRecord,
                            object: objectName,
                            ...(droppedFields.length > 0 ? { droppedFields } : {}),
                        },
                        ...(dropped.length > 0
                            ? {
                                warnings: dropped.map((e) => droppedFieldsWarning('create_record', e)),
                                // #32861 — the events themselves, for the run's answer.
                                droppedFields: dropped,
                            }
                            : {}),
                        metrics: { acted: 1 },
                    };
                } catch (err) {
                    // Commit c5a7448d5 — `engine.insert` (#14095) raises `DuplicateRecordError`
                    // for a unique-constraint violation, carrying the ADR-0112
                    // `code: 'DUPLICATE_RECORD'` this executor used to throw away by
                    // folding every failure into one opaque string. Surfacing it here
                    // (beside the existing `errorClass`) is what lets a `try_catch`
                    // catch region or a `fault` edge handler branch on `{$error.code}`
                    // — "the row is already there" vs. "the store is down" vs. any
                    // other reason — instead of only ever seeing "create_record(...)
                    // failed: <message>".
                    //
                    // Reading the classified `code` off the thrown value — never
                    // importing `@objectstack/objectql`'s `DuplicateRecordError`
                    // CLASS — is deliberate, not a shortcut: this executor runs against
                    // ANY `IDataEngine`, not a concrete engine. The class's own header
                    // prescribes exactly this shape anyway ("branch on `code ===
                    // 'DUPLICATE_RECORD'` … rather than a dialect's code or message, so
                    // the handling survives a change of store") — `code` IS the
                    // envelope's public contract, and `StandardErrorCode` is the
                    // platform-wide vocabulary it is drawn from (already a real
                    // dependency here via `@objectstack/spec`).
                    //
                    // Deliberately narrow to THIS verb: `update_record` / `delete_record`
                    // collapse identically; `engine.update` gained the same `DUPLICATE_RECORD`
                    // envelope for a unique violation (commit 9d7f7259f), but those node results
                    // are untouched here — this repair was scoped to `create_record` alone.
                    const rawCode =
                        err && typeof err === 'object' && 'code' in err
                            ? (err as { code?: unknown }).code
                            : undefined;
                    const code = rawCode === StandardErrorCode.enum.DUPLICATE_RECORD ? rawCode : undefined;
                    return {
                        success: false,
                        error: `create_record(${objectName}) failed: ${(err as Error).message}`,
                        ...(code ? { code } : {}),
                        // [#24914, ruling B′] …and the refusal itself, for the
                        // run's CALLER: `{ code, message }` in the wire spelling
                        // (`UNIQUE_VIOLATION` for the duplicate above, whose
                        // in-flow `code` stays `DUPLICATE_RECORD`) plus the
                        // producer-marked `userMessage`. See `refusalCarriedBy`.
                        ...refusalCarriedBy(err),
                    };
                }
            },
        });

        // ── update_record ─────────────────────────────────────
        engine.registerNodeExecutor({
            type: 'update_record',
            descriptor: defineActionDescriptor({
                type: 'update_record', version: '1.0.0', name: 'Update Records',
                description: 'Update records matching a filter.',
                icon: 'edit', category: 'data', source: 'builtin',
                // Designer form (ADR-0018, #3304) — see get_record for the
                // keyValue-map rationale.
                configSchema: {
                    type: 'object',
                    properties: {
                        objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
                        filter: { type: 'object', additionalProperties: true, title: 'Filter', description: 'Field/value pairs identifying the record(s) to update. Each operand is a CEL value envelope evaluated before the query, a query placeholder such as {current_user_id}, or a literal.' },
                        fields: { type: 'object', additionalProperties: true, title: 'Field values', description: 'Field values to write.' },
                        // #5393 — the author's bulk DECLARATION. Off (default)
                        // the engine accepts only a write that names one row by
                        // scalar id; a predicate update is refused rather than
                        // silently narrowed or silently widened.
                        multi: {
                            type: 'boolean', title: 'Update every matching record',
                            description: 'Declare bulk intent: update EVERY record the filter matches. Off (default) means the filter must name one record by id — a predicate update without this is refused by the data engine.',
                        },
                    },
                    required: ['objectName'],
                },
            }),
            async execute(node, variables, context) {
                const parsed = parseNodeConfig<UpdateRecordConfigParsed>('update_record', node.id, UpdateRecordConfigSchema, node.config);
                if (!parsed.ok) return parsed.refusal;
                const cfg = parsed.config;
                const objectName = cfg.objectName;
                if (!objectName) return refuseNode('update_record: objectName required');
                // [#21624] Before the filter is resolved, so a family target's
                // filter is never evaluated, under either run identity.
                const familyRefusal = storedMetadataWriteRefusal('update_record', objectName);
                if (familyRefusal) return familyRefusal;

                // `filters` → `filter` converted at load (ADR-0087 D2); read canonical.
                const filterResult = resolveNodeFilter(
                    engine, cfg.filter, variables, context, 'update_record',
                    'would have matched — and overwritten — rows the filter was written to exclude',
                );
                if ('error' in filterResult) return refuseNode(filterResult.error);
                const filter = filterResult.filter;
                // Which rows a write matches answers its filter as a read does:
                // a condition that evaluates a family column through a
                // reference field is refused before the engine is asked.
                const relationRefusal = storedMetadataQueryRefusal('update_record', objectName, { where: filter }, getData());
                if (relationRefusal) return relationRefusal;
                // `fields` is the single canonical write-map key — no alias (the wrong key
                // `fieldValues` is corrected at the authoring source + rejected by graph-lint).
                // #19938 / #11182 ruling D — a CEL value envelope in `fields.*` is
                // evaluated; every other value is a literal (#19939 retired the
                // `{…}` dialect there — `parseNodeConfig` above refused it).
                const resolvedFields = await resolveFieldValues(engine, node, 'update_record', cfg.fields, variables, context);
                if ('error' in resolvedFields) return { success: false, error: resolvedFields.error };
                const fields = resolvedFields.fields;

                const data = getData();
                if (!data) {
                    ctx.logger.warn(`[update_record] no data engine; skipping ${objectName}`);
                    return { success: true, metrics: { acted: 0 } };
                }

                // #1888 — honor flow.runAs (system → RLS-bypassing; user → trigger user).
                const dataCtx = resolveRunDataContext(context);
                try {
                    // #3407 — collect the data layer's silently-stripped write
                    // fields (readonly / readonlyWhen). The strip is LEGAL — the
                    // update still succeeds — but the step must say which
                    // requested fields never landed instead of reporting a clean
                    // success while the DB truth stayed unchanged.
                    const dropped: DroppedFieldsEvent[] = [];
                    let result: unknown;
                    try {
                        result = await data.update(objectName, fields, {
                            where: filter,
                            // #5393 — the author's declared bulk intent, forwarded
                            // to the engine's own word for it. Stated on EVERY call
                            // rather than spread in when true: `multi: false` is the
                            // half of the contract that makes the engine refuse a
                            // predicate update, and a reader of this call should see
                            // which half was asked for without inferring it from an
                            // absent key.
                            multi: cfg.multi === true,
                            context: dataCtx,
                            onFieldsDropped: (e: DroppedFieldsEvent) => { dropped.push(e); },
                        });
                    } catch (e) {
                        // [#28861] A landed update under a failing roll-up is this node's success.
                        result = landedWriteResult(e, 'update_record', objectName, ctx.logger);
                    }
                    const droppedFields = dropped.flatMap((e) => e.fields);
                    return {
                        success: true,
                        output: {
                            result,
                            object: objectName,
                            // Structured list for downstream nodes ({<nodeId>.droppedFields}).
                            ...(droppedFields.length > 0 ? { droppedFields } : {}),
                        },
                        ...(dropped.length > 0
                            ? {
                                warnings: dropped.map((e) => droppedFieldsWarning('update_record', e)),
                                // #32861 — the events themselves, for the run's answer.
                                droppedFields: dropped,
                            }
                            : {}),
                        metrics: { acted: writtenRowCount(result) },
                    };
                } catch (err) {
                    // [#24914, ruling B′] As `create_record`'s arm: the refusal
                    // rides out structurally beside the unchanged `error` text.
                    return {
                        success: false,
                        error: `update_record(${objectName}) failed: ${(err as Error).message}`,
                        ...refusalCarriedBy(err),
                    };
                }
            },
        });

        // ── delete_record ─────────────────────────────────────
        engine.registerNodeExecutor({
            type: 'delete_record',
            descriptor: defineActionDescriptor({
                type: 'delete_record', version: '1.0.0', name: 'Delete Records',
                description: 'Delete records matching a filter.',
                icon: 'trash', category: 'data', source: 'builtin',
                // Designer form (ADR-0018, #3304) — see get_record for the
                // keyValue-map rationale.
                configSchema: {
                    type: 'object',
                    properties: {
                        objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
                        filter: { type: 'object', additionalProperties: true, title: 'Filter', description: 'Field/value pairs identifying the record(s) to delete. Each operand is a CEL value envelope evaluated before the query, a query placeholder such as {current_user_id}, or a literal.' },
                        // #5393 — see update_record. Highest-stakes declaration
                        // the flow language has: without it a predicate delete
                        // is refused by the engine, with it every matched row
                        // goes, and `multi` + no filter is the whole object.
                        multi: {
                            type: 'boolean', title: 'Delete every matching record',
                            description: 'Declare bulk intent: delete EVERY record the filter matches. Off (default) means the filter must name one record by id — a predicate delete without this is refused by the data engine.',
                        },
                    },
                    required: ['objectName'],
                },
            }),
            async execute(node, variables, context) {
                const parsed = parseNodeConfig<DeleteRecordConfigParsed>('delete_record', node.id, DeleteRecordConfigSchema, node.config);
                if (!parsed.ok) return parsed.refusal;
                const cfg = parsed.config;
                const objectName = cfg.objectName;
                if (!objectName) return refuseNode('delete_record: objectName required');
                // [#21624] Before the filter is resolved, so a family target's
                // filter is never evaluated, under either run identity.
                const familyRefusal = storedMetadataWriteRefusal('delete_record', objectName);
                if (familyRefusal) return familyRefusal;

                // `filters` → `filter` converted at load (ADR-0087 D2); read canonical.
                // The highest-stakes of the three: an erased condition here is the
                // difference between deleting one row and emptying the object.
                const filterResult = resolveNodeFilter(
                    engine, cfg.filter, variables, context, 'delete_record',
                    'would have matched every remaining row and deleted it',
                );
                if ('error' in filterResult) return refuseNode(filterResult.error);
                const filter = filterResult.filter;
                // As on `update_record`: the rows a delete matches answer its filter.
                const relationRefusal = storedMetadataQueryRefusal('delete_record', objectName, { where: filter }, getData());
                if (relationRefusal) return relationRefusal;

                const data = getData();
                if (!data) return { success: true, metrics: { acted: 0 } };

                // #1888 — honor flow.runAs (system → RLS-bypassing; user → trigger user).
                const dataCtx = resolveRunDataContext(context);
                try {
                    // #5393 — `multi` is the author's declaration, forwarded to
                    // the engine's own word for it (see update_record above).
                    let result: unknown;
                    try {
                        result = await data.delete(objectName, { where: filter, multi: cfg.multi === true, context: dataCtx });
                    } catch (e) {
                        // [#28861] A landed delete under a failing roll-up is this node's success.
                        result = landedWriteResult(e, 'delete_record', objectName, ctx.logger);
                    }
                    return {
                        success: true,
                        output: { result, object: objectName },
                        metrics: { acted: writtenRowCount(result) },
                    };
                } catch (err) {
                    // [#24914, ruling B′] As `create_record`'s arm: the refusal
                    // rides out structurally beside the unchanged `error` text.
                    return {
                        success: false,
                        error: `delete_record(${objectName}) failed: ${(err as Error).message}`,
                        ...refusalCarriedBy(err),
                    };
                }
            },
        });

        ctx.logger.info('[CRUD Nodes] 4 built-in node executors registered (data-backed)');
}
