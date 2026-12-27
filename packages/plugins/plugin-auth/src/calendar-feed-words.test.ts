// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43986] The words a calendar feed writes itself, held to the help text that
 * quotes them. `sys_calendar_feed.record_url_base` tells an administrator which
 * link the address belongs to by its words, so in every language the two are
 * one string.
 */

import { describe, expect, it } from 'vitest';
import { platformLocaleNamedBy } from '@objectstack/core';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

import { CALENDAR_FEED_OPEN_LABELS } from './calendar-feed-words.js';

/** The address field's help text, by platform language. */
const HELP_TEXTS = new Map(Object.entries(SetupAppTranslations).map(([code, bundle]) => [
  platformLocaleNamedBy(code),
  bundle?.objects?.sys_calendar_feed?.fields?.record_url_base?.help,
]));

describe('the calendar feed\'s line and the help text name one link the same way', () => {
  it.each(PLATFORM_LOCALE_TAGS)('%s', (tag) => {
    const words = CALENDAR_FEED_OPEN_LABELS[tag].replace(/\s*[:：]$/, '');
    // The line ends in a colon, which the renderer follows with the address.
    expect(CALENDAR_FEED_OPEN_LABELS[tag]).not.toBe(words);
    expect(HELP_TEXTS.get(tag)).toMatch(/[«„「“"]/);
    expect(HELP_TEXTS.get(tag)).toContain(words);
  });
});
