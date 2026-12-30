// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153] One test read of a connector source
 * (`IAutomationService.trialConnectorSource`), asked before a mapping's
 * `connectorSource` is saved. A block written by hand can go wrong without an
 * error: a paged list with no `paging` copies its first page and says
 * `completed`, with a warning in the log only, and a change parameter the
 * source does not know reads everything every time. So the first page is read,
 * and the way to the second is not guessed but tried. So is the start: a pull
 * asks for page 1, or offset 0, first, and a source that counts its pages from
 * 0 would leave out its first page without a word.
 *
 * It resolves the connector (`readableConnectorAction`) and reads its pages
 * (`readConnectorPages`) with the pull's own code, so what a test finds is what
 * the pull does. What it does not do:
 *
 * - **It sends reads only.** `rest` is called with `GET`, an `openapi` action
 *   must declare `effect: 'read'`. A pull does not ask, because its mapping was
 *   reviewed; this input was typed a moment ago.
 * - **It writes nothing** but one log line, which names who asked for what and
 *   never a value: no record, no `sys_sync_run` row, no read position, no lease.
 * - **It calls the connector at most {@link MAX_CALLS} times**, waits
 *   {@link TRIAL_WAIT_MS} for the pages and up to half as long again for the
 *   start, and answers at most {@link SAMPLE_RECORDS} records. The connector may
 *   send one call again after a `429`, a `5xx` or a network failure, as it does
 *   for a pull.
 *
 * The wait cannot end the request behind it (a connector handler takes no
 * signal), so a test that timed out keeps its person's place on that connector
 * until the request settles: a second one is refused rather than sent beside it.
 */

import type { ConnectorSourceTrialInput, Logger } from '@objectstack/spec/contracts';
import type { ConnectorSourceTrialReport } from '@objectstack/spec/api';
import { judgeConnectorInput, findConnectorActionInputSchema } from './connector-input-schema.js';
import {
    atPath,
    connectorPagingOf,
    isBlankValue,
    isPlainObject,
    readConnectorPages,
    type ConnectorPageReadInit,
    type ConnectorPaging,
} from './connector-page-read.js';
import { declaredOutputSchema, readableConnectorAction, type ConnectorPullDeps } from './connector-pull.js';
import type { ConnectorPullRefusalReason } from './pull-refusal.js';
import { declaredRecordFields } from './source-drift.js';

/** The most calls one test makes: the first page, the second, and the start a pull reads from. */
export const MAX_CALLS = 3;
/**
 * How long one test waits for the source: for its first two calls together. The
 * third, for the start, may have what one of two calls has on average even when
 * nothing is left, so a source slow enough to take all of it can still be tested.
 */
export const TRIAL_WAIT_MS = 30_000;
/** The most records an answer carries. */
export const SAMPLE_RECORDS = 20;
/** The longest text of one value in the sample. */
export const SAMPLE_TEXT = 200;
/** The most fields and lists an answer names. */
const MAX_FIELDS = 200;
const MAX_LISTS = 5;
/** How deep below the answer's body a list of records, or a paging marker, is looked for. */
const LOOK_DEPTH = 4;

type Rec = Record<string, unknown>;
type Report = ConnectorSourceTrialReport;
type Field = Report['fields'][number];
type FieldType = Field['type'];
type Paging = Report['paging'];
type Followed = Extract<ConnectorPaging, { param: string }>;

export type SourceTrialRefusalReason =
    | ConnectorPullRefusalReason
    /** The action is not declared a read, so it is not sent. */
    | 'action_not_read'
    /** The same person's earlier test of the connector is still waiting for the source. */
    | 'trial_running';

/** A test that was not sent. `code` + `status` are the ADR-0112 pair, `reason` what a caller branches on. */
export class SourceTrialError extends Error {
    constructor(readonly code: string, readonly status: number, readonly reason: SourceTrialRefusalReason, message: string) {
        super(message);
        this.name = 'SourceTrialError';
    }
}

/**
 * Ends the test with what is known: the source was asked. `passing` marks an
 * end that the next try may not give, so it says nothing of how the source
 * answers this request. The outcome alone does not tell: a `408` is `rejected`,
 * and a credential store that cannot be read is `unauthorized`.
 */
class TrialEnd extends Error {
    constructor(readonly outcome: Report['outcome'], readonly sourceStatus?: number, readonly passing = false) {
        super(outcome);
    }
}

/** The test may not ask again: what the next page holds stays unknown. */
class CallsSpent extends Error {}

export interface SourceTrialDeps extends Pick<ConnectorPullDeps, 'registry' | 'providerOf'> {
    logger: Pick<Logger, 'info' | 'warn' | 'debug' | 'error'>;
    /** {@link TRIAL_WAIT_MS}, for a test. */
    waitMs?: number;
}

const refuse = (code: string, status: number, reason: SourceTrialRefusalReason, message: string): never => {
    throw new SourceTrialError(code, status, reason, message);
};

// ── what the first answer holds ─────────────────────────────────────────────

