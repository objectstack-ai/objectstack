// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { II18nService } from '@objectstack/spec/contracts';

/** The part of a plugin context this reads; structural, as this package's plugins declare theirs. */
interface TranslationHost {
    /** Absent when a host drives `init()` with a context that carries no hook seam. */
    hook?(event: string, handler: () => Promise<void>): void;
    getService<T>(name: string): T;
}

/**
 * ADR-0029 D8 — contribute this package's object translations to the i18n
 * service on `kernel:ready` (the i18n plugin may register after the caller).
 *
 * Two plugins of this package register one object each and either may be
 * mounted without the other, so each calls this beside its registration and
 * loads the whole bundle. Both mounted loads it twice: `loadTranslations`
 * merges, so the second load writes the same strings again. Best-effort: a
 * kernel with no i18n service serves the authored English labels.
 */
export function contributeObjectTranslations(ctx: TranslationHost): void {
    ctx.hook?.('kernel:ready', async () => {
        try {
            const i18n = ctx.getService<II18nService>('i18n');
            if (typeof i18n?.loadTranslations !== 'function') return;
            const { CloudConnectionTranslations } = await import('./index.js');
            for (const [locale, data] of Object.entries(CloudConnectionTranslations)) {
                i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
        } catch { /* i18n optional */ }
    });
}
