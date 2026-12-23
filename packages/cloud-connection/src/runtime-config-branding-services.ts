// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where the saved Branding settings are read from (#43846).
 *
 * `GET /api/v1/runtime/config` reads the `branding` settings from the kernel
 * the plugin is mounted on. One plugin can also serve many environments, each
 * on a kernel of its own; what an administrator saves there is in THAT
 * kernel's settings service, which the host's context never sees. Such a host
 * hands `RuntimeConfigPluginConfig.resolveBrandingServices`, and the door asks
 * it once per request, before either service is used, so the settings and the
 * logo door always belong to the same environment. Which environment a request
 * belongs to is the host's to know.
 *
 * ⛔ With the option given, the host kernel's own services are never read, not
 * even when the answer is missing or the resolver throws: they hold someone
 * else's branding. Such a request has nothing saved, and the deployment's
 * branding is served.
 *
 * The wait is not bounded here: a resolver that never settles holds the
 * request open, so the host must bound it.
 */

import type { DefaultLogoRequest } from './runtime-config-default-logo.js';

/**
 * The slice of the `settings` service this door reads. Declared structurally,
 * as `plugin-auth` declares its own: this package does not depend on
 * `@objectstack/service-settings`, and a host may register any settings
 * service. `listManifests` is how the door learns whether the namespace is
 * offered at all; a service without it is treated as not offering it, which is
 * the direction that serves no tenant data.
 */
export interface BrandingSettingsSurface {
    listManifests?(): ReadonlyArray<{ namespace?: unknown; specifiers?: ReadonlyArray<{ key?: unknown }> }>;
    getMany?(
        namespace: string,
        keys: readonly string[],
        ctx?: Record<string, unknown>,
    ): Promise<Record<string, { value?: unknown; source?: unknown } | undefined>>;
}

/** The slice of the settings plugin's `settings.branding-logo-door` service this door asks. */
export interface BrandingLogoAddressSurface {
    publicAddress?(logoUrl: string, origin: string): Promise<string | null | undefined> | string | null | undefined;
}

/** The two services one request's Branding is read from. */
export interface BrandingServices {
    readonly settings?: BrandingSettingsSurface;
    readonly logoDoor?: BrandingLogoAddressSurface;
}

/** See `RuntimeConfigPluginConfig.resolveBrandingServices`. */
export type BrandingServicesResolver = (
    c: DefaultLogoRequest,
) => Promise<BrandingServices | undefined> | BrandingServices | undefined;

/** The mounting kernel's own services: what is read when the host names none. */
export function hostBrandingServices(ctx: { getService<T>(name: string): T }): BrandingServices {
    const read = <T>(name: string): T | undefined => {
        try { return ctx.getService<T>(name); } catch { return undefined; }
    };
    return {
        settings: read<BrandingSettingsSurface>('settings'),
        logoDoor: read<BrandingLogoAddressSurface>('settings.branding-logo-door'),
    };
}

export class RequestBrandingServices {
    /**
     * Each kind of problem is reported once for the life of the process. Not
     * re-armed by a good read, as the single-kernel report is: on a host
     * serving many environments good and failed reads alternate, and this door
     * is anonymous and answers every page load.
     */
    private readonly reported = new Set<'resolver' | 'read'>();

    constructor(private readonly resolver: BrandingServicesResolver) {}

    /**
     * This request's services; empty when the host names none or its resolver
     * throws. Both are read off the answer inside the `try`, so an answer that
     * throws when read is a resolver that threw, not a failed request.
     */
    async resolve(c: DefaultLogoRequest, logger?: { warn?(message: string): void }): Promise<BrandingServices> {
        try {
            const { settings, logoDoor } = (await this.resolver(c)) ?? {};
            return { settings, logoDoor };
        } catch (err: any) {
            this.report('resolver', `resolveBrandingServices failed (${err?.message ?? err})`, logger);
            return {};
        }
    }

    /** The settings service this resolver answered could not be read. */
    reportReadFailure(err: any, logger?: { warn?(message: string): void }): void {
        this.report('read', `could not read the Branding settings resolveBrandingServices answered (${err?.message ?? err})`, logger);
    }

    private report(kind: 'resolver' | 'read', what: string, logger?: { warn?(message: string): void }): void {
        if (this.reported.has(kind)) return;
        this.reported.add(kind);
        // `warn`, not `error`: the console visibly shows the deployment's
        // branding, and nothing claimed to be persisted is lost.
        logger?.warn?.(
            `[RuntimeConfigPlugin] ${what}. runtime/config serves the deployment's own branding for such a request `
            + '(the host options, then OS_PRODUCT_NAME / OS_LOGO_URL / OS_BRAND_COLOR). Reported once per process.',
        );
    }
}
