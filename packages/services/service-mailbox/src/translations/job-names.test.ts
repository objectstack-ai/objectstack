// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { MAILBOX_SYNC_JOB } from '../mailbox-service-plugin.js';
import { MailboxTranslations } from './index.js';

/**
 * #45905 — Setup's Job Runs list looks the job up under `jobName_` and its
 * STORED name, so a renamed job without its entry reads as a machine name again.
 */
describe('#45905 — the mailbox sync has a name in every shipped language', () => {
  const id = `jobName_${MAILBOX_SYNC_JOB}`;
  const names = Object.entries(MailboxTranslations).map(([locale, data]) => [locale, data.messages?.[id]] as const);

  it('eleven languages, each its own words', () => {
    expect(names).toHaveLength(11);
    for (const [locale, name] of names) expect(name, locale).toMatch(/\S/);
    expect(new Set(names.map(([, name]) => name)).size).toBe(names.length);
  });
});
