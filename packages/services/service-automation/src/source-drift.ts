// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D6] Drift: a pull judges the source fields its `fieldMapping`
 * reads before it writes, and one that is gone refuses the whole pull
 * (`source_column_missing`). Without it the pull succeeds and every copy keeps
 * the old value of the missing column: the engine answers a declared field
 * whose column is gone as `null`, and a connector record simply lacks the key.
 *
 * | source                                         | judged against                              | on              |
 * |:-----------------------------------------------|:--------------------------------------------|:----------------|
 * | `datasourceSource`                             | the remote table ({@link DatasourceDriftJudge}) | every pull that reads a row |
 * | an `openapi` connector's declared response     | {@link declaredRecordFields}                | every pull      |
 * | any other connector response                   | the records themselves ({@link UnseenFields}) | full pulls only |
 *
 * The first two judge the field `deletedField` names with the mapped ones
 * (ADR-0153 D3): gone, it reads as "not deleted" on every row, and the pull
 * would clear the marks. The records alone cannot judge it, because many sources
 * send the flag on deleted records only: such a run says that no record carried
 * the field (`./sync-delete-mark.ts`).
 *
 * What the pull could not judge it says: the run record's `drift` reads
 * `unjudged, …` with the reason ({@link SyncDriftNote}).
 */

import { importMappingEntrySources, type MappingArtifactLike } from '@objectstack/core';
import type { IntrospectedSchema, IntrospectedTable, Logger } from '@objectstack/spec/contracts';
import { isVirtualSearchField } from '@objectstack/spec/data';
import type { SyncReadPath, SyncWindowQuery } from './datasource-window-read.js';
import type { ConnectorPullRefusalReason } from './pull-refusal.js';

type Rec = Record<string, unknown>;
type Where = SyncWindowQuery['where'];
type Refuse = (code: string, status: number, reason: ConnectorPullRefusalReason, message: string) => never;

const isPlainObject = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What a pull that ended says about drift on its run record (`sys_sync_run.drift`). */
export type SyncDriftNote =
    | 'judged'
    | 'unjudged, incremental pull'
    | 'unjudged, no rows read'
    | 'unjudged, columns not readable';

/** The source fields the mapping reads, each with the target fields it is copied onto. */
export function mappedSourceFields(artifact: MappingArtifactLike): Map<string, string[]> {
    const fields = new Map<string, string[]>();
    for (const entry of artifact.fieldMapping) {
        const targets = Array.isArray(entry.target) ? entry.target : [entry.target];
        for (const source of importMappingEntrySources(entry)) {
            fields.set(source, [...new Set([...(fields.get(source) ?? []), ...targets])]);
        }
    }
    return fields;
}

/** `'amount' (copied onto 'total')`, for each of `names`; the one that is `deletedField` says so. */
function namedFields(names: Iterable<string>, fields: ReadonlyMap<string, string[]>, deletedField?: string): string {
    return [...names].map((name) => {
        const targets = fields.get(name) ?? [];
        const uses = [
            ...(targets.length > 0 ? [`copied onto ${targets.map((t) => `'${t}'`).join(', ')}`] : []),
            ...(name === deletedField ? ['the deletedField'] : []),
        ];
        return `'${name}' (${uses.join(', and ')})`;
    }).join(', ');
}

const NOTHING_WRITTEN = 'Nothing was written and the read position did not move.';

/** What a pull that went on without `missing` would have done: to the copied values, or to the delete marks alone. */
function harmOf(missing: readonly string[], fields: ReadonlyMap<string, string[]>): string {
    return (missing.some((field) => fields.has(field))
        ? 'A pull that went on would report success while every copied row kept its old value.'
        : 'A pull that went on would show every row the source deleted as live again.') + ` ${NOTHING_WRITTEN}`;
}

/** The ways out other than restoring the field: `mapped` for a mapped one, and the `deletedField`'s own. */
function waysOut(missing: readonly string[], fields: ReadonlyMap<string, string[]>, deletedField: string | undefined, mapped: string): string {
    return [
        ...(missing.some((field) => fields.has(field)) ? [mapped] : []),
        ...(deletedField !== undefined && missing.includes(deletedField) ? ["name another deletedField or declare deletePolicy: 'ignore'"] : []),
    ].join('; ');
}

// ── the connector source ────────────────────────────────────────────────────

/** Keywords that let a record carry, or take its fields from, something `properties` does not list. */
const OPEN_SHAPE_KEYWORDS = ['$ref', '$dynamicRef', '$recursiveRef', 'allOf', 'anyOf', 'oneOf', 'patternProperties', 'if'];

