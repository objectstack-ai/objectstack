// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The first-run checklist's conditions (objectstack#30206), as pure functions:
 * what each row offers from the browser, and when each row is done. Done is
 * read from what the server answers, never from a click, so every case here
 * is a server answer in and a verdict out.
 */

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_ORGANIZATION_NAME,
  aiProviderState,
  browserRegion,
  checklistCompletion,
  currencySuggestion,
  unsetCurrencySuggestion,
  dismissRecordKey,
  drawsOneLine,
  hasInvitedColleagues,
  isKeySet,
  isMailConfigured,
  isMailDelivering,
  isOptionalRow,
  isOrganizationNamed,
  localeOffer,
  organizationBasics,
  markDismissed,
  wasDismissed,
  NOT_SHOWN_RECORD_TTL_MS,
  markAnsweredNotShown,
  notShownRecordKey,
  wasAnsweredNotShown,
  clearStoodAside,
  markStoodAside,
  stoodAsideRecordKey,
  wasStoodAside,
  KEPT_ANSWER_TTL_MS,
  answersRecordKey,
  forgetAnswers,
  forgetAnswersOfSource,
  keepAnswer,
  keptAnswers,
  type ChecklistStorage,
} from '../firstRunChecklistLogic';
import type { ResolvedSettingValue, SettingsManifest, Specifier } from '../types';

const LOCALE_SPEC: Specifier = {
  type: 'select',
  key: 'locale',
  label: 'Default locale',
  default: 'en-US',
  options: [
    { value: 'en-US', label: 'English (US)' },
    { value: 'zh-CN', label: '中文（简体）' },
    { value: 'ja-JP', label: '日本語' },
    { value: 'es-ES', label: 'Español' },
  ],
};
const COUNTRY_SPEC: Specifier = {
  type: 'select',
  key: 'default_country',
  label: 'Default country',
  default: 'US',
  pattern: '^[A-Za-z]{2}$',
  valueDomain: 'iso_3166_alpha2',
  options: [
    { value: 'US', label: 'United States (US)' },
    { value: 'CN', label: 'China (CN)' },
  ],
};
const TIMEZONE_SPEC: Specifier = {
  type: 'select',
  key: 'timezone',
  label: 'Default timezone',
  default: 'UTC',
  valueDomain: 'iana_time_zone',
  options: [{ value: 'UTC', label: 'UTC' }],
};
const CURRENCY_SPEC: Specifier = {
  type: 'select',
  key: 'currency',
  label: 'Default currency',
  valueDomain: 'iso_4217_currency',
  options: [{ value: 'USD', label: 'US Dollar (USD)' }],
};

function manifest(specifiers: Specifier[] = [LOCALE_SPEC, COUNTRY_SPEC, TIMEZONE_SPEC, CURRENCY_SPEC]): SettingsManifest {
  return {
    namespace: 'localization',
    label: 'Localization',
    scope: 'tenant',
    writePermission: 'setup.write',
    specifiers,
  } as unknown as SettingsManifest;
}

function fromDefault(value: unknown): ResolvedSettingValue {
  return { value, source: 'default', locked: false, cascadeChain: [] } as unknown as ResolvedSettingValue;
}
function fromTenant(value: unknown): ResolvedSettingValue {
  return { value, source: 'tenant', locked: false, cascadeChain: [] } as unknown as ResolvedSettingValue;
}

const FRESH: Record<string, ResolvedSettingValue> = {
  locale: fromDefault('en-US'),
  default_country: fromDefault('US'),
  timezone: fromDefault('UTC'),
  currency: fromDefault(null),
};