/** The lists of records under the action's result, likeliest first: the shallowest, then the longest. */
function listsIn(result: Rec): Report['lists'] {
    const found: Array<{ path: string; records: number; depth: number }> = [];
    const look = (value: unknown, path: string, depth: number): void => {
        if (Array.isArray(value)) {
            if (value.every(isPlainObject)) found.push({ path, records: value.length, depth });
            return;
        }
        if (!isPlainObject(value) || depth >= LOOK_DEPTH) return;
        // A dot path cannot name a key that holds a dot.
        for (const [key, inner] of Object.entries(value)) if (!key.includes('.')) look(inner, `${path}.${key}`, depth + 1);
    };
    look(result.body, 'body', 0);
    return found
        .sort((a, b) => Number(b.records > 0) - Number(a.records > 0) || a.depth - b.depth || b.records - a.records)
        .slice(0, MAX_LISTS)
        .map(({ path, records }) => ({ path, records }));
}

const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
/** The instant a date and time names; one with no zone reads as UTC, on both sides of every comparison here. */
function instantOf(value: unknown): number | undefined {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return undefined;
    const at = Date.parse(HAS_ZONE.test(value) ? value : `${value.replace(' ', 'T')}Z`);
    return Number.isNaN(at) ? undefined : at;
}

function typeOf(value: unknown): FieldType {
    if (Array.isArray(value)) return 'list';
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value !== 'string') return 'object';
    if (instantOf(value) !== undefined) return 'datetime';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))) return 'date';
    return /^\/Date\(-?\d+(?:[+-]\d{4})?\)\/$/.test(value) ? 'odata_date' : 'text';
}

function typeOfAll(values: readonly unknown[]): FieldType {
    const types = new Set(values.map(typeOf));
    if (types.size === 0) return 'unknown';
    // One value that is not one value decides: it is the one a sync refuses.
    for (const type of ['object', 'list', 'odata_date'] as const) if (types.has(type)) return type;
    if (types.size === 1) return [...types][0];
    return [...types].every((t) => t === 'integer' || t === 'number') ? 'number' : 'mixed';
}

/** An OpenAPI property's type, in the words above. */
function typeDeclared(schema: unknown): FieldType {
    if (!isPlainObject(schema)) return 'unknown';
    const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
    if (type === 'string') return schema.format === 'date-time' ? 'datetime' : schema.format === 'date' ? 'date' : 'text';
    if (type === 'array') return 'list';
    return type === 'integer' || type === 'number' || type === 'boolean' || type === 'object' ? type : 'unknown';
}

/** The declared properties of a record at `recordsPath`, where `declaredRecordFields` could read them. */
function declaredProperties(outputSchema: unknown, recordsPath: string): Rec | undefined {
    if (declaredRecordFields(outputSchema, recordsPath) === undefined) return undefined;
    let at: any = outputSchema;
    for (const segment of recordsPath.split('.').slice(1)) at = at.properties[segment];
    return at.items.properties as Rec;
}

const filledIn = (records: readonly Rec[], key: string): unknown[] => records.map((r) => r[key]).filter((v) => !isBlankValue(v));

function fieldsOf(records: readonly Rec[], declared: Rec | undefined): Field[] {
    const fields: Field[] = [];
    const names = new Set(records.flatMap((r) => Object.keys(r)));
    for (const name of names) {
        const values = filledIn(records, name);
        const type = values.length === 0 && declared && Object.prototype.hasOwnProperty.call(declared, name) ? typeDeclared(declared[name]) : typeOfAll(values);
        const problem: Field['problem'] = declared && !Object.prototype.hasOwnProperty.call(declared, name) ? 'undeclared'
            : type === 'object' || type === 'list' || type === 'odata_date' ? type
                : values.some((v) => Number.isInteger(v) && !Number.isSafeInteger(v)) ? 'inexact' : undefined;
        fields.push({ name, type, filled: values.length, ...(problem ? { problem } : {}) });
        const inside = type === 'object' ? values.filter(isPlainObject) : [];
        for (const key of new Set(inside.flatMap((v) => Object.keys(v)))) {
            const inner = filledIn(inside, key);
            fields.push({ name: key, parent: name, type: typeOfAll(inner), filled: inner.length, problem: 'nested' });
        }
    }
    for (const [name, schema] of Object.entries(declared ?? {})) {
        if (names.has(name)) continue;
        const type = typeDeclared(schema);
        fields.push({ name, type, filled: 0, ...(type === 'object' || type === 'list' ? { problem: type } : {}) });
    }
    return fields;
}

const cut = (text: string): string => (text.length > SAMPLE_TEXT ? `${text.slice(0, SAMPLE_TEXT)}…` : text);

function sampleOf(records: readonly Rec[], fields: readonly Field[]): Report['sample'] {
    const names = fields.filter((f) => f.parent === undefined).map((f) => f.name);
    return records.slice(0, SAMPLE_RECORDS).map((record) => Object.fromEntries(names
        .filter((name) => Object.prototype.hasOwnProperty.call(record, name))
        .map((name) => {
            const value = record[name];
            if (value === null || value === undefined) return [name, null];
            if (typeof value === 'number' || typeof value === 'boolean') return [name, value];
            return [name, cut(typeof value === 'string' ? value : JSON.stringify(value))];
        })));
}

/** The fields a sync could key on, or read a change time from: whole, copyable, and filled in every record. */
const everywhere = (fields: readonly Field[], records: number): Field[] =>
    fields.filter((f) => f.parent === undefined && f.problem === undefined && records > 0 && f.filled === records);

