// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D2] The connector source's page reader: every page of one pull's
 * read action, in the order the source sends them, by the paging convention
 * `connectorSource.paging` declares.
 *
 * | `style`  | what is sent as `query[param]`                       | the read ends at                              |
 * |:---------|:-----------------------------------------------------|:----------------------------------------------|
 * | `page`   | 1, 2, …                                              | `nextPath` blank, or with none a page with no records |
 * | `offset` | the count of records read so far (0 first)           | the same                                      |
 * | `cursor` | the value at `nextPath` in the response before (none first) | `nextPath` blank                       |
 * | `none`   | nothing                                              | its one response                              |
 *
 * With no `paging` the read is one response too, as before; what differs is
 * what the caller may conclude from it (D3's absence mark).
 *
 * A first page with records whose response has nothing at all at `nextPath`
 * ends the read as a blank marker does, and says so
 * ({@link ConnectorPage.markerMissing}): a source that leaves the key out of its
 * last page and a misspelt path answer alike, so the caller must not take that
 * page for the whole set. A key that is there, `null`, `false` or empty text
 * included, proves the path; so does any later page, which only a marker found
 * on the page before it asks for.
 *
 * The reader writes nothing and commits nothing. The caller
 * (`./connector-pull.ts`) writes each page as it is handed over, or holds it
 * until the drift judgment (D6) lets it, and commits
 * once, after the last one, so a page refused here leaves the read position
 * where it was, and the keyed upsert makes the next pull's re-read harmless.
 *
 * ## A read that would not end
 *
 * - A cursor the pull has sent before refuses it (`paging_cursor_repeated`).
 * - A source that ignores the parameter answers one page for ever, and one
 *   paged by `cursor` may mint a new cursor each time. So a page whose records
 *   are, in order, exactly those of an earlier page of the pull (by match key;
 *   for `cursor`, by their whole content) refuses it
 *   (`paging_not_advancing`), and so does a `page` / `offset` answer with no records whose `nextPath` still says there are more. The whole sequence is compared, not
 *   a subset: rows inserted at the source while a newest-first list is read
 *   push records already read onto the next page, and a short last page may
 *   hold nothing else.
 */

import { createHash } from 'node:crypto';
import type { ConnectorActionHandler } from './engine.js';
import { judgeConnectorInput } from './connector-input-schema.js';
import type { ConnectorPullRefusalReason } from './pull-refusal.js';

type Rec = Record<string, unknown>;

/** `connectorSource.paging`, once {@link connectorPagingOf} has judged it. */
export type ConnectorPaging =
    | { style: 'none' }
    | { style: 'page' | 'offset'; param: string; nextPath?: string }
    | { style: 'cursor'; param: string; nextPath: string };

/** One page: its records as the source sent them, and as the mapping projects them, index for index. */
export interface ConnectorPage {
    /** 1 for the first response of the pull. */
    number: number;
    records: Rec[];
    rows: Rec[];
    /**
     * The first page of a read whose response holds no key at `paging.nextPath`:
     * the read ends with it, and is not known to be complete.
     */
    markerMissing?: true;
}

type Refuse = (code: string, status: number, reason: ConnectorPullRefusalReason, message: string) => never;

export interface ConnectorPageReadInit {
    mapping: string;
    /** `connector.action`, as the refusals name it. */
    at: string;
    /** `connectorSource.input`; its `query`, when it has one, is an object (the caller has judged it). */
    input: Rec;
    /** The incremental half: the parameter, and the starting point (`undefined`: none is held, and none is sent). */
    watermark?: { param: string; from: unknown };
    paging: ConnectorPaging | undefined;
    /** Dot path, within the result, to the array of records. */
    recordsPath: string;
    /** The action's declared `inputSchema`, or `undefined`. */
    inputSchema: unknown;
    call(input: Rec): ReturnType<ConnectorActionHandler>;
    /** The mapping's projection of one page's records; it may refuse the pull. */
    project(records: Rec[], page: number): Rec[];
    /** The mapping's `upsertKey`: what tells one record from another across pages. */
    matchFields: readonly string[];
    refuse: Refuse;
    /** Whether the pages handed over so far are still unwritten; absent, each was written before the next is read. */
    unwritten?(): boolean;
}

export const isPlainObject = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A value that says nothing: absent, `null`, or blank text. */
export const isBlankValue = (v: unknown): boolean =>
    v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

export function shapeOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'an array';
    return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/** Walk a dot path inside the action result (`body.results`). */
export function atPath(value: unknown, path: string): unknown {
    let at: unknown = value;
    for (const segment of path.split('.')) {
        if (!isPlainObject(at)) return undefined;
        at = at[segment];
    }
    return at;
}

/** Whether a value, `null` included, is at a dot path inside the action result. */
function hasPath(value: unknown, path: string): boolean {
    const cut = path.lastIndexOf('.');
    const holder = cut < 0 ? value : atPath(value, path.slice(0, cut));
    return isPlainObject(holder) && Object.prototype.hasOwnProperty.call(holder, path.slice(cut + 1));
}

/**
 * What a refusal at `page` leaves behind, as the sentence that ends it: the
 * first page is refused before anything is written, a later one after the pages
 * before it were, unless they are `unwritten`: held back by the drift judgment
 * (`./source-drift.ts`).
 */
export function leftBehind(page: number, unwritten = false): string {
    if (page > 1 && unwritten) return `The pull stopped at page ${page}, and nothing was written.`;
    return page === 1
        ? 'Nothing was written.'
        : `The pull stopped at page ${page}: the rows of the pages before it stay written, no read position was stored, `
            + 'and the next pull starts where this one did.';
}

/**
 * A stored mapping's `paging` block, or the sentence that refuses it. The
 * mapping's parse refuses the same blocks; this judges one no parse saw,
 * rather than sending a parameter named `undefined`.
 */
export function connectorPagingOf(block: unknown): ConnectorPaging | undefined | string {
    if (block === undefined) return undefined;
    const { style, param, nextPath } = isPlainObject(block) ? block : {} as Rec;
    if (style === 'none') return { style };
    if (style !== 'page' && style !== 'offset' && style !== 'cursor') {
        return `connectorSource.paging.style ${JSON.stringify(style) ?? 'undefined'} is not one of 'page', 'offset', 'cursor' or 'none'`;
    }
    if (typeof param !== 'string' || param === '') {
        return `connectorSource.paging declares style '${style}' but no param, the query parameter each page is asked for by`;
    }
    const next = typeof nextPath === 'string' && nextPath !== '' ? nextPath : undefined;
    if (style !== 'cursor') return { style, param, ...(next ? { nextPath: next } : {}) };
    if (next === undefined) return "connectorSource.paging declares style 'cursor' but no nextPath, where each next cursor is read";
    return { style, param, nextPath: next };
}

/**
 * [#28040] The input about to be sent — the watermark and the paging parameter
 * included — judged against the action's declared `inputSchema` by the check
 * the `connector_action` node runs (#27995), so a pull missing a required
 * parameter is refused here instead of reaching the remote API. The cast hint
 * is the pull door's own: `connectorSource.input` is JSON spread as written and
 * the added values are the pull's, so no CEL envelope runs here and the node's
 * `int()` / `double()` / `bool()` advice cannot apply.
 *
 * [#33894] Every door that dispatches a connector action judges its input alike
 * (maintainer ruling 6896271476), so a key the action's schema does not declare
 * is refused here too, as at the `connector_action` node, instead of being sent
 * to the provider. That includes the keys this door adds itself. Whether one of
 * THOSE is the undeclared one is asked by judging it alone, so the refusal
 * names it and its fix.
 */
function judgeInput(init: ConnectorPageReadInit, input: Rec, added: Array<{ what: string; param: string; value: unknown }>, page: number): void {
    const verdict = judgeConnectorInput(init.inputSchema, input);
    if (!verdict) return;
    const undeclared = verdict.undeclaredKey
        ? added.filter((a) => judgeConnectorInput(init.inputSchema, { query: { [a.param]: a.value } })?.undeclaredKey === true)
        : [];
    init.refuse(
        'VALIDATION_ERROR', 400, 'input_schema_mismatch',
        `Mapping "${init.mapping}": input for '${init.at}' does not match the action's inputSchema — `
        + `${verdict.violations}. ${page === 1 ? 'Nothing was pulled.' : leftBehind(page, init.unwritten?.())} Fix connectorSource.input so it satisfies the inputSchema `
        + 'GET /api/v1/automation/connectors lists for this action.'
        + (verdict.textForScalar
            ? ' A text value for an integer, number or boolean parameter is not converted: write it in '
                + "connectorSource.input as a JSON number or boolean (50, not '50'); a watermark parameter "
                + "carries the stored target field's value, so its declared type must be that field's."
            : '')
        + (verdict.undeclaredKey
            ? ' A key the action does not declare is not sent to the provider: remove it from '
                + 'connectorSource.input, or declare it in the action (for an openapi connector, as a '
                + 'parameter of the operation in its OpenAPI document).'
            : '')
        + undeclared.map((a) => ` The pull adds the ${a.what} parameter '${a.param}' to input.query itself, so the action `
            + `must declare it: for an openapi connector, declare '${a.param}' as an in: query `
            + 'parameter of the operation in the OpenAPI document.').join(''),
    );
}

/**
 * The records of one page, by match key and in order, as one digest. A record
 * whose key is blank (the import runner refuses it) counts by its whole
 * content, so pages of keyless records are not read as one page repeated.
 */
function digestOf(page: { records: Rec[]; rows: Rec[] }, matchFields: readonly string[]): string {
    const lines = page.rows.map((row, i) => {
        const key = matchFields.map((f) => row[f]);
        const named = key.length > 0 && !key.some(isBlankValue);
        return JSON.stringify(named ? key : page.records[i]);
    });
    return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/** One cursor, by type and value: `1` and `'1'` are two. */
const cursorKey = (cursor: unknown): string => `${typeof cursor}:${String(cursor)}`;

/** Read every page of the pull. Yields only pages that carry records; returns after the last one. */
export async function* readConnectorPages(init: ConnectorPageReadInit): AsyncGenerator<ConnectorPage, void> {
    const { paging, refuse, mapping, at, watermark } = init;
    const param = paging && paging.style !== 'none' ? paging.param : undefined;
    // A cursor is sent from the second page on, so an action that does not
    // declare the parameter would refuse every pull at page 2. Said before the
    // first call instead, by judging the parameter as the first call would send it.
    if (paging?.style === 'cursor'
        && judgeConnectorInput(init.inputSchema, { query: { [paging.param]: '' } })?.undeclaredKey === true) {
        const query = { ...(isPlainObject(init.input.query) ? init.input.query : {}), [paging.param]: '' };
        judgeInput(init, { ...init.input, query }, [{ what: 'paging', param: paging.param, value: '' }], 1);
    }
    const sentCursors = new Set<string>();
    const readPages = new Set<string>();
    let cursor: string | number | undefined;
    let read = 0;
    for (let page = 1; ; page++) {
        const added: Array<{ what: string; param: string; value: unknown }> = [];
        if (watermark && watermark.from !== undefined) added.push({ what: 'watermark', param: watermark.param, value: watermark.from });
        const position = paging?.style === 'page' ? page : paging?.style === 'offset' ? read : cursor;
        if (param !== undefined && position !== undefined) added.push({ what: 'paging', param, value: position });
        const input: Rec = { ...init.input };
        if (added.length > 0) {
            input.query = {
                ...(isPlainObject(input.query) ? input.query : {}),
                ...Object.fromEntries(added.map((a) => [a.param, a.value])),
            };
        }
        judgeInput(init, input, added, page);

        const result: unknown = await init.call(input);
        if (!isPlainObject(result) || result.ok === false) {
            const status = isPlainObject(result) ? result.status : undefined;
            return refuse(
                'EXTERNAL_SERVICE_ERROR', 502, 'upstream_not_ok',
                `Mapping "${mapping}": ${at} answered ok:false${status === undefined ? '' : ` (status ${String(status)})`}. ${leftBehind(page, init.unwritten?.())}`
                + (page > 1 && paging && paging.style !== 'none' && paging.nextPath === undefined
                    ? ' If the source answers an error for a page past its last one, name its "more pages" marker as paging.nextPath, '
                        + 'so the pull stops at the last page.'
                    : ''),
            );
        }
        const records = atPath(result, init.recordsPath);
        if (!Array.isArray(records)) {
            return refuse(
                'INTEGRATION_ERROR', 502, 'records_not_array',
                `Mapping "${mapping}": ${at}'s result holds ${shapeOf(records)} at "${init.recordsPath}", `
                + `not an array of records; point connectorSource.recordsPath at the array. ${leftBehind(page, init.unwritten?.())}`,
            );
        }
        const badAt = records.findIndex((r) => !isPlainObject(r));
        if (badAt >= 0) {
            return refuse(
                'INTEGRATION_ERROR', 502, 'record_not_object',
                `Mapping "${mapping}": record ${badAt} at "${init.recordsPath}" is ${shapeOf(records[badAt])}, not an object. ${leftBehind(page, init.unwritten?.())}`,
            );
        }
        const next = !paging || paging.style === 'none' || paging.nextPath === undefined ? undefined : atPath(result, paging.nextPath);
        // A cursor sent before is refused by that name below, whatever its page holds.
        const repeatsCursor = paging?.style === 'cursor' && sentCursors.has(cursorKey(next));
        if (records.length > 0) {
            const answer: ConnectorPage = { number: page, records, rows: init.project(records, page) };
            if (paging && paging.style !== 'none' && !repeatsCursor) {
                // A cursor over a change feed may send a record twice, changed in
                // between, so its pages are compared by whole content, not by key.
                const digest = digestOf(answer, paging.style === 'cursor' ? [] : init.matchFields);
                if (readPages.has(digest)) {
                    const asked = paging.style === 'cursor'
                        ? `the cursor it was sent (query parameter '${param}')`
                        : `${param}=${String(position)}`;
                    return refuse(
                        'INTEGRATION_ERROR', 502, 'paging_not_advancing',
                        `Mapping "${mapping}": ${at} answered ${asked} with the same ${records.length} record(s) as an `
                        + `earlier page, so the read would never end. ${leftBehind(page, init.unwritten?.())} Check that the source pages by the query `
                        + `parameter '${param}'`
                        + (paging.style === 'cursor' ? '.' : '; if it answers its last page again for a page past the end, name its "more pages" '
                            + 'marker as paging.nextPath.'),
                    );
                }
                readPages.add(digest);
            }
            read += records.length;
            if (page === 1 && paging && paging.style !== 'none' && paging.nextPath !== undefined && !hasPath(result, paging.nextPath)) {
                answer.markerMissing = true;
            }
            yield answer;
        }

        if (!paging || paging.style === 'none') return;
        if (paging.style === 'cursor') {
            if (isBlankValue(next) || next === false) return;
            if (typeof next !== 'string' && typeof next !== 'number') {
                return refuse(
                    'INTEGRATION_ERROR', 502, 'paging_cursor_invalid',
                    `Mapping "${mapping}": ${at}'s result holds ${shapeOf(next)} at paging.nextPath "${paging.nextPath}", `
                    + `not a cursor (a text or a number); point nextPath at the next cursor's value. ${leftBehind(page + 1, init.unwritten?.())}`,
                );
            }
            const key = cursorKey(next);
            if (sentCursors.has(key)) {
                return refuse(
                    'INTEGRATION_ERROR', 502, 'paging_cursor_repeated',
                    `Mapping "${mapping}": ${at} answered a next cursor it had already answered at paging.nextPath "${paging.nextPath}", `
                    + `so the read would never end. ${leftBehind(page + 1, init.unwritten?.())} Check that the source reads its cursor from the query `
                    + `parameter '${paging.param}'.`,
                );
            }
            sentCursors.add(key);
            cursor = next;
            continue;
        }
        const more = paging.nextPath === undefined ? records.length > 0 : !isBlankValue(next) && Boolean(next);
        if (!more) return;
        if (records.length === 0) {
            return refuse(
                'INTEGRATION_ERROR', 502, 'paging_not_advancing',
                `Mapping "${mapping}": ${at} answered ${param}=${String(position)} with no records while paging.nextPath "${paging.nextPath}" `
                + `says there are more, so the read would never end. ${leftBehind(page, init.unwritten?.())} Point nextPath at the value the source leaves `
                + 'empty or false on its last page.',
            );
        }
    }
}
