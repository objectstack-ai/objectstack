// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The host's per-request default for `branding.logoUrl` (#41467).
 *
 * One `RuntimeConfigPlugin` can serve many environments (a hosted shard), so
 * its static `logoUrl` cannot name a logo that differs between them. A host
 * hands `RuntimeConfigPluginConfig.resolveDefaultLogoUrl` instead, and
 * `GET /api/v1/runtime/config` asks it for each request that has no Branding
 * logo to serve. Which logo belongs to which request is the host's to know;
 * this module only judges the answer.
 *
 * Only an absolute `https:` URL is taken. The answer is drawn by a console on
 * another origin, whose document policy loads remote images over `https:`
 * alone, so a relative path would resolve against the wrong host and an
 * `http:` image would not load.
 *
 * A throw or a refused answer does not fail the request: the deployment's own
 * logo is served, and each of the two is logged once per process. No logo for
 * this request (`undefined`, `null` or an empty string) is not logged. The
 * wait is not bounded here: a resolver that never settles holds the request
 * open, so the host must bound it.
 */

/** What the resolver reads of the request. The object handed over is the HTTP server's own context. */
export interface DefaultLogoRequest {
    readonly req: {
        /** The request's absolute URL. */
        readonly url: string;
        /** A request header, by name. */
        header(name: string): string | undefined;
    };
}

/** See `RuntimeConfigPluginConfig.resolveDefaultLogoUrl`. */
export type DefaultLogoUrlResolver = (c: DefaultLogoRequest) => Promise<string | undefined> | string | undefined;

/**
 * Why `value` is not taken, in words that are safe to log, or `undefined` when
 * it is an absolute `https:` URL. The value itself is never repeated: a refused
 * address may be a whole `data:` image, or carry a signature in its query.
 */
function refusalOf(value: unknown): string | undefined {
    if (typeof value !== 'string') return `a ${typeof value}`;
    let parsed: URL;
    try { parsed = new URL(value); } catch { return 'a value that is not an absolute URL'; }
    return parsed.protocol === 'https:' ? undefined : `a ${parsed.protocol} URL`;
}

export class DefaultLogo {
    /**
     * Each kind of problem is reported once for the life of the process. Not
     * re-armed by a good answer: on a host serving many environments good and
     * bad answers alternate, and this door answers every page load.
     */
    private readonly reported = new Set<'threw' | 'refused'>();

    constructor(private readonly resolver: DefaultLogoUrlResolver) {}

    /** The host's logo for this request, or `undefined` when it has none to serve. */
    async resolve(c: DefaultLogoRequest, logger?: { warn?(message: string): void }): Promise<string | undefined> {
        let value: unknown;
        try {
            value = await this.resolver(c);
        } catch (err: any) {
            this.report('threw', `failed (${err?.message ?? err})`, logger);
            return undefined;
        }
        // No logo for this request is an ordinary answer, so it is silent.
        if (value === undefined || value === null || value === '') return undefined;
        const refusal = refusalOf(value);
        if (refusal === undefined) return new URL(value as string).href;
        this.report('refused', `answered ${refusal}, and only an absolute https: URL is served`, logger);
        return undefined;
    }

    private report(kind: 'threw' | 'refused', what: string, logger?: { warn?(message: string): void }): void {
        if (this.reported.has(kind)) return;
        this.reported.add(kind);
        // `warn`, not `error`: the console visibly shows the deployment's logo,
        // and nothing claimed to be persisted is lost.
        logger?.warn?.(
            `[RuntimeConfigPlugin] resolveDefaultLogoUrl ${what}. runtime/config serves the deployment's own `
            + 'logo for such a request (the logoUrl option, then OS_LOGO_URL). Reported once per process.',
        );
    }
}
