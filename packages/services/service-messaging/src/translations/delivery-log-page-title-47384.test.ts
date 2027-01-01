// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's Delivery Log entry and the page it opens have one name in every language.
 *
 * The menu label lives in `@objectstack/platform-objects`' app bundles and the
 * page title is `sys_notification_delivery`'s plural label in this package's bundle, so
 * a rename of one side leaves the other behind. A rename moves both.
 */

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { MessagingTranslations } from './index.js';

type NavCopy = { apps?: { setup?: { navigation?: Record<string, { label?: string }> } } };
type ObjectCopy = { objects?: Record<string, { label?: string; pluralLabel?: string }> };

describe('Delivery Log: the Setup menu entry and the page title use one name', () => {
  it.each(Object.keys(MessagingTranslations))('%s', (locale) => {
    const menu = (SetupAppTranslations[locale] as NavCopy | undefined)?.apps?.setup?.navigation?.nav_notifications?.label;
    const page = (MessagingTranslations[locale] as ObjectCopy | undefined)?.objects?.sys_notification_delivery?.pluralLabel;
    expect(menu, `${locale} menu label`).toBeTruthy();
    expect({ locale, page }).toEqual({ locale, page: menu });
  });
});