function keysOf(records: readonly Rec[], fields: readonly Field[]): string[] {
    const unique = everywhere(fields, records.length)
        .filter((f) => f.type === 'text' || f.type === 'integer')
        .filter((f) => records.every((r) => !/\s/.test(String(r[f.name])) && String(r[f.name]).length <= SAMPLE_TEXT))
        .filter((f) => new Set(records.map((r) => String(r[f.name]))).size === records.length)
        .map((f) => f.name);
    // A link signed anew on every request is no key to go by while there is another.
    const rank = (name: string): number => (/^(id|uuid|guid)$/i.test(name) ? 0
        : isIdLike(name) ? 1 : records.some((r) => isSigned(r[name])) ? 3 : 2);
    return unique.sort((a, b) => rank(a) - rank(b));
}

/** Whether a field is named as an id is. */
const isIdLike = (name: string): boolean =>
    /(?:^|_)(id|uuid|guid|key|code|number|no)$/i.test(name) || /[a-z](Id|ID|Key|Code|Number|No)$/.test(name);

function changeTimesOf(records: readonly Rec[], fields: readonly Field[]): Report['changeTimes'] {
    const rank = (name: string): number => (/updat|modif|chang/i.test(name) ? 0 : /last|sync|time/i.test(name) ? 1 : 2);
    return everywhere(fields, records.length)
        .filter((f) => f.type === 'datetime')
        .sort((a, b) => rank(a.name) - rank(b.name))
        .map(({ name }) => {
            // The test needs a time with a record before it (an ignored parameter
            // sends that one) and one after it (a parameter that asks for equality does not).
            const times = [...new Set(records.map((r) => instantOf(r[name])!))].sort((a, b) => a - b);
            return times.length < 3 ? { field: name } : { field: name, testFrom: new Date(times[times.length - 2]).toISOString() };
        });
}

// ── how the source pages ────────────────────────────────────────────────────

/** A value of the first answer outside its records: where it is, its key, and the key in one spelling. */
interface Mark {
    path: string;
    key: string;
    named: string;
    value: unknown;
    /** Whether a dot path can name it. */
    reachable: boolean;
}

const spelling = (key: string): string => key.toLowerCase().replace(/^@odata\./, '').replace(/[^a-z0-9]/g, '');

function marksIn(result: Rec): Mark[] {
    const marks: Mark[] = [];
    const look = (value: unknown, path: string, parent: string, reachable: boolean, depth: number): void => {
        if (!isPlainObject(value) || depth > LOOK_DEPTH) return;
        for (const [key, inner] of Object.entries(value)) {
            const at = `${path}.${key}`;
            const named = spelling(key);
            const can = reachable && !key.includes('.');
            if (isPlainObject(inner)) look(inner, at, named, can, depth + 1);
            // `paging.next`, `cursors.after`: the parent says what it is.
            else if (!Array.isArray(inner)) marks.push({ path: at, key, named: /^(next|after)$/.test(named) && /cursor/.test(parent) ? 'nextcursor' : named, value: inner, reachable: can });
        }
    };
    look(result.body, 'body', '', true, 0);
    return marks;
}

const TOTALS = ['total', 'totalcount', 'totalrecords', 'totalelements', 'totalsize', 'totalitems'];
const LAST_PAGES = ['totalpages', 'pages', 'pagecount', 'lastpage'];
/** The "are there more" flag of an answer. */
const moreFlag = (marks: readonly Mark[]): Mark | undefined => marks.find((m) => /^(has)?(more|next)(page|items|records)?$/.test(m.named) && typeof m.value === 'boolean');
/** Whether a total or a count of pages goes past the first page. */
const countsPast = (marks: readonly Mark[], records: number): boolean => marks.some((m) => typeof m.value === 'number'
    && ((TOTALS.includes(m.named) && m.value > records) || (LAST_PAGES.includes(m.named) && m.value > 1)));

/**
 * Whether the first answer says that there is more than its page. A next
 * cursor alone does not: many sources name one on their last page too.
 */
function saysMore(result: Rec, records: number): boolean {
    const marks = marksIn(result);
    const more = moreFlag(marks);
    if (more) return more.value === true;
    return countsPast(marks, records) || marks.some((m) => m.named.startsWith('next') && isLink(m.value));
}

const isLink = (value: unknown): value is string => typeof value === 'string' && (/^https?:\/\//i.test(value) || value.startsWith('/'));

/**
 * The query parameters a link is signed by on their own: they change on every
 * request, and the rest of the link does not. `token` also names stable download
 * and invitation links, and a signature in the path is not a query parameter.
 */
const SIGNS = /^(?:x-(?:amz|goog|oss)-.+|q-(?:sign-algorithm|ak|sign-time|key-time|header-list|url-param-list|signature)|sig|\w*signature|(?:\w+_)?token|\w*(?:access|auth|refresh|session|download|upload)token|__token__|\w*expires?|hmac|hdnts|key-pair-id)$/i;
/**
 * Parameters that name a file or a time more often than they sign one. They
 * are stripped only beside a signature: `?hash=…` alone tells one file from
 * another, and `?policy=…` alone names a policy.
 */
const SIGNS_BESIDE = /^(?:hash|policy|st|se|e)$/i;
/** A link without what signs it; any other value as it is. */
function unsigned(value: unknown): unknown {
    if (!isLink(value) || !value.includes('?')) return value;
    const at = value.indexOf('?');
    const query = value.slice(at + 1).split('&');
    const name = (part: string): string => part.split('=')[0];
    const signed = query.some((part) => SIGNS.test(name(part)));
    const kept = query.filter((part) => !SIGNS.test(name(part)) && !(signed && SIGNS_BESIDE.test(name(part))));
    return kept.length === query.length ? value : `${value.slice(0, at)}?${kept.join('&')}`;
}
const isSigned = (value: unknown): boolean => unsigned(value) !== value;
/** A value as text to compare by, with the links in it unsigned. */
const textOf = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => unsigned(inner)) ?? '';