describe('the browser offer: one language decides language, country and currency', () => {
  it('offers the locale option for the browser language, by exact tag, then maximized region, then sole language', () => {
    expect(localeOffer(LOCALE_SPEC, 'zh-CN')).toBe('zh-CN');
    expect(localeOffer(LOCALE_SPEC, 'zh')).toBe('zh-CN');
    expect(localeOffer(LOCALE_SPEC, 'en-GB')).toBe('en-US');
    expect(localeOffer(LOCALE_SPEC, 'fr-FR')).toBeUndefined();
    expect(localeOffer(LOCALE_SPEC, undefined)).toBeUndefined();
  });

  it('reads the country from the language, a bare language by its likely region, and never a non-country region', () => {
    expect(browserRegion('zh')).toBe('CN');
    expect(browserRegion('en-GB')).toBe('GB');
    expect(browserRegion('es-419')).toBeUndefined();
    expect(browserRegion('')).toBeUndefined();
  });

  it('pre-fills only what the write door would take, and only for unset keys', () => {
    const basics = organizationBasics(manifest(), FRESH, { language: 'zh-CN', zone: 'Asia/Shanghai' }, 'Acme');
    expect(basics.fields.map((f) => f.key)).toEqual(['locale', 'default_country', 'timezone', 'currency']);
    const offers = Object.fromEntries(basics.fields.map((f) => [f.key, f.offer]));
    expect(offers).toEqual({ locale: 'zh-CN', default_country: 'CN', timezone: 'Asia/Shanghai', currency: 'CNY' });

    const unknownZone = organizationBasics(manifest(), FRESH, { language: 'zh-CN', zone: 'Etc/Unknown' }, 'Acme');
    expect(unknownZone.fields.find((f) => f.key === 'timezone')?.offer).toBeUndefined();

    const set = organizationBasics(manifest(), { ...FRESH, timezone: fromTenant('Europe/Berlin') }, { zone: 'Asia/Shanghai' }, 'Acme');
    expect(set.fields.find((f) => f.key === 'timezone')).toMatchObject({ set: true });
    expect(set.fields.find((f) => f.key === 'timezone')?.offer).toBeUndefined();
  });
});

describe('the currency suggestion: the stored language first, then the browser (objectstack#46460)', () => {
  it('with no language stored, the browser language decides when it names a country', () => {
    expect(currencySuggestion(FRESH, { language: 'zh-CN' })).toBe('CNY');
    expect(currencySuggestion(FRESH, { language: 'en-GB' })).toBe('GBP');
    expect(currencySuggestion(FRESH, { language: 'es-419' })).toBeUndefined();
    expect(currencySuggestion(FRESH, {})).toBeUndefined();
  });

  it('a stored language decides before the browser: an environment built with its creator\'s language and no currency', () => {
    const built = { ...FRESH, locale: fromTenant('de-DE') };
    expect(currencySuggestion(built, { language: 'zh-CN' })).toBe('EUR');
    expect(currencySuggestion(built, {})).toBe('EUR');
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('de-CH') }, { language: 'de-DE' })).toBe('CHF');
  });

  it('the platform default language is not a stored one', () => {
    expect(currencySuggestion({ ...FRESH, locale: fromDefault('en-US') }, { language: 'ja-JP' })).toBe('JPY');
  });

  it('a stored language without a country takes the browser\'s when that speaks the same language with one', () => {
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('en') }, { language: 'en-GB' })).toBe('GBP');
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('es-419') }, { language: 'es-MX' })).toBe('MXN');
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('de') }, { language: 'de-CH' })).toBe('CHF');
    // Another language's browser says nothing about this organization.
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('es') }, { language: 'ja-JP' })).toBeUndefined();
  });

  it('with no country on either side nothing is suggested, unless the language is one country\'s', () => {
    for (const bare of ['en', 'es', 'de', 'fr', 'pt', 'ar', 'ru']) {
      expect(currencySuggestion({ ...FRESH, locale: fromTenant(bare) }, { language: bare }), bare).toBeUndefined();
      expect(currencySuggestion({ ...FRESH, locale: fromTenant(bare) }, {}), bare).toBeUndefined();
      expect(currencySuggestion(FRESH, { language: bare }), bare).toBeUndefined();
    }
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('ja') }, {})).toBe('JPY');
    expect(currencySuggestion({ ...FRESH, locale: fromTenant('zh') }, { language: 'en' })).toBe('CNY');
    expect(currencySuggestion(FRESH, { language: 'ko' })).toBe('KRW');
    expect(currencySuggestion(FRESH, { language: 'not a tag' })).toBeUndefined();
  });

  it('the Localization page is offered it only for an unset, unpinned currency the write door would take', () => {
    expect(unsetCurrencySuggestion(manifest(), FRESH, { language: 'zh-CN' })).toBe('CNY');
    expect(unsetCurrencySuggestion(manifest(), { ...FRESH, currency: fromTenant('USD') }, { language: 'zh-CN' })).toBeUndefined();
    const pinned = { ...FRESH, currency: { ...fromDefault(null), locked: true } as ResolvedSettingValue };
    expect(unsetCurrencySuggestion(manifest(), pinned, { language: 'zh-CN' })).toBeUndefined();
    expect(unsetCurrencySuggestion(manifest(), FRESH, { language: 'es-419' })).toBeUndefined();
    expect(unsetCurrencySuggestion(manifest([LOCALE_SPEC]), FRESH, { language: 'zh-CN' })).toBeUndefined();
  });
});

