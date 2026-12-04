// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The organization's Access Policy page (`access_policy`) is a stricter
 * overlay of the deployment's Sign-in Methods page (`auth`): each setting it
 * shares with that page is the same setting, narrowed for one organization.
 * An administrator who reads both pages compares the two values, so a shared
 * setting carries ONE label on both pages, in its wording and its punctuation.
 *
 * English (the manifests) holds this already. zh-CN had drifted apart on every shared key
 * (闲置超时(分钟) beside 空闲超时（分钟）, with half-width parentheses on one page
 * only); this pins it to the English invariant.
 *
 * Only these two locales are pinned. Other shipped bundles still label some
 * shared keys differently on the two pages; each joins the list once aligned.
 */

import { describe, expect, it } from 'vitest';
import type { SettingsManifest } from '@objectstack/spec/system';
import { authSettingsManifest, accessPolicySettingsManifest } from '../manifests/index.js';
import { zhCN } from './index.js';

/** `key -> label` of a manifest's settings (its groups carry no key). */
function manifestLabels(manifest: SettingsManifest): Map<string, string> {
  const specifiers = (manifest as unknown as { specifiers: Array<{ key?: string; label?: string }> }).specifiers;
  return new Map(
    specifiers
      .filter((s): s is { key: string; label: string } => typeof s.key === 'string' && typeof s.label === 'string')
      .map((s) => [s.key, s.label]),
  );
}

const deploymentEn = manifestLabels(authSettingsManifest);
const organizationEn = manifestLabels(accessPolicySettingsManifest);
const sharedKeys = [...organizationEn.keys()].filter((key) => deploymentEn.has(key));

function bundleLabel(bundle: unknown, page: 'auth' | 'access_policy', key: string): unknown {
  const settings = (bundle as { settings: Record<string, { keys: Record<string, { label?: unknown }> }> }).settings;
  return settings[page].keys[key]?.label;
}

describe('access_policy labels its shared settings as auth does', () => {
  it('the overlay shares the session and network settings with the deployment page', () => {
    // The sweeps below are blind if the pages stop sharing keys; hold the set they read.
    expect(sharedKeys).toEqual(
      expect.arrayContaining([
        'allowed_ip_ranges',
        'session_idle_timeout_minutes',
        'session_absolute_max_hours',
        'max_concurrent_sessions_per_user',
      ]),
    );
  });

  it.each(sharedKeys)('en (the manifests): %s has one label on both pages', (key) => {
    expect(organizationEn.get(key)).toBe(deploymentEn.get(key));
  });

  it.each(sharedKeys)('zh-CN: %s has one label on both pages', (key) => {
    const deployment = bundleLabel(zhCN, 'auth', key);
    expect(typeof deployment).toBe('string');
    expect(bundleLabel(zhCN, 'access_policy', key)).toBe(deployment);
  });
});