/** The query parameter a next cursor found under `mark` is usually sent back as, first guess first. */
function cursorParams(mark: Mark): string[] {
    const snake = mark.key.includes('_');
    if (mark.named === 'offset') return ['offset'];
    if (mark.named === 'nextpagetoken') return [snake ? 'page_token' : 'pageToken'];
    if (/token$|^scrollid$/.test(mark.named)) return [mark.key, mark.key.replace(/^next_?/i, '').replace(/^./, (c) => c.toLowerCase())];
    if (mark.named === 'endcursor') return ['after', 'cursor'];
    return ['cursor', 'after', 'starting_after'];
}

const PAGE_PARAMS = ['page', 'page_number', 'pageNumber', 'page_no', 'pageNo', 'page_num', 'pageNum', 'p'];
const OFFSET_PARAMS = ['offset', 'skip', '$skip', 'start', 'startAt', 'start_at', 'startIndex'];

/**
 * How the first answer says the source pages: a convention to try, or a
 * verdict that needs no second call. `declared` are the query parameters an
 * `openapi` operation declares; one it does not declare is refused before it is
 * sent, so it is not tried. An answer that says nothing is tried by `page`,
 * the commonest convention, on a connector that can be sent any parameter.
 *
 * An answer that says it is everything (`complete`) still carries the
 * convention it suggests: a source grows, and a pull that asks for its second
 * page by a wrong parameter is refused, while one that asks for none reads the
 * first page and marks the rest deleted.
 */
function lookForPaging(result: Rec, records: number, declared: ReadonlySet<string> | undefined): { try: Followed } | Paging {
    const marks = marksIn(result);
    const value = (...names: string[]): Mark | undefined => marks.find((m) => names.includes(m.named));
    const more = moreFlag(marks);
    const total = value(...TOTALS);
    const last = value(...LAST_PAGES);
    const link = marks.find((m) => /^(next|nextlink|nextpage|nextpageurl|nexturl|nextrecordsurl)$/.test(m.named) && isLink(m.value));
    const saysEnd = more ? more.value === false : !countsPast(marks, records)
        && (typeof total?.value === 'number' || typeof last?.value === 'number'
            || marks.some((m) => m.named.startsWith('next') && isBlankValue(m.value))
            || marks.some((m) => m.key.startsWith('@odata.')));
    const convention = conventionIn(marks, { more, last, link }, records, declared);
    if (link || !saysEnd) return convention;
    return 'try' in convention ? { state: 'complete', ...convention.try } : convention.state === 'zero_based' ? convention : { state: 'complete' };
}

function conventionIn(
    marks: readonly Mark[],
    said: { more: Mark | undefined; last: Mark | undefined; link: Mark | undefined },
    records: number,
    declared: ReadonlySet<string> | undefined,
): { try: Followed } | Paging {
    const { more, last, link } = said;
    const sendable = (names: readonly string[]): string | undefined => names.find((name) => !declared || declared.has(name));
    const value = (...names: string[]): Mark | undefined => marks.find((m) => names.includes(m.named));

    const cursor = marks.find((m) => m.reachable && !isLink(m.value) && (isBlankValue(m.value) || typeof m.value === 'string' || typeof m.value === 'number')
        && (/^next(page)?(cursor|token)$|^endcursor$|^(continuation|pagination)token$|^scrollid$/.test(m.named)
            || (m.named === 'offset' && typeof m.value === 'string')));
    const cursorParam = cursor && sendable(cursorParams(cursor));
    if (cursor && cursorParam) return { try: { style: 'cursor', param: cursorParam, nextPath: cursor.path } };

    const says = more ?? link;
    const marker = says?.reachable ? { nextPath: says.path } : {};
    const inLink = link ? linkedPage(link.value as string, records) : undefined;
    if (inLink && sendable([inLink.param])) return { try: { ...inLink, ...marker } };
    if (marks.some((m) => m.key === '__next' || m.key.startsWith('@odata.'))) {
        return sendable(['$skip']) ? { try: { style: 'offset', param: '$skip', ...marker } } : { state: 'unknown' };
    }
    const at = value('page', 'currentpage', 'pagenumber', 'pageno', 'pagenum', 'pageindex') ?? (last ? value('number') : undefined);
    if (link && !at) return { state: 'marker_is_link', nextPath: link.path };
    if (at?.value === 0) return { state: 'zero_based' };

    const skipped = value('offset', 'skip', 'start', 'startat', 'startindex');
    const offset = sendable(skipped ? [skipped.key, ...OFFSET_PARAMS] : OFFSET_PARAMS);
    const page = sendable(at && PAGE_PARAMS.includes(at.key) ? [at.key, ...PAGE_PARAMS] : PAGE_PARAMS);
    if (page && !(skipped && offset)) return { try: { style: 'page', param: page, ...marker } };
    return offset ? { try: { style: 'offset', param: offset, ...marker } } : { state: 'unknown' };
}