describe('done is read from the resolved value', () => {
  it('a key with a platform default is set once a rung other than the default holds it', () => {
    expect(isKeySet('timezone', fromDefault('UTC'))).toBe(false);
    expect(isKeySet('timezone', fromTenant('UTC'))).toBe(true);
    expect(isKeySet('locale', { ...fromDefault('en-US'), source: 'env', locked: true } as ResolvedSettingValue)).toBe(true);
  });

  it('the currency, which has no platform default, is set once any rung holds a value', () => {
    expect(isKeySet('currency', fromDefault(null))).toBe(false);
    expect(isKeySet('currency', fromDefault(''))).toBe(false);
    expect(isKeySet('currency', fromDefault('EUR'))).toBe(true);
    expect(isKeySet('currency', fromTenant('CNY'))).toBe(true);
  });

  it('the basics are done once the organization has a name of its own and every key is set (objectstack#36739)', () => {
    const allSet = {
      locale: fromTenant('zh-CN'),
      default_country: fromTenant('CN'),
      timezone: fromTenant('Asia/Shanghai'),
      currency: fromTenant('CNY'),
    };
    expect(organizationBasics(manifest(), allSet, {}, 'Acme')).toMatchObject({ named: true, done: true });
    // One key left unset keeps the one row open.
    expect(organizationBasics(manifest(), { ...allSet, currency: fromDefault(null) }, {}, 'Acme').done).toBe(false);
    // CONTROL: every key set, the name the platform gave it: not done.
    expect(organizationBasics(manifest(), allSet, {}, DEFAULT_ORGANIZATION_NAME)).toMatchObject({ named: false, done: false });
    expect(organizationBasics(manifest(), allSet, {}, '  ').done).toBe(false);
  });

  it('a key the manifest retired is no field of the form, and does not hold the row open', () => {
    const noCountry = organizationBasics(
      manifest([LOCALE_SPEC, TIMEZONE_SPEC, CURRENCY_SPEC]),
      { ...FRESH, locale: fromTenant('zh-CN'), timezone: fromTenant('UTC'), currency: fromTenant('CNY') },
      {},
      'Acme',
    );
    expect(noCountry.fields.map((f) => f.key)).toEqual(['locale', 'timezone', 'currency']);
    expect(noCountry.done).toBe(true);
  });

  it('mail is done only when a delivering provider has a From address, and SMTP a host', () => {
    expect(isMailConfigured({ provider: fromDefault('smtp') })).toBe(false);
    expect(isMailConfigured({ provider: fromTenant('log'), from_email: fromTenant('a@b.co') })).toBe(false);
    expect(isMailConfigured({ provider: fromTenant('smtp'), from_email: fromTenant('a@b.co') })).toBe(false);
    expect(
      isMailConfigured({ provider: fromTenant('smtp'), from_email: fromTenant('a@b.co'), smtp_host: fromTenant('mx') }),
    ).toBe(true);
    expect(isMailConfigured({ provider: fromTenant('resend'), from_email: fromTenant('a@b.co') })).toBe(true);
  });

  it('mail follows the provider the running system states (live.provider), the saved values only without that statement', () => {
    const saved = { provider: fromTenant('smtp'), from_email: fromTenant('a@b.co'), smtp_host: fromTenant('mx') };
    // Configured through the deployment's environment: nothing saved, still delivering.
    expect(isMailDelivering({ values: {}, live: { provider: { value: 'smtp', source: 'environment' } } })).toBe(true);
    expect(isMailDelivering({ values: {}, live: { provider: { value: 'resend', source: 'settings' } } })).toBe(true);
    // The development log delivers nothing: not done, even over saved values that would pass.
    expect(isMailDelivering({ values: saved, live: { provider: { value: null, source: 'none' } } })).toBe(false);
    // CONTROL: no statement, so the saved values decide, as before.
    expect(isMailDelivering({ values: saved })).toBe(true);
    expect(isMailDelivering({ values: { provider: fromTenant('log'), from_email: fromTenant('a@b.co') } })).toBe(false);
    expect(isMailDelivering({ values: saved, live: {} })).toBe(true);
    expect(isMailDelivering({ values: {}, live: {} })).toBe(false);
  });

  it('the organization is named once it no longer carries the platform name', () => {
    expect(DEFAULT_ORGANIZATION_NAME).toBe('Default Organization');
    expect(isOrganizationNamed('Default Organization')).toBe(false);
    expect(isOrganizationNamed('  Default Organization ')).toBe(false);
    expect(isOrganizationNamed('')).toBe(false);
    expect(isOrganizationNamed(undefined)).toBe(false);
    expect(isOrganizationNamed('Acme')).toBe(true);
  });

  it('colleagues are invited once there is a second member or a pending invitation', () => {
    expect(hasInvitedColleagues([{}], [])).toBe(false);
    expect(hasInvitedColleagues([{}], [{ status: 'canceled' }, { status: 'accepted' }])).toBe(false);
    expect(hasInvitedColleagues([{}], [{ status: 'pending' }])).toBe(true);
    expect(hasInvitedColleagues([{}, {}], [])).toBe(true);
  });
});

