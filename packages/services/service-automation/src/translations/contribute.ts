// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import type { II18nService } from '@objectstack/spec/contracts';

/**
 * ADR-0029 D8 — contribute this package's object translations to the i18n
 * service on `kernel:ready`: the i18n plugin may register after the caller, and
 * the caller may register its objects as late as its `start()`, which makes this call.
 *
 * Loading the bundle twice is harmless: `loadTranslations` merges, so a second
 * load writes the same strings again. Best-effort: a kernel with no i18n
 * service serves the authored English labels.
 */
export function contributeObjectTranslations(ctx: PluginContext): void {
    ctx.hook('kernel:ready', async () => {
        try {
            const i18n = ctx.getService<II18nService>('i18n');
            if (typeof i18n?.loadTranslations !== 'function') return;
            const { AutomationTranslations } = await import('./index.js');
            for (const [locale, data] of Object.entries(AutomationTranslations)) {
                i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
        } catch { /* i18n optional */ }
    });
}