/** The page a next link asks for by number: `?page=2`, or `?offset=100` after 100 records. */
function linkedPage(link: string, records: number): Followed | undefined {
    const query = new URLSearchParams(link.slice(link.indexOf('?') + 1));
    for (const [param, value] of link.includes('?') ? query : []) {
        if (PAGE_PARAMS.includes(param) && value === '2') return { style: 'page', param };
        if (OFFSET_PARAMS.includes(param) && Number(value) === records) return { style: 'offset', param };
    }
    return undefined;
}

// ── the test ────────────────────────────────────────────────────────────────

/** The tests of one process. */
export class ConnectorSourceTrials {
    /** Who has a request out to which connector. */
    private readonly waiting = new Set<string>();

    constructor(private readonly deps: () => SourceTrialDeps) {}

    async run(request: ConnectorSourceTrialInput): Promise<Report> {
        const deps = this.deps();
        const { connector, action } = request;
        const asked = readableConnectorAction(deps, request, { reads: 'This test reads', calls: 'This test calls', act: 'a sync', nothing: 'nothing was read' }, refuse);
        const at = `${connector}.${action}`;
        const inputSchema = findConnectorActionInputSchema(deps.registry, connector, action, asked.instancePackage);
        const input = this.inputOf(deps, request, asked);
        const paging = connectorPagingOf(request.paging);
        if (typeof paging === 'string') return refuse('VALIDATION_ERROR', 400, 'paging_unhonourable', `This test cannot be sent: ${paging}.`);
        const param = paging && paging.style !== 'none' ? paging.param : undefined;
        if (param !== undefined && param === request.watermark?.param) {
            return refuse('VALIDATION_ERROR', 400, 'paging_unhonourable',
                `This test cannot be sent: the page and the time to read from are both asked for by '${param}'. Name the parameter the source takes each on.`);
        }
        // A cursor is sent from the second page on, so only its name can be judged now.
        const cursor = paging?.style === 'cursor' && judgeConnectorInput(inputSchema, { query: { [paging.param]: '' } })?.undeclaredKey === true ? paging.param : undefined;
        if (cursor !== undefined) {
            return refuse('VALIDATION_ERROR', 400, 'input_schema_mismatch', `This test cannot be sent: '${at}' declares no query parameter '${cursor}' to send the next cursor by.`);
        }
        const query = {
            ...(isPlainObject(input.query) ? input.query : {}),
            ...(request.watermark ? { [request.watermark.param]: request.watermark.from } : {}),
            ...(param === undefined || paging?.style === 'cursor' ? {} : { [param]: paging?.style === 'page' ? 1 : 0 }),
        };
        const wrong = judgeConnectorInput(inputSchema, Object.keys(query).length > 0 ? { ...input, query } : input);
        if (wrong) {
            return refuse('VALIDATION_ERROR', 400, 'input_schema_mismatch',
                `This test cannot be sent: '${at}' does not take this input — ${wrong.violations}. Its inputSchema is listed by GET /api/v1/automation/connectors.`);
        }

        const place = JSON.stringify([request.requestedBy, asked.instancePackage ?? null, connector]);
        if (this.waiting.has(place)) {
            return refuse('RESOURCE_CONFLICT', 409, 'trial_running',
                `Your last test of connector "${connector}" is still waiting for the source. Wait for it to end, then test again.`);
        }
        this.waiting.add(place);
        const began = Date.now();
        const out: Array<Promise<unknown>> = [];
        let report: Report;
        try {
            report = await readTrial({
                deps, request, input, paging, inputSchema, at, began, out,
                call: (sent) => asked.handler(sent, {
                    variables: new Map(),
                    automation: { tenantId: request.organizationId },
                    logger: deps.logger as Logger,
                }),
                declared: asked.provider === 'openapi' ? declaredOutputSchema(deps.registry, connector, action, asked.instancePackage) : undefined,
                declaredQuery: asked.provider === 'openapi' ? declaredQueryOf(inputSchema) : undefined,
            });
        } finally {
            void Promise.allSettled(out).then(() => this.waiting.delete(place));
        }
        // Who asked for what and how it went. Never a value: the path is logged without its query.
        const path = asked.provider === 'rest' ? cut(String(input.path ?? '/').split(/[?#]/)[0]) : undefined;
        deps.logger.info(
            `[Automation] source test of ${at}: ${report.outcome}, ${report.calls} call(s), ${report.records} record(s) in ${report.durationMs} ms`,
            {
                user: request.requestedBy, organization: request.organizationId, connector, action, ...(path === undefined ? {} : { path }),
                calls: report.calls, records: report.records, durationMs: report.durationMs, outcome: report.outcome, paging: report.paging.state,
            },
        );
        return report;
    }

    /** The input the action is sent: a read, and nothing the request could make of it otherwise. */
    private inputOf(deps: SourceTrialDeps, request: ConnectorSourceTrialInput, asked: { provider: string; instancePackage: string | null | undefined }): Rec {
        const { connector, action, path, query } = request;
        const given = query === undefined ? {} : { query };
        if (asked.provider === 'rest') {
            if (action !== 'request') {
                return refuse('VALIDATION_ERROR', 400, 'connector_action_unknown', `This test calls action "${action}" of connector "${connector}"; a rest connector is read through "request".`);
            }
            if (path !== undefined && typeof path !== 'string') {
                return refuse('VALIDATION_ERROR', 400, 'input_schema_mismatch', `This test cannot be sent: connector "${connector}" is a rest connector, so \`path\` is the text appended to its base URL.`);
            }
            return { method: 'GET', ...(path === undefined ? {} : { path }), ...given };
        }
        const effect = deps.registry.getConnectorDescriptors()
            .find((d) => d.name === connector && (asked.instancePackage === undefined || (d.packageId ?? null) === asked.instancePackage))
            ?.actions.find((a) => a.key === action)?.effect;
        if (effect !== 'read') {
            return refuse('VALIDATION_ERROR', 400, 'action_not_read',
                `This test calls action "${action}" of connector "${connector}", which is not declared a read. Only an operation declared a read (GET, HEAD) is tested: anything else could change the source.`);
        }
        if (typeof path === 'string') {
            return refuse('VALIDATION_ERROR', 400, 'input_schema_mismatch', `This test cannot be sent: connector "${connector}" is an openapi connector, so \`path\` names the operation's path parameters and their values.`);
        }
        return { ...(path === undefined ? {} : { path }), ...given };
    }
}

/** The query parameters the action declares, or `undefined` when it takes any. */
function declaredQueryOf(inputSchema: unknown): ReadonlySet<string> | undefined {
    const takes = (name: string): boolean => judgeConnectorInput(inputSchema, { query: { [name]: '' } })?.undeclaredKey !== true;
    if (takes('a parameter nobody declares')) return undefined;
    const query = isPlainObject(inputSchema) && isPlainObject(inputSchema.properties) ? inputSchema.properties.query : undefined;
    return new Set(isPlainObject(query) && isPlainObject(query.properties) ? Object.keys(query.properties) : []);
}

interface TrialRead {
    deps: SourceTrialDeps;
    request: ConnectorSourceTrialInput;
    input: Rec;
    paging: ConnectorPaging | undefined;
    inputSchema: unknown;
    at: string;
    began: number;
    /** Every request sent, settled or not. */
    out: Array<Promise<unknown>>;
    call: ConnectorPageReadInit['call'];
    /** The declared response of an `openapi` action. */
    declared: unknown;
    declaredQuery: ReadonlySet<string> | undefined;
}

/** The statuses a connector sends its call again after, by default (`retryConfig.retryableStatusCodes`), and every other 5xx. */
const mayPass = (status: number): boolean => status === 408 || status === 429 || status >= 500;

/** What an answer that is not a page says. */
function outcomeOfStatus(status: unknown): TrialEnd {
    const answered = typeof status === 'number' ? status : undefined;
    const outcome = answered === undefined ? 'source_error'
        : answered === 401 || answered === 403 ? 'unauthorized'
            : answered === 404 || answered === 410 ? 'not_found'
                : answered === 429 ? 'rate_limited' : answered >= 500 ? 'source_error' : 'rejected';
    return new TrialEnd(outcome, answered, answered === undefined || mayPass(answered));
}

/** What a call that threw says: the connector's own refusal of its credential, a body it could not read, or no answer. */
function outcomeOfThrown(err: unknown): TrialEnd {
    const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
    if (code === 'SERVICE_UNAVAILABLE') return new TrialEnd('unauthorized', undefined, true);
    if (code === 'VALIDATION_ERROR') return new TrialEnd('rejected');
    // `readConnectorAnswer`'s words, which name the status: a gateway's error page is not the source's answer.
    const notJson = typeof message === 'string' ? /(?:HTTP (\d{3}) with )?a body that is not valid JSON$/.exec(message) : null;
    return notJson ? new TrialEnd('not_json', undefined, mayPass(Number(notJson[1] ?? 0))) : new TrialEnd('unreachable', undefined, true);
}

async function readTrial(read: TrialRead): Promise<Report> {
    const { deps, request, paging, began } = read;
    const wait = deps.waitMs ?? TRIAL_WAIT_MS;
    let until = began + wait;
    let calls = 0;
    // The last call is kept for the start: the reader goes on past a page with no records.
    let mayCall = MAX_CALLS - 1;
    let lists: Report['lists'] = [];
    let recordsPath = request.recordsPath;
    let first: Rec | undefined;
    let latest: Rec | undefined;

    /** Send one request, or end the test when the time is up. */
    const send = async (sent: Rec): Promise<Rec> => {
        if (calls >= mayCall) throw new CallsSpent();
        calls += 1;
        const going = read.call(sent);
        read.out.push(going);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TrialEnd('timed_out', undefined, true)), Math.max(0, until - Date.now())); });
        let result: unknown;
        try {
            result = await Promise.race([going, late]);
        } catch (err) {
            throw err instanceof TrialEnd ? err : outcomeOfThrown(err);
        } finally {
            clearTimeout(timer);
        }
        if (!isPlainObject(result) || result.ok === false) throw outcomeOfStatus(isPlainObject(result) ? result.status : undefined);
        if (typeof result.body === 'string') throw new TrialEnd('not_json', Number(result.status) || undefined);
        return result;
    };

    /** The pull's page reader over {@link send}. A reason it refuses with is told by the caller. */
    const pagesOf = (by: ConnectorPaging | undefined, replay?: Rec) => {
        let kept = replay;
        const init: ConnectorPageReadInit = {
            mapping: '', at: read.at, input: read.input, paging: by,
            ...(request.watermark ? { watermark: request.watermark } : {}),
            recordsPath: recordsPath ?? '',
            inputSchema: read.inputSchema,
            matchFields: [],
            project: (records) => records,
            refuse: (_code, _status, reason) => { throw new PageRefused(reason); },
            call: async (sent) => {
                const result = kept ?? await send(sent);
                kept = undefined;
                if (first === undefined) {
                    first = result;
                    lists = listsIn(result);
                    recordsPath ??= lists[0]?.path;
                    if (!Array.isArray(recordsPath === undefined ? undefined : atPath(result, recordsPath))) {
                        throw new TrialEnd('no_list', Number(result.status) || undefined);
                    }
                    init.recordsPath = recordsPath!;
                    // Nothing to judge, so nothing more is asked: the reader would go on to the next cursor.
                    if ((atPath(result, recordsPath!) as unknown[]).length === 0) throw new TrialEnd('no_records', Number(result.status) || undefined);
                }
                latest = result;
                return result;
            },
        };
        return readConnectorPages(init);
    };

    const answer = (outcome: Report['outcome'], more: Partial<Report> = {}): Report => ({
        outcome, calls, durationMs: Date.now() - began, lists, records: 0, fields: [], fieldsLeftOut: 0, sample: [], keys: [], changeTimes: [],
        paging: { state: 'not_tried' }, ...more,
    });

    let pages = pagesOf(paging);
    let records: Rec[];
    try {
        records = (await pages.next()).value?.records ?? [];
    } catch (err) {
        if (err instanceof TrialEnd) {
            return answer(err.outcome, {
                ...(err.sourceStatus === undefined ? {} : { sourceStatus: err.sourceStatus }),
                ...(err.outcome === 'no_records' ? { recordsPath, ...(request.watermark ? { watermark: { state: 'unproven' as const } } : {}) } : {}),
            });
        }
        // The list holds something that is not a record.
        if (err instanceof PageRefused && err.reason === 'record_not_object') return answer('no_list', { ...statusOf(first) });
        throw err;
    }
    const described = { ...statusOf(first), recordsPath, records: records.length };
    const all = fieldsOf(records, declaredProperties(read.declared, recordsPath!));
    const fields = all.slice(0, MAX_FIELDS);
    const page = { ...described, fields, fieldsLeftOut: all.length - fields.length, sample: sampleOf(records, fields), keys: keysOf(records, fields), changeTimes: changeTimesOf(records, fields) };
    if (request.watermark) return answer('records', { ...page, watermark: { state: keptTo(records, request.watermark) } });
    if (paging?.style === 'none') return answer('records', { ...page, paging: { state: 'not_tried', style: 'none' } });

    // The second page: by the paging the request declares, or by what the first answer says.
    let by = paging;
    if (by === undefined) {
        const found = lookForPaging(first!, records.length, read.declaredQuery);
        if (!('try' in found)) return answer('records', { ...page, paging: found });
        by = found.try;
        pages = pagesOf(by, first);
        try {
            await pages.next();
        } catch (err) {
            // The source names a parameter that a sync cannot send it, such as a page number its document declares as text.
            if (err instanceof PageRefused) return answer('records', { ...page, paging: { state: 'unknown' } });
            throw err;
        }
    } else if (by.nextPath !== undefined && atPath(first, by.nextPath) === undefined) {
        return answer('records', { ...page, paging: { ...by, state: 'marker_missing' } });
    } else if (by.style === 'cursor' && isLink(atPath(first, by.nextPath))) {
        return answer('records', { ...page, paging: { ...by, state: 'marker_is_link' } });
    }
    const second = await secondPage(pages, records, page.keys[0], () => (atPath(latest, recordsPath!) as unknown[]).length);
    if (second.state === 'unknown') return answer('records', { ...page, paging: second });
    // No record on a second page is the end only where the first answer does not say that there is more.
    const state = second.state === 'complete' && saysMore(first!, records.length)
        ? latest === first ? 'marker_missing' : 'second_page_empty'
        : second.state;
    // A pull asks for page 1, or offset 0, first. What is compared with that page is an answer to the request without the
    // parameter: a guess began with one, and a request that declares its pages did not. A declared offset was sent as 0,
    // and a cursor is not sent first.
    if (by.style === 'cursor' || (by.style === 'offset' && paging) || (state !== 'proven' && state !== 'complete')) {
        return answer('records', { ...page, paging: { ...by, ...second, state } });
    }
    mayCall = MAX_CALLS;
    until = Math.max(until, Date.now() + wait / 2);
    let asked: Rec[];
    try {
        asked = (await pagesOf(paging ? undefined : { style: by.style, param: by.param }).next()).value?.records ?? [];
    } catch (err) {
        if (!(err instanceof TrialEnd || err instanceof PageRefused)) throw err;
        // A source may need the parameter: where it refuses the request without one, or answers it in another shape, there is
        // nothing to compare and the declared way stands. A failure that may pass says nothing. A pull needs page 1.
        const stands = paging !== undefined && !(err instanceof TrialEnd && err.passing);
        // A source that allows two calls, or that always fails without the parameter, ends every test here: that only the
        // start is unknown is said, so that the person can tell it from a second page that cannot be read.
        const failed = stands ? { state } : {
            state: 'second_page_failed' as const,
            ...(err instanceof TrialEnd && err.sourceStatus !== undefined ? { sourceStatus: err.sourceStatus } : {}),
            ...(err instanceof TrialEnd && err.passing ? { startUnchecked: true } : {}),
        };
        return answer('records', { ...page, paging: { ...by, ...failed } });
    }
    const starts = paging ? asked.length === 0 || startsWith(records, asked, page.keys[0]) : startsWith(asked, records, page.keys[0]);
    return answer('records', { ...page, paging: { ...by, state: starts ? state : by.style === 'page' ? 'zero_based' : 'unknown' } });
}

