// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every request this transport serves has one id, made here and nowhere else.
 *
 * The id used to be made by the wrapper the runtime dispatcher puts around its
 * own routes, so a route any other plugin mounted (settings, the data API,
 * storage) had none: its answer named no id, and what it stored about the
 * request could not either. The transport is the one layer every request
 * passes, whoever registered the handler.
 *
 * Both HTTP doors install it, `HonoHttpServer` in its constructor and
 * `createHonoApp` (`@objectstack/hono`) on the app it builds, outside every
 * gate and route, so a refusal, a rendered throw and the not-found answer carry the id
 * as a served route does. The rule for a valid id is
 * `@objectstack/observability`'s `resolveRequestId`.
 */
import type { Context, Hono } from 'hono';
import { resolveRequestId } from '@objectstack/observability';
import type { RequestIdOptions } from '@objectstack/spec/contracts';

const DEFAULT_REQUEST_ID_HEADER = 'X-Request-Id';

export interface RequestIds {
    /** {@link IHttpServer.configureRequestId}. */
    configure(options: RequestIdOptions): void;
    /** The id of the request `c` serves. */
    of(c: Context): string | undefined;
}

export function installRequestId(app: Hono): RequestIds {
    let header = DEFAULT_REQUEST_ID_HEADER;
    let generate: (() => string) | undefined;
    const ids = new WeakMap<object, string>();

    app.use('*', async (c, next) => {
        const id = resolveRequestId({ 'x-request-id': c.req.header('x-request-id') }, generate);
        ids.set(c, id);
        try {
            // On the request too, so one that passes a second lane (an app
            // mounted inside another, which may hand it a rebuilt `Request`)
            // finds this id there and keeps it.
            c.req.raw.headers.set('x-request-id', id);
        } catch {
            // A runtime whose request headers are immutable: a mounted app
            // that gets no id from the caller then makes its own, and the
            // outer lane's is the one answered.
        }
        await next();
        try {
            // In place, so the answer is not rebuilt for one header.
            c.res.headers.set(header, id);
        } catch {
            // A response whose headers are immutable (a passed-through
            // `fetch`, `Response.redirect`): Hono rebuilds it.
            c.header(header, id);
        }
    });

    return {
        configure(options) {
            if (options.header !== undefined) header = options.header;
            if (options.generate !== undefined) generate = options.generate;
        },
        of: (c) => ids.get(c),
    };
}