/** A schema whose fields can be read off its `properties` alone. */
function closedProperties(schema: unknown): Rec | undefined {
    if (!isPlainObject(schema) || OPEN_SHAPE_KEYWORDS.some((k) => schema[k] !== undefined)) return undefined;
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) return undefined;
    return isPlainObject(schema.properties) ? schema.properties : undefined;
}

/**
 * The fields the read operation's declared response gives each record at
 * `recordsPath`, or `undefined` when the document does not say: it declares no
 * response schema, or the way to the records or the record itself is open
 * (`$ref` left unresolved, a composition, `additionalProperties`).
 * `recordsPath` walks the action's result, whose `body` is the response body
 * `outputSchema` describes.
 */
export function declaredRecordFields(outputSchema: unknown, recordsPath: string): ReadonlySet<string> | undefined {
    const [head, ...rest] = recordsPath.split('.');
    if (head !== 'body') return undefined;
    let at: unknown = outputSchema;
    for (const segment of rest) {
        const properties = closedProperties(at);
        if (!properties || !Object.prototype.hasOwnProperty.call(properties, segment)) return undefined;
        at = properties[segment];
    }
    if (!isPlainObject(at) || OPEN_SHAPE_KEYWORDS.some((k) => at[k] !== undefined)) return undefined;
    const record = closedProperties(at.items);
    const names = record ? Object.keys(record) : [];
    return names.length > 0 ? new Set(names) : undefined;
}

/**
 * The mapped source fields no record read so far has carried. A key a record
 * holds with a `null` value is carried: the source still sends it.
 */
export class UnseenFields {
    private readonly unseen: Set<string>;

    constructor(fields: Iterable<string>) {
        this.unseen = new Set(fields);
    }

    get names(): string[] {
        return [...this.unseen];
    }

    /** Read one page's records; answers whether every field has now been seen. */
    see(records: readonly Rec[]): boolean {
        for (const record of records) {
            if (this.unseen.size === 0) return true;
            for (const field of this.unseen) if (Object.prototype.hasOwnProperty.call(record, field)) this.unseen.delete(field);
        }
        return this.unseen.size === 0;
    }
}

const LITERAL_NAMES = ' A source name is one key of the record, never a path into it.';

/**
 * The refusal of a connector pull whose `missing` source fields are gone.
 * `seen` says what they are missing from, `restore` how they come back.
 */
export function connectorColumnMissing(
    mapping: string, missing: readonly string[], fields: ReadonlyMap<string, string[]>, seen: string, restore: string, deletedField?: string,
): string {
    return `Mapping "${mapping}": source_column_missing — ${seen} ${namedFields(missing, fields, deletedField)}. ${harmOf(missing, fields)} ${restore}, `
        + `or ${waysOut(missing, fields, deletedField, 'change fieldMapping: name the field that replaced it, or remove the entry')}.`
        + (missing.some((name) => name.includes('.')) ? LITERAL_NAMES : '');
}

// ── the datasource source ───────────────────────────────────────────────────

export interface DatasourceDriftInit {
    mapping: string;
    /** `datasourceSource.object`, and its definition. */
    object: string;
    source: Rec;
    external: Rec;
    datasource: string;
    readPath: SyncReadPath;
    /** {@link mappedSourceFields}. */
    fields: ReadonlyMap<string, string[]>;
    /** The field the pull reads deletes from, under `deletePolicy: 'mark'`. */
    deletedField?: string;
    /** Read at most one row of the source under the pull's organization predicate. */
    readOne(where: Where | undefined): Promise<Rec[]>;
    /** The driver's live introspection of the datasource; absent when nothing serves it. */
    introspect: ((datasource: string) => Promise<IntrospectedSchema>) | undefined;
    logger: Logger;
    refuse: Refuse;
}

type Presence = 'present' | 'missing' | 'unknown';

/**
 * Judges a datasource pull's mapped columns, and the one `deletedField` names,
 * once, on the first rows it read and before they are written.
 *
 * A column with a value on any of those rows is there. One empty on all of
 * them is asked about, because the engine answers a declared field whose
 * column is gone as `null` too:
 *
 * - **Built-in driver:** the first row is read again with a predicate on the
 *   empty columns. The driver recovers a projection or a sort that names a
 *   missing column, never a predicate, so the read answers when they are all
 *   there (views included) and fails `INVALID_FILTER` when one is not. A
 *   column that failed while the same read without the predicate succeeds is
 *   gone. The driver's introspection is asked only then, once: it stops the
 *   refusal when it lists the column, and names one that differs only by
 *   letter case. It cannot be the condition for refusing: it lists no views,
 *   and fails for a whole PostgreSQL database that holds a table whose name
 *   has an upper-case letter (#42872).
 * - **Plugin driver behind the engine's floor:** the engine may apply the
 *   predicate itself, so the read proves nothing. The driver's introspection
 *   is asked, once per run.
 *
 * What neither can answer leaves the run `unjudged`, with one warning.
 */