/** A page the pull's reader would refuse the pull for. */
class PageRefused extends Error {
    constructor(readonly reason: ConnectorPullRefusalReason) {
        super(reason);
    }
}

const statusOf = (result: Rec | undefined): { sourceStatus?: number } => (typeof result?.status === 'number' ? { sourceStatus: result.status } : {});

/**
 * What tells one record from another: the field a sync would key on, because a
 * source that answers the same records again may still write a new link into
 * each. Where there is no such field, or it is itself a link signed anew, it is
 * the whole record without the signatures. A pull compares the pages of `page`
 * and `offset` by its key as well, but those of a `cursor` by their whole
 * content.
 */
const namedBy = (key: string | undefined) => (record: Rec): string =>
    textOf(key === undefined || isBlankValue(record[key]) || isSigned(record[key]) ? record : record[key]);

/**
 * Whether `start`, the page a pull asks for first, is where the source starts:
 * most of the records that lead `plain`, its answer to a request that names no
 * page, are on it. Most, because a record added between the two calls moves the
 * others along; those that lead, because a source may answer everything when no
 * page is named.
 */
function startsWith(start: readonly Rec[], plain: readonly Rec[], key: string | undefined): boolean {
    const named = namedBy(key);
    const onIt = new Set(start.map(named));
    const leading = plain.slice(0, start.length);
    return leading.filter((r) => onIt.has(named(r))).length * 2 > leading.length;
}

