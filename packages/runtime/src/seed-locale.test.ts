// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { describeSeedLocale } from './seed-locale';
import type { ResolvedBootSeedLocale, ResolvedSeedLocale } from './index';

/**
 * [#40731] Direct pins on `describeSeedLocale`, the log-line text every seed
 * path prints. #39021 added the boot answer's `host-override`; the text for the
 * older sources did not change and had no pin of its own until now.
 */
describe('describeSeedLocale', () => {
    it('names an unresolved locale as the unrestricted load', () => {
        expect(describeSeedLocale(undefined)).toBe('none (every dataset loads)');
    });

    it.each<[ResolvedSeedLocale, string]>([
        [{ locale: 'zh-CN', source: 'organization-setting' }, "zh-CN (the organization's Localization setting)"],
        [{ locale: 'de', source: 'user' }, "de (the user's language)"],
        [{ locale: 'en', source: 'app-default' }, "en (the app's i18n.defaultLocale)"],
    ])('names the install-path rung %j', (resolved, text) => {
        expect(describeSeedLocale(resolved)).toBe(text);
    });

    it.each<[ResolvedBootSeedLocale, string]>([
        [{ locale: 'zh-CN', source: 'host-override' }, "zh-CN (the host's OS_SEED_LOCALE)"],
        [{ locale: 'en', source: 'app-default' }, "en (the app's i18n.defaultLocale)"],
    ])('names the boot answer %j', (resolved, text) => {
        expect(describeSeedLocale(resolved)).toBe(text);
    });
});
