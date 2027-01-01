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
    /**
     * {@link IHttpServer.configureRequestId}. Answers `false` when `header` is
     * no valid header name: the id is then sent on `X-Request-Id`, because a
     * name that cannot be written would fail every request.
     */
    configure(options: RequestIdOptions): boolean;
    /** The id of the request `c` serves. */
    of(c: Context): string | undefined;
    /** Put the id of `request` on an answer made outside the app. */
    stamp(request: Request, response: Response): Response;
}

/**
 * Whether the pair can be sent at all. A host's generator may return a value
 * no header can carry: its request is then answered without one, not failed.
 */
function isHeader(name: string, value: string): boolean {
    try {
        new Headers().set(name, value);
        return true;
    } catch {
        return false;
    }
}

export function installRequestId(app: Hono): RequestIds {
    let header = DEFAULT_REQUEST_ID_HEADER;
    let generate: (() => string) | undefined;
    const ids = new WeakMap<object, string>();

    app.use('*', async (c, next) => {
        const id = resolveRequestId({ 'x-request-id': c.req.header('x-request-id') }, generate);
        ids.set(c, id);
        ids.set(c.req.raw, id);
        try {
            // On the request too, so one that passes a second lane (an app
            // mounted inside another, which may hand it a rebuilt `Request`)
            // finds this id there and keeps it.
            c.req.raw.headers.set('x-request-id', id);
        } catch {
            // A runtime whose request headers are immutable, or an id no
            // header can carry: a mounted app that gets no id from the caller
            // then makes its own, and the outer lane's is the one answered.
        }
        await next();
        if (!isHeader(header, id)) return;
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
            if (options.generate !== undefined) generate = options.generate;
            if (options.header === undefined) return true;
            const valid = isHeader(options.header, 'x');
            header = valid ? options.header : DEFAULT_REQUEST_ID_HEADER;
            return valid;
        },
        of: (c) => ids.get(c),
        stamp(request, response) {
            const id = ids.get(request);
            if (id !== undefined && isHeader(header, id)) response.headers.set(header, id);
            return response;
        },
    };
}