describe('hiding the checklist is a per-device record, per workspace and user', () => {
  function memory(): ChecklistStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }

  it('keys the record on both ids, and reads it back', () => {
    const storage = memory();
    const key = dismissRecordKey('org_1', 'u_admin');
    expect(key).toBe('os:first-run-checklist:org_1:u_admin');
    expect(wasDismissed(storage, key)).toBe(false);
    expect(markDismissed(storage, key)).toBe(true);
    expect(wasDismissed(storage, key)).toBe(true);
    expect(wasDismissed(storage, dismissRecordKey('org_2', 'u_admin'))).toBe(false);
  });

  it('storage that cannot be read shows the checklist rather than hiding it', () => {
    const broken: ChecklistStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(wasDismissed(broken, 'k')).toBe(false);
    expect(wasDismissed(undefined, 'k')).toBe(false);
    expect(markDismissed(broken, 'k')).toBe(false);
  });
});

describe('"not shown" is a per-device answer, per workspace, user and capability set, for a day (objectstack#37182)', () => {
  function memory(): ChecklistStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }
  const HELD = 'setup.access\nsetup.write';
  const T0 = Date.UTC(2026, 10, 25, 2, 0, 0);

  it('keys the record on both ids, apart from the dismiss record, and reads it back for the same capability set', () => {
    const storage = memory();
    const key = notShownRecordKey('org_1', 'u_owner');
    expect(key).toBe('os:first-run-checklist-not-shown:org_1:u_owner');
    expect(key).not.toBe(dismissRecordKey('org_1', 'u_owner'));
    expect(wasAnsweredNotShown(storage, key, HELD, T0)).toBe(false);
    expect(markAnsweredNotShown(storage, key, HELD, T0)).toBe(true);
    expect(wasAnsweredNotShown(storage, key, HELD, T0 + 1000)).toBe(true);
    expect(wasAnsweredNotShown(storage, notShownRecordKey('org_2', 'u_owner'), HELD, T0 + 1000)).toBe(false);
  });

  it('a changed capability set reads again', () => {
    const storage = memory();
    const key = notShownRecordKey('org_1', 'u_owner');
    markAnsweredNotShown(storage, key, HELD, T0);
    expect(wasAnsweredNotShown(storage, key, `${HELD}\nmanage_platform_settings`, T0 + 1000)).toBe(false);
    expect(wasAnsweredNotShown(storage, key, 'setup.access', T0 + 1000)).toBe(false);
  });

  it('stands for a day, then reads again; a record dated in the future reads again', () => {
    const storage = memory();
    const key = notShownRecordKey('org_1', 'u_owner');
    markAnsweredNotShown(storage, key, HELD, T0);
    expect(wasAnsweredNotShown(storage, key, HELD, T0 + NOT_SHOWN_RECORD_TTL_MS - 1)).toBe(true);
    expect(wasAnsweredNotShown(storage, key, HELD, T0 + NOT_SHOWN_RECORD_TTL_MS)).toBe(false);
    expect(wasAnsweredNotShown(storage, key, HELD, T0 - 1)).toBe(false);
  });

  it('storage that cannot be read, or a record that does not parse, reads again', () => {
    const broken: ChecklistStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(wasAnsweredNotShown(broken, 'k', HELD, T0)).toBe(false);
    expect(wasAnsweredNotShown(undefined, 'k', HELD, T0)).toBe(false);
    expect(markAnsweredNotShown(broken, 'k', HELD, T0)).toBe(false);
    const storage = memory();
    for (const raw of ['not json', 'null', '2026-11-25T00:00:00.000Z', JSON.stringify({ held: HELD }), JSON.stringify({ held: HELD, at: 'x' })]) {
      storage.data.set('k', raw);
      expect(wasAnsweredNotShown(storage, 'k', HELD, T0)).toBe(false);
    }
  });
});

