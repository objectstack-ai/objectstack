import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import en from '../locales/en.js';
import zhHans from '../locales/zh-Hans.js';

/**
 * The Approvals Inbox's hint on its quick-decision buttons, for a request whose
 * step declares decision outputs (`approvalsInbox.needsDecisionInputs`, #2829).
 *
 * It lived only as the call site's inline English default. The call-site gate
 * checks the `approvalsInbox.` family by prefix only, so no pack held the key
 * and every language read the hint in English. Every pack holds it now
 * (`all-locales-key-parity.test.ts` keeps the other ten in step with `en`).
 * These cases pin `en` to the inline default, so the two cannot drift.
 */
const PAGE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../apps/console/src/pages/system/ApprovalsInboxPage.tsx',
);

describe('approvalsInbox.needsDecisionInputs', () => {
  it('is in the English pack, equal to every inline default the inbox writes for it', () => {
    const source = readFileSync(PAGE, 'utf8');
    const defaults = [...source.matchAll(/tr\(\s*'needsDecisionInputs',\s*'([^']*)'/g)].map((m) => m[1]);
    expect(defaults.length).toBeGreaterThan(0);
    for (const inline of defaults) expect(en.approvalsInbox.needsDecisionInputs).toBe(inline);
  });

  it('reads in Chinese for a Chinese member, not in English', () => {
    expect(zhHans.approvalsInbox.needsDecisionInputs).toBeTruthy();
    expect(zhHans.approvalsInbox.needsDecisionInputs).not.toBe(en.approvalsInbox.needsDecisionInputs);
  });
});