export class DatasourceDriftJudge {
    note: SyncDriftNote = 'unjudged, no rows read';
    /** Whether the first rows, or a read, showed that the source has the `deletedField` column. */
    hasDeletedField = false;
    private done = false;
    private readonly remoteOf = new Map<string, string>();
    /** The remote table as the binding names it, with its schema when the binding gives one. */
    private readonly remoteTable: string;

    constructor(private readonly init: DatasourceDriftInit) {
        // `columnMap` is remote column → field.
        const columnMap = isPlainObject(init.external.columnMap) ? init.external.columnMap : {};
        for (const [remote, field] of Object.entries(columnMap)) if (typeof field === 'string') this.remoteOf.set(field, remote);
        const { remoteName, remoteSchema } = init.external;
        const table = typeof remoteName === 'string' && remoteName ? remoteName : init.object;
        this.remoteTable = typeof remoteSchema === 'string' && remoteSchema ? `${remoteSchema}.${table}` : table;
    }

    /** Judge on the first rows read; every later call answers at once. */
    async judge(rows: readonly Rec[]): Promise<void> {
        if (this.done || rows.length === 0) return;
        this.done = true;
        const { fields, deletedField } = this.init;
        const judged = new Set([...fields.keys(), ...(deletedField === undefined ? [] : [deletedField])]);
        const empty = [...judged].filter((f) => rows.every((row) => row[f] === null || row[f] === undefined));
        this.hasDeletedField = deletedField !== undefined && !empty.includes(deletedField);
        const id = rows[0].id;
        await this.settle(empty, id === null || id === undefined ? undefined : { id } as Where);
    }

    /**
     * A read failed before any row was judged: when it failed on `field`'s
     * column, refuse it by name. Any other failure is the caller's to rethrow.
     */
    async judgeFailedRead(error: unknown, field: string): Promise<void> {
        if (this.done || this.init.readPath !== 'builtin' || !isInvalidFilter(error)) return;
        this.done = true;
        await this.settle([field], undefined);
    }

    private async settle(empty: readonly string[], row: Where | undefined): Promise<void> {
        const verdicts = empty.length === 0 ? new Map<string, Presence>()
            : this.init.readPath === 'builtin' ? await this.probe(empty, row) : new Map(empty.map((f) => [f, 'unknown' as Presence]));
        let toList = [...verdicts].filter(([, v]) => v !== 'present').map(([f]) => f);
        // A formula has no column of its own: neither read says anything of it.
        toList = toList.filter((f) => !this.isVirtual(f));
        const listed = toList.length > 0 ? await this.listedColumns() : undefined;
        if (listed) {
            for (const field of toList) {
                if (listed.has(this.remote(field))) verdicts.set(field, this.init.readPath === 'floored' && this.isDeclared(field) ? 'present' : 'unknown');
                else verdicts.set(field, 'missing');
            }
        }
        const missing = [...verdicts].filter(([, v]) => v === 'missing').map(([f]) => f);
        if (missing.length > 0) {
            this.init.refuse('INTEGRATION_ERROR', 502, 'source_column_missing', this.sentence(missing, listed));
        }
        const { deletedField } = this.init;
        if (deletedField !== undefined && verdicts.get(deletedField) === 'present') this.hasDeletedField = true;
        const unknown = [...verdicts].filter(([, v]) => v === 'unknown').map(([f]) => f);
        this.note = unknown.length > 0 ? 'unjudged, columns not readable' : 'judged';
        if (unknown.length > 0) {
            this.init.logger.warn(
                `[Automation] datasource pull: mapping "${this.init.mapping}" cannot tell whether the source still has `
                + `${namedFields(unknown, this.init.fields, deletedField)}: every row read so far has no value there, and `
                + `neither a read nor the introspection of datasource '${this.init.datasource}' settled it. The pull goes on; if the column is gone, `
                + `the copied rows keep their old values${deletedField !== undefined && unknown.includes(deletedField)
                    ? ', and every row the source deleted reads as live again' : ''}. Check the columns of '${this.remoteTable}'.`,
            );
        }
    }

