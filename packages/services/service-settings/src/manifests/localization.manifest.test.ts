// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { SettingsManifestSchema } from '@objectstack/spec/system';
import { localizationSettingsManifest } from './localization.manifest.js';

describe('localizationSettingsManifest', () => {
  it('parses against SettingsManifestSchema', () => {
    expect(() => SettingsManifestSchema.parse(localizationSettingsManifest)).not.toThrow();
  });

  it('declares namespace=localization, scope=tenant, version=2', () => {
    const parsed = SettingsManifestSchema.parse(localizationSettingsManifest);
    expect(parsed.namespace).toBe('localization');
    expect(parsed.scope).toBe('tenant'); // 组织级 (per-user overrides out of scope for v1)
    // 2 since four keys left (#21958): the spec's `version` contract is
    // "increment when keys are renamed/removed".
    expect(parsed.version).toBe(2);
  });

  it('defaults to UTC / en-US — preserving pre-Phase-2 behavior when nothing is set', () => {
    const specs = localizationSettingsManifest.specifiers as any[];
    const byKey = (k: string) => specs.find((s) => s.key === k);
    expect(byKey('timezone').default).toBe('UTC');
    expect(byKey('locale').default).toBe('en-US');
    // No platform default currency: a code-less currency field renders as a
    // plain number unless the workspace explicitly sets one (avoids surfacing
    // an unwanted "$"/"US$" on every amount that omits its own code).
    expect(byKey('currency').default).toBeUndefined();
    expect(byKey('fiscal_year_start').default).toBe('january');
  });

  it('timezone / currency / default_country declare the standard value domain (#5712)', () => {
    // The 2026-08-06 ruling, reading 1: the curated options are UI convenience
    // lists and the STANDARD domain is the enforcement boundary. The manifest
    // says so via `valueDomain` (#5933's vocabulary); `SettingsService`
    // enforces it on both doors. The descriptions promised these domains all
    // along — this declaration is what makes the promise true.
    const specs = localizationSettingsManifest.specifiers as any[];
    const byKey = (k: string) => specs.find((s) => s.key === k);
    expect(byKey('timezone').valueDomain).toBe('iana_time_zone');
    expect(byKey('currency').valueDomain).toBe('iso_4217_currency');
    expect(byKey('default_country').valueDomain).toBe('iso_3166_alpha2');
    // The registry-backed selects stay UNDECLARED on purpose: their tables ARE
    // the supported sets (#5131 exhaustive semantics), not standards.
    for (const key of ['locale', 'fiscal_year_start']) {
      expect(byKey(key).valueDomain, `${key} must not declare a domain`).toBeUndefined();
    }
    // And the declaration round-trips the spec parse (the enum is closed —
    // a misspelt member would throw here, not silently strip).
    const parsed = SettingsManifestSchema.parse(localizationSettingsManifest) as any;
    const parsedTz = parsed.specifiers.find((s: any) => s.key === 'timezone');
    expect(parsedTz.valueDomain).toBe('iana_time_zone');
  });

  it('every timezone option is a valid IANA zone', () => {
    const tz = (localizationSettingsManifest.specifiers as any[]).find((s) => s.key === 'timezone');
    for (const opt of tz.options) {
      expect(
        () => new Intl.DateTimeFormat('en-US', { timeZone: String(opt.value) }),
      ).not.toThrow();
    }
  });

  it('exposes the five regional keys grouped into region/finance', () => {
    const specs = localizationSettingsManifest.specifiers as any[];
    const keys = specs.filter((s) => s.key).map((s) => s.key);
    expect(keys).toEqual([
      'timezone', 'locale', 'default_country',
      'currency', 'fiscal_year_start',
    ]);
    const groups = specs.filter((s) => s.type === 'group').map((s) => s.id);
    expect(groups).toEqual(['region', 'finance']);
  });

  it('offers none of the four retired format keys, nor their empty group (#21958)', () => {
    // Ruled on objectui#11675 (B): dates, times, numbers and the first day of
    // the week follow `locale`; the four separate settings are retired, not
    // implemented. Nothing ever read them, so offering them was a form that
    // saved values with no effect. The Setup page renders exactly these
    // specifiers (`GET /api/settings/localization` serves this manifest).
    const specs = localizationSettingsManifest.specifiers as any[];
    const offered = specs.filter((s) => s.key).map((s) => s.key);
    for (const key of ['date_format', 'time_format', 'number_format', 'first_day_of_week']) {
      expect(offered, `${key} must not be offered`).not.toContain(key);
    }
    expect(specs.filter((s) => s.type === 'group').map((s) => s.id)).not.toContain('formats');
  });

  it('the timezone help names no Organization record field, now that the record\'s timezone is hidden (#39047)', () => {
    // #25347 had this help say the Organization record's Timezone field does
    // not change it. #39047 item 9 hid that field from every form, so the
    // sentence pointed at something the administrator cannot see; it is gone.
    // The help still says what the zone decides.
    const tz = (localizationSettingsManifest.specifiers as any[]).find((s) => s.key === 'timezone');
    expect(tz.description).toMatch(/^Decides what "today" means in formulas/);
    expect(tz.description).not.toMatch(/Organization record/);
  });
});