describe('kept answers: per device, workspace, user and capability set, each with its own age (objectstack#42699)', () => {
  function memory(): ChecklistStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }
  const HELD = 'setup.access\nsetup.write';
  const T0 = Date.UTC(2026, 11, 23, 2, 0, 0);
  const KEY = answersRecordKey('org_1', 'u_admin');

  it('keys the record on both ids, apart from the other records', () => {
    expect(KEY).toBe('os:first-run-checklist-answers:org_1:u_admin');
    expect(new Set([KEY, dismissRecordKey('org_1', 'u_admin'), notShownRecordKey('org_1', 'u_admin'), stoodAsideRecordKey('org_1', 'u_admin')]).size).toBe(4);
  });

  it('each answer ages on its own, and forgetting one leaves the others', () => {
    const storage = memory();
    keepAnswer(storage, KEY, HELD, 'assistant', { connected: true }, T0);
    keepAnswer(storage, KEY, HELD, 'colleagues', { invited: false, actions: [] }, T0 + 1000);
    expect(keptAnswers(storage, KEY, HELD, T0 + 1000)).toEqual({
      assistant: { connected: true },
      colleagues: { invited: false, actions: [] },
    });
    expect(keptAnswers(storage, KEY, HELD, T0 + KEPT_ANSWER_TTL_MS)).toEqual({ colleagues: { invited: false, actions: [] } });
    expect(keptAnswers(storage, KEY, HELD, T0)).toEqual({ assistant: { connected: true } });
    forgetAnswers(storage, KEY, ['colleagues']);
    expect(keptAnswers(storage, KEY, HELD, T0 + 1000)).toEqual({ assistant: { connected: true } });
  });

  it.each([
    ['sys_invitation', ['assistant', 'positions']],
    ['sys_user_position', ['assistant', 'colleagues']],
    ['sys_member', ['assistant']],
    ['sys_api_key', ['colleagues', 'positions']],
    ['*', []],
    ['deal', ['assistant', 'colleagues', 'positions']],
  ])('a write to %s leaves %j, in every record this device holds', (objectName, left) => {
    const data = memory().data;
    const storage: ChecklistStorage = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      key: (i) => [...data.keys()][i] ?? null,
      get length() {
        return data.size;
      },
    };
    const keys = [KEY, answersRecordKey('org_2', 'u_two')];
    data.set('os:something-else', 'not json');
    for (const key of keys) {
      keepAnswer(storage, key, HELD, 'assistant', { connected: true }, T0);
      keepAnswer(storage, key, HELD, 'colleagues', { invited: true, actions: [] }, T0);
      keepAnswer(storage, key, HELD, 'positions', { assigned: true }, T0);
    }
    forgetAnswersOfSource(storage, objectName);
    for (const key of keys) expect(Object.keys(keptAnswers(storage, key, HELD, T0)).sort()).toEqual(left);
    expect(data.get('os:something-else')).toBe('not json');
  });

  it('a created first record has no age; one not created ages as the others do', () => {
    const storage = memory();
    keepAnswer(storage, KEY, HELD, 'firstRecord', { objects: 'deal', created: false }, T0);
    expect(keptAnswers(storage, KEY, HELD, T0 + KEPT_ANSWER_TTL_MS)).toEqual({});
    keepAnswer(storage, KEY, HELD, 'firstRecord', { objects: 'deal', created: true }, T0);
    expect(keptAnswers(storage, KEY, HELD, T0 + 1000 * KEPT_ANSWER_TTL_MS)).toEqual({ firstRecord: { objects: 'deal', created: true } });
  });

  it('another capability set is answered nothing, and its first answer replaces the record', () => {
    const storage = memory();
    keepAnswer(storage, KEY, HELD, 'assistant', { connected: true }, T0);
    expect(keptAnswers(storage, KEY, 'setup.access', T0)).toEqual({});
    keepAnswer(storage, KEY, 'setup.access', 'colleagues', { invited: true, actions: [] }, T0);
    expect(keptAnswers(storage, KEY, HELD, T0)).toEqual({});
    expect(keptAnswers(storage, KEY, 'setup.access', T0)).toEqual({ colleagues: { invited: true, actions: [] } });
  });

  it('storage that cannot be read, or a record that does not parse, is answered nothing', () => {
    const broken: ChecklistStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(keptAnswers(broken, KEY, HELD, T0)).toEqual({});
    expect(keptAnswers(undefined, KEY, HELD, T0)).toEqual({});
    expect(keepAnswer(broken, KEY, HELD, 'assistant', { connected: true }, T0)).toBe(false);
    expect(() => forgetAnswers(broken, KEY, ['assistant'])).not.toThrow();
    const storage = memory();
    for (const raw of ['not json', 'null', JSON.stringify({ held: HELD }), JSON.stringify({ held: HELD, parts: { assistant: { at: 'x', answer: { connected: true } } } })]) {
      storage.data.set(KEY, raw);
      expect(keptAnswers(storage, KEY, HELD, T0)).toEqual({});
    }
    // And is written over by the next answer.
    storage.data.set(KEY, 'not json');
    expect(keepAnswer(storage, KEY, HELD, 'assistant', { connected: true }, T0)).toBe(true);
    expect(keptAnswers(storage, KEY, HELD, T0)).toEqual({ assistant: { connected: true } });
  });
});
describe('"stood aside" is a per-device record, per workspace, user and capability set, with no expiry (objectstack#42130)', () => {
  function memory(): ChecklistStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
  }
  const HELD = 'setup.access\nsetup.write';
  const T0 = Date.UTC(2026, 11, 19, 2, 0, 0);

  it('keys the record on both ids, apart from the other two records, and reads it back for the same capability set', () => {
    const storage = memory();
    const key = stoodAsideRecordKey('org_1', 'u_admin');
    expect(key).toBe('os:first-run-checklist-stood-aside:org_1:u_admin');
    expect(key).not.toBe(dismissRecordKey('org_1', 'u_admin'));
    expect(key).not.toBe(notShownRecordKey('org_1', 'u_admin'));
    expect(wasStoodAside(storage, key, HELD)).toBe(false);
    expect(markStoodAside(storage, key, HELD, T0)).toBe(true);
    expect(wasStoodAside(storage, key, HELD)).toBe(true);
    expect(wasStoodAside(storage, stoodAsideRecordKey('org_2', 'u_admin'), HELD)).toBe(false);
  });

  it('a changed capability set reads again', () => {
    const storage = memory();
    const key = stoodAsideRecordKey('org_1', 'u_admin');
    markStoodAside(storage, key, HELD, T0);
    expect(wasStoodAside(storage, key, `${HELD}\nmanage_platform_settings`)).toBe(false);
    expect(wasStoodAside(storage, key, 'setup.access')).toBe(false);
  });

  it('cleared, it reads again; storage that cannot be read, or a record that does not parse, reads again', () => {
    const storage = memory();
    const key = stoodAsideRecordKey('org_1', 'u_admin');
    markStoodAside(storage, key, HELD, T0);
    clearStoodAside(storage, key);
    expect(wasStoodAside(storage, key, HELD)).toBe(false);
    const broken: ChecklistStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(wasStoodAside(broken, 'k', HELD)).toBe(false);
    expect(wasStoodAside(undefined, 'k', HELD)).toBe(false);
    expect(markStoodAside(broken, 'k', HELD, T0)).toBe(false);
    expect(() => clearStoodAside(broken, 'k')).not.toThrow();
    for (const raw of ['not json', 'null', '2026-12-01T00:00:00.000Z', JSON.stringify({ at: T0 })]) {
      storage.data.set('k', raw);
      expect(wasStoodAside(storage, 'k', HELD)).toBe(false);
    }
  });
});