/**
 * Whether `second` is `first` again though the first of `keys` differs: that
 * field may change on every request where it is not named as an id is. So it is
 * when all the other fields read the same on both pages, in order, and one of
 * them is a text that differs in each record. All, because one text may repeat
 * on every page of a source that does page (a weekday, an hour). A number does
 * not tell: it may count the records of each page. Nor does a page of one
 * record, in which every text is different in each.
 */
function sameButForTheKey(first: readonly Rec[], second: readonly Rec[], key: string | undefined): boolean {
    if (key === undefined || isIdLike(key) || first.length < 2 || second.length !== first.length) return false;
    const others = [...new Set([...first, ...second].flatMap((r) => Object.keys(r)))].filter((name) => name !== key);
    const tells = (name: string): boolean => first.every((r) => typeof r[name] === 'string' && !isBlankValue(r[name]))
        && first.some((r) => Number.isNaN(Number(r[name])))
        && new Set(first.map((r) => textOf(r[name]))).size === first.length;
    return others.some(tells) && others.every((name) => first.every((r, i) => textOf(r[name]) === textOf(second[i][name])));
}

/** Ask for the second page, and say what it proves. A record is new by {@link namedBy}, unless {@link sameButForTheKey}. */
async function secondPage(
    pages: ReturnType<typeof readConnectorPages>,
    first: readonly Rec[],
    key: string | undefined,
    onIt: () => number,
): Promise<Pick<Paging, 'state' | 'sourceStatus'>> {
    const named = namedBy(key);
    let proven = false;
    try {
        const second = await pages.next();
        // Nothing on it, or the marker said that there is none.
        if (second.done) return { state: 'complete' };
        const seen = new Set(first.map(named));
        const { records } = second.value;
        if (!records.some((r) => !seen.has(named(r))) || sameButForTheKey(first, records, key)) return { state: 'repeated' };
        proven = true;
        // The pull's reader judges the way to the third page before it asks for it, and it is not asked for.
        await pages.next();
        return { state: 'proven' };
    } catch (err) {
        if (err instanceof CallsSpent) return { state: proven ? 'proven' : 'second_page_empty' };
        if (err instanceof TrialEnd) return { state: 'second_page_failed', ...(err.sourceStatus === undefined ? {} : { sourceStatus: err.sourceStatus }) };
        if (!(err instanceof PageRefused)) throw err;
        switch (err.reason) {
            case 'input_schema_mismatch': return { state: 'unknown' };
            case 'paging_cursor_repeated': return { state: 'repeated' };
            // The same page again, or none though the marker says that there is more.
            case 'paging_not_advancing': return { state: onIt() === 0 ? 'second_page_empty' : 'repeated' };
            default: return { state: 'second_page_failed' };
        }
    }
}

/** Whether the source kept to the time it was asked from. */
function keptTo(records: readonly Rec[], asked: { field: string; from: string }): 'kept' | 'ignored' | 'unproven' {
    const from = Date.parse(asked.from);
    const times = records.map((r) => instantOf(r[asked.field]));
    if (times.some((at) => at === undefined || at < from)) return 'ignored';
    return times.some((at) => at! > from) ? 'kept' : 'unproven';
}
