// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The organization's Access Policy page (`access_policy`) is a stricter
 * overlay of the deployment's Sign-in Methods page (`auth`): each setting it
 * shares with that page is the same setting, narrowed for one organization.
 * An administrator who reads both pages compares the two values, so a shared
 * setting carries ONE label on both pages, in its wording and its punctuation.
 *
 * English holds this already. zh-CN had drifted apart on every shared key
 * (闲置超时(分钟) beside 空闲超时（分钟）, with half-width parentheses on one page
 * only); this pins it to the English invariant.
 *
 * Only these two locales are pinned. Other shipped bundles still label some
 * shared keys differently on the two pages; each joins the list once aligned.
 */

import { describe, expect, it } from 'vitest';
import { en, zhCN } from './index.js';

type Keys = Record<string, { label?: unknown }>;

function sharedLabelPairs(bundle: unknown): Array<[string, unknown, unknown]> {
  const settings = (bundle as { settings: Record<string, { keys: Keys }> }).settings;
  const deployment = settings.auth.keys;
  const organization = settings.access_policy.keys;
  return Object.keys(organization)
    .filter((key) => key in deployment)
    .map((key) => [key, deployment[key].label, organization[key].label]);
}

describe('access_policy labels its shared settings as auth does', () => {
  it('the overlay shares the session and network settings with the deployment page', () => {
    // The sweep below is blind if the pages stop sharing keys; hold the set it reads.
    expect(sharedLabelPairs(en).map(([key]) => key)).toEqual(
      expect.arrayContaining([
        'allowed_ip_ranges',
        'session_idle_timeout_minutes',
        'session_absolute_max_hours',
        'max_concurrent_sessions_per_user',
      ]),
    );
  });

  it.each([
    ['en', en],
    ['zh-CN', zhCN],
  ])('%s: each shared key has one label on both pages', (_locale, bundle) => {
    const pairs = sharedLabelPairs(bundle);
    expect(pairs.length).toBeGreaterThanOrEqual(4);
    for (const [key, deployment, organization] of pairs) {
      expect(typeof deployment, key).toBe('string');
      expect(organization, key).toBe(deployment);
    }
  });
});