describe('completion: the basics are required; mail, invite and both AI rows are optional (objectstack#32643, objectstack#36739)', () => {
  it('only the basics done, every optional row not: complete but not all done, and the progress counts every row', () => {
    const rows = [
      { id: 'organization_basics', done: true },
      { id: 'mail', done: false },
      { id: 'invite', done: false },
      { id: 'ai_provider', done: false },
      { id: 'connect_assistant', done: false },
    ];
    expect(checklistCompletion(rows)).toEqual({ done: 1, total: 5, complete: true, allDone: false });
  });

  it('CONTROL: the basics not done keep it open, whatever the optional rows say', () => {
    const rows = [
      { id: 'organization_basics', done: false },
      { id: 'mail', done: true },
      { id: 'invite', done: true },
      { id: 'ai_provider', done: true },
      { id: 'connect_assistant', done: true },
    ];
    expect(checklistCompletion(rows)).toEqual({ done: 4, total: 5, complete: false, allDone: false });
  });

  it('exactly these five rows are optional on the platform', () => {
    for (const id of ['mail', 'invite', 'assign_positions', 'ai_provider', 'connect_assistant']) expect(isOptionalRow(id)).toBe(true);
    for (const id of ['organization_basics', 'first_app', 'first_record']) expect(isOptionalRow(id)).toBe(false);
  });

  it('every row done, optional ones included: all done (objectstack#39042)', () => {
    const rows = [
      { id: 'organization_basics', done: true },
      { id: 'mail', done: true },
      { id: 'invite', done: true },
      { id: 'ai_provider', done: true },
      { id: 'connect_assistant', done: true },
    ];
    expect(checklistCompletion(rows)).toEqual({ done: 5, total: 5, complete: true, allDone: true });
  });

  it('no row drawn: complete and all done, nothing to count', () => {
    expect(checklistCompletion([])).toEqual({ done: 0, total: 0, complete: true, allDone: true });
  });
});

