// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The body of `POST {basePath}/data/:object/export`.
 *
 * `GET {basePath}/data/:object/export` carries its whole request in the
 * address, and a filter can hold a list as long as the data makes it. Past a
 * certain length the address is refused before any handler runs (Node answers
 * 431 at 16 KB for the request line and headers together, a proxy often at
 * 8 KB), so the file cannot be had. The POST takes the same request in a JSON
 * body, as `POST {basePath}/data/:object/query` does for the list read.
 *
 * It is a second TRANSPORT, not a second export. {@link readExportRequestBody}
 * answers the caller's request with the body in the place of the query string,
 * each value as the text the GET would carry, and the route hands that to the
 * one export handler (`data-action-routes.ts`). The permission gates, the
 * closed parameter set, every value rule and the audit row are therefore the
 * GET's own, for any parameter, today's or a later one.
 *
 * A body can say what a query string cannot. Such a value is refused rather
 * than dropped, because a dropped filter exports every row:
 *
 * - `filter` and `orderby` are the GET's JSON text, or that JSON itself;
 * - `fields` and `searchFields` are the GET's comma list, or a list of names;
 * - `limit` and `page` are text or a number; `header` and `template` are text
 *   or a boolean; every other parameter is text;
 * - a parameter in the ADDRESS of the POST is refused: the body is the request.
 */

import { unknownQueryParamRefusalMessage } from './query-allowlist.js';

/**
 * The closed query-parameter set of `POST {basePath}/data/:object/export`:
 * EMPTY. **Measured**: the object is the path, the parameters are the body.
 */
export const DATA_EXPORT_POST_PARAMS: readonly string[] = [];

/** One export request, as the export handler reads it. */
export interface ExportRequestRead {
    /** The request whose `query` holds the export's parameters. */
    req: any;
    /**
     * Why the request cannot be read, for the handler to answer 400 with once
     * the caller has passed the permission gates. Absent when it can.
     */
    refusal?: string;
}

interface ValueRule {
    /** What the refusal says the parameter takes. */
    takes: string;
    /** The text the GET would carry for `value`, or `undefined` when there is none. */
    read(value: unknown): string | string[] | undefined;
}

const TEXT: ValueRule = {
    takes: 'a string',
    read: (value) => (typeof value === 'string' ? value : undefined),
};
const NUMBER: ValueRule = {
    takes: 'a number, or that number as a string',
    read: (value) => (typeof value === 'number' ? String(value) : TEXT.read(value)),
};
const FLAG: ValueRule = {
    takes: 'true or false',
    read: (value) => (typeof value === 'boolean' ? String(value) : TEXT.read(value)),
};
const JSON_VALUE: ValueRule = {
    takes: 'a JSON object or array, or that JSON as a string',
    read: (value) => (typeof value === 'object' && value !== null ? JSON.stringify(value) : TEXT.read(value)),
};
const NAME_LIST: ValueRule = {
    takes: 'a list of field names, or a comma-separated string of them',
    read: (value) => (Array.isArray(value) && value.every((name) => typeof name === 'string') ? value : TEXT.read(value)),
};

/** The parameters whose JSON form is not a plain string. Any other is {@link TEXT}. */
const VALUE_RULES: ReadonlyMap<string, ValueRule> = new Map([
    ['limit', NUMBER],
    ['page', NUMBER],
    ['header', FLAG],
    ['template', FLAG],
    ['filter', JSON_VALUE],
    ['orderby', JSON_VALUE],
    ['fields', NAME_LIST],
    ['searchFields', NAME_LIST],
]);

/** The caller's request with `query` in place of its own; everything else is read through. */
function withQuery(caller: any, query: Record<string, unknown>): any {
    return Object.create(caller, { query: { value: query, enumerable: true } });
}

/**
 * Read a `POST {basePath}/data/:object/export` as the GET would have carried
 * it. Never answers the request itself: names the export does not know stay in
 * `req.query` for the handler's own recognition gate, and every other fault is
 * the returned `refusal`. A body the transport refuses to hand over throws from
 * the read, and the transport then answers its own refusal whatever the handler
 * does, so the handler calls this only once the caller is authenticated.
 */
export function readExportRequestBody(caller: any): ExportRequestRead {
    // A request with no body asks for the export's defaults, as a GET with no
    // query string does.
    const sent: unknown = caller?.body;
    const body = sent === undefined ? {} : sent;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return {
            req: withQuery(caller, {}),
            refusal: 'The request body must be a JSON object of export parameters, for example {"format": "csv"}.',
        };
    }

    const inAddress = unknownQueryParamRefusalMessage(caller?.query, DATA_EXPORT_POST_PARAMS);
    let refusal = inAddress === undefined
        ? undefined
        : `${inAddress} Send the export's parameters in the JSON body.`;

    const query = Object.fromEntries(Object.entries(body).map(([name, value]) => {
        const rule = VALUE_RULES.get(name) ?? TEXT;
        const text = rule.read(value);
        if (text === undefined) {
            refusal ??= `The "${name}" parameter takes ${rule.takes}. Nothing was exported.`;
            return [name, value];
        }
        return [name, text];
    }));
    return refusal === undefined
        ? { req: withQuery(caller, query) }
        : { req: withQuery(caller, query), refusal };
}
