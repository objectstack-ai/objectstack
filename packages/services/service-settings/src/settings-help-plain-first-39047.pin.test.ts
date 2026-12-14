// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#39047 item 10 (ruling 7618467217): the Authentication, Access
// policy and Localization pages explained five fields by naming a standard
// first (BCP-47, IANA, ISO 4217, CIDR). Each help now opens with one plain
// sentence and keeps the standard and its example after it. The settings
// form renders help as a plain paragraph with no fold, so the order is the
// whole fix. Pinned for the manifest (the English face) and every pack.
import { describe, it, expect } from 'vitest';
import type { SettingsManifest } from '@objectstack/spec/system';
import { authSettingsManifest } from './manifests/auth.manifest.js';
import { accessPolicySettingsManifest } from './manifests/access-policy.manifest.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';
import { companySettingsManifest } from './manifests/company.manifest.js';
import { settingsBuiltinTranslations } from './translations/index.js';

const FIELDS: Array<[SettingsManifest, string, RegExp]> = [
  [localizationSettingsManifest, 'timezone', /IANA/],
  [localizationSettingsManifest, 'locale', /BCP-47/],
  [localizationSettingsManifest, 'currency', /ISO[ -]4217/],
  [authSettingsManifest, 'allowed_ip_ranges', /CIDR/],
  [accessPolicySettingsManifest, 'allowed_ip_ranges', /CIDR/],
];

/** The text up to and including the first sentence end (Latin, CJK or Arabic). */
function firstSentence(text: string): string {
  const m = /^.*?(?:[.!?](?=\s)|[。！？])/su.exec(text);
  return m ? m[0] : text;
}

function manifestHelp(manifest: SettingsManifest, key: string): string {
  const spec = (manifest as unknown as { specifiers: Array<{ key?: string; description?: string }> })
    .specifiers.find((s) => s.key === key);
  return spec?.description ?? '';
}

describe('settings help leads with a plain sentence (#39047 item 10)', () => {
  it.each(FIELDS.map(([m, key, std]) => [`${m.namespace}.${key}`, m, key, std] as const))(
    'manifest %s: standard after the first sentence, still named',
    (_label, manifest, key, std) => {
      const help = manifestHelp(manifest, key);
      expect(help).toMatch(std);
      expect(firstSentence(help)).not.toMatch(std);
    },
  );

  for (const [locale, bundle] of Object.entries(settingsBuiltinTranslations)) {
    it(`${locale}: every translated help of the five fields leads with a plain sentence`, () => {
      for (const [manifest, key, std] of FIELDS) {
        const help = (bundle as any)?.settings?.[manifest.namespace]?.keys?.[key]?.help as string | undefined;
        if (help === undefined) continue; // falls back to the manifest, pinned above
        expect(help, `${locale} ${manifest.namespace}.${key}`).toMatch(std);
        expect(firstSentence(help), `${locale} ${manifest.namespace}.${key}`).not.toMatch(std);
      }
    });
  }
});

// objectstack#39802: the Company page's phone help led with "E.164" while the
// field takes any text. It now says what the field is, that any format is
// accepted, and names the standard after the first sentence, the same order
// as the five helps above.
describe('the company phone help leads with a plain sentence (#39802)', () => {
  it('manifest: E.164 after the first sentence, still named', () => {
    const help = manifestHelp(companySettingsManifest, 'phone');
    expect(help).toMatch(/E\.164/);
    expect(firstSentence(help)).not.toMatch(/E\.164/);
  });

  for (const [locale, bundle] of Object.entries(settingsBuiltinTranslations)) {
    it(`${locale}: the translated phone help leads with a plain sentence`, () => {
      const help = (bundle as any)?.settings?.company?.keys?.phone?.help as string | undefined;
      if (help === undefined) return; // falls back to the manifest, pinned above
      expect(help).toMatch(/E\.164/);
      expect(firstSentence(help)).not.toMatch(/E\.164/);
    });
  }
});