describe('in use is read from the stated source, never from a null value (objectstack#34749)', () => {
  // A host's own transport, which no option names, is stated `{ value: null, source: 'environment' }`.
  const HOST_OWN = { value: null, source: 'environment' } as const;
  const SAVED = { provider: fromTenant('smtp'), from_email: fromTenant('a@b.co'), smtp_host: fromTenant('mx') };

  it('mail: environment with a null value delivers; none does not; settings with an empty value does not', () => {
    expect(isMailDelivering({ values: {}, live: { provider: HOST_OWN } })).toBe(true);
    expect(isMailDelivering({ values: {}, live: { provider: { value: null, source: 'none' } } })).toBe(false);
    expect(isMailDelivering({ values: SAVED, live: { provider: { value: '', source: 'settings' } } })).toBe(false);
  });

  it('mail: saved values that would pass, under a host-own transport, read done from the statement', () => {
    expect(isMailConfigured(SAVED)).toBe(true);
    expect(isMailDelivering({ values: SAVED, live: { provider: HOST_OWN } })).toBe(true);
    // The statement decides, not the saved values: the same host-own statement over nothing that would pass.
    expect(isMailDelivering({ values: { provider: fromTenant('log') }, live: { provider: HOST_OWN } })).toBe(true);
  });

  it('CONTROL mail: a payload without the statement still falls back to the saved values', () => {
    expect(isMailDelivering({ values: SAVED })).toBe(true);
    expect(isMailDelivering({ values: {} })).toBe(false);
  });

  const AI_MANIFEST = {
    namespace: 'ai',
    label: 'AI',
    scope: 'global',
    writePermission: 'manage_platform_settings',
    specifiers: [{ type: 'select', key: 'provider', label: 'Provider', options: [{ value: 'openai', label: 'OpenAI' }] }],
  } as unknown as SettingsManifest;

  it('ai: environment with a null value is done, its source kept, with no option to name it by', () => {
    expect(aiProviderState({ manifest: AI_MANIFEST, live: { provider: HOST_OWN } })).toEqual({
      done: true,
      value: null,
      source: 'environment',
    });
  });

  it('ai: none is not done', () => {
    expect(aiProviderState({ manifest: AI_MANIFEST, live: { provider: { value: null, source: 'none' } } })).toEqual({
      done: false,
      value: null,
      source: 'none',
    });
  });

  it('CONTROL ai: a provider named by an option keeps its value, source and label', () => {
    expect(aiProviderState({ manifest: AI_MANIFEST, live: { provider: { value: 'openai', source: 'environment' } } })).toEqual({
      done: true,
      value: 'openai',
      source: 'environment',
      optionLabel: 'OpenAI',
    });
  });
});

describe('above the page the card folds to one line once two rows or fewer are left', () => {
  const rows = (left: number, done = 4) => [
    ...Array.from({ length: done }, (_, i) => ({ done: true, id: `d${i}` })),
    ...Array.from({ length: left }, (_, i) => ({ done: false, id: `l${i}` })),
  ];

  it('one or two rows left, optional ones counted alike: one line', () => {
    expect(drawsOneLine(rows(1))).toBe(true);
    expect(drawsOneLine(rows(2))).toBe(true);
  });

  it('CONTROL: three rows left, or none, draws no line', () => {
    expect(drawsOneLine(rows(3))).toBe(false);
    expect(drawsOneLine(rows(0))).toBe(false);
  });
});