    /** The built-in path: which of `empty` a predicate can still name. */
    private async probe(empty: readonly string[], row: Where | undefined): Promise<Map<string, Presence>> {
        // Only a declared, stored field reaches the driver: the engine and the
        // data door refuse a predicate on any other with the same code, and
        // that refusal says nothing about the remote table.
        const asked = empty.filter((f) => this.isDeclared(f) && !this.isVirtual(f));
        const verdicts = new Map<string, Presence>(empty.map((f) => [f, 'unknown']));
        if (asked.length === 0) return verdicts;
        const all = await this.answers(asked, row);
        if (all === true) for (const f of asked) verdicts.set(f, 'present');
        // The same read with no predicate on them: what fails with it is not a missing column's doing.
        if (all !== false || await this.answers([], row) !== true) return verdicts;
        for (const f of asked) {
            const one = asked.length === 1 ? all : await this.answers([f], row);
            verdicts.set(f, one === true ? 'present' : one === false ? 'missing' : 'unknown');
        }
        return verdicts;
    }

    /** Read one row with `$null` asked of each field: `true` when it answers, `false` when it is refused `INVALID_FILTER`. */
    private async answers(fields: readonly string[], row: Where | undefined): Promise<boolean | undefined> {
        const parts = [...(row ? [row] : []), ...fields.map((f) => ({ [f]: { $null: true } }) as Where)];
        try {
            await this.init.readOne(parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : { $and: parts } as Where);
            return true;
        } catch (error) {
            return isInvalidFilter(error) ? false : undefined;
        }
    }

    /** The columns the driver's introspection lists for the remote table, or `undefined` when it cannot say. */
    private async listedColumns(): Promise<ReadonlySet<string> | undefined> {
        if (!this.init.introspect) return undefined;
        let schema: IntrospectedSchema;
        try {
            schema = await this.init.introspect(this.init.datasource);
        } catch {
            return undefined;
        }
        const columns = sourceTable(Object.values(schema?.tables ?? {}), this.remoteTable)?.columns.map((c) => c.name) ?? [];
        return columns.length > 0 ? new Set(columns) : undefined;
    }

    private sentence(missing: readonly string[], listed: ReadonlySet<string> | undefined): string {
        const { mapping, object, datasource, fields, deletedField } = this.init;
        const columns = missing.map((field) => {
            const remote = this.remote(field);
            const variant = [...listed ?? []].find((c) => c !== remote && c.toLowerCase() === remote.toLowerCase());
            return `'${remote}', read as ${namedFields([field], fields, deletedField)}`
                + (variant ? `; the table has '${variant}', which differs only by letter case` : '');
        });
        return `Mapping "${mapping}": source_column_missing — '${this.remoteTable}' on datasource '${datasource}' has no column `
            + `${columns.join(', and no column ')}. ${harmOf(missing, fields)} Restore the column, or name the one that replaced it in `
            + `external.columnMap of '${object}'; if it is no longer needed, `
            + `${waysOut(missing, fields, deletedField, 'remove its fieldMapping entry')}.`;
    }

    private remote(field: string): string {
        return this.remoteOf.get(field) ?? field;
    }

    private definition(field: string): Rec | undefined {
        const { fields } = this.init.source;
        const found = Array.isArray(fields) ? fields.find((f) => isPlainObject(f) && f.name === field)
            : isPlainObject(fields) ? fields[field] : undefined;
        return isPlainObject(found) ? found : undefined;
    }

    private isDeclared(field: string): boolean {
        return field === 'id' || this.definition(field) !== undefined;
    }

    private isVirtual(field: string): boolean {
        return isVirtualSearchField(this.definition(field) as never);
    }
}

/**
 * The one listed table that is the source's, or `undefined` when the listing
 * cannot say. A table listed under the binding's own name is it. Otherwise one
 * that adds a qualifier the binding leaves out is, when no other table fits.
 * A table of the same name in another schema never is, and one listed without
 * the schema the binding names may be any schema's, so it settles nothing.
 */
function sourceTable(tables: readonly IntrospectedTable[], bound: string): IntrospectedTable | undefined {
    const exact = tables.filter((t) => t.name === bound);
    if (exact.length > 0) return exact.length === 1 ? exact[0] : undefined;
    const fits = tables.filter((t) => t.name.endsWith(`.${bound}`) || bound.endsWith(`.${t.name}`));
    return fits.length === 1 && fits[0].name.length > bound.length ? fits[0] : undefined;
}

function isInvalidFilter(error: unknown): boolean {
    return (error as { code?: unknown } | null | undefined)?.code === 'INVALID_FILTER';
}
