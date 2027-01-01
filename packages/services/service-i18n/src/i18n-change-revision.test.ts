// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D2] Each translation engine counts its own changes.
 *
 * One table-driven battery, run over both in-repo engines: `FileI18nAdapter`
 * (this package) and the object `createMemoryI18n` returns (`@objectstack/core`,
 * the kernel's fallback for the i18n slot). For each engine, every row of its
 * method-kind table is called once on a seeded engine:
 *
 * - a `write` row moves `revision`, and the next answer shows the change;
 * - a `read` row leaves `revision` alone, and every answer as it was.
 *
 * The `read` half is what catches a write filed as a read: the call would
 * change an answer while the counter stays put. The `CALLS` tables are
 * `Record`s over the same method names as the kind tables, so a new public
 * method fails the type check here too until it has a call.
 */

import { describe, expect, it } from 'vitest';
import { createMemoryI18n, MEMORY_I18N_METHOD_KINDS, type MemoryI18nMethodName } from '@objectstack/core';
import {
  FILE_I18N_ADAPTER_METHOD_KINDS,
  FileI18nAdapter,
  type FileI18nAdapterMethodName,
} from './file-i18n-adapter.js';

type MemoryI18n = ReturnType<typeof createMemoryI18n>;

/** The methods both engines share; each engine's seed and probes go through these. */
type Shared = Pick<
  FileI18nAdapter,
  | 't'
  | 'getTranslations'
  | 'getAuthoredTranslations'
  | 'getLocales'
  | 'getDefaultLocale'
  | 'getSourceLocale'
  | 'getPackageSourceLocale'
  | 'loadTranslations'
  | 'replacePackageTranslations'
  | 'replaceAuthoredTranslations'
  | 'setSupportedLocales'
  | 'setDefaultLocale'
  | 'setSourceLocale'
  | 'setPackageSourceLocale'
  | 'revision'
>;

interface Battery<E extends Shared, M extends string> {
  engine: string;
  /** A fresh engine, seeded through its own write methods. */
  make: () => E;
  kinds: Readonly<Record<M, 'read' | 'write'>>;
  /**
   * One call per method. A `write` call is chosen so that it changes an
   * answer on the seeded engine; a `read` call probes every locale and key
   * the seed and the write calls touch, so the `read` rows together are the
   * engine's whole observable answer.
   */
  calls: Readonly<Record<M, (engine: E) => unknown>>;
}

const PROBE_LOCALES = ['en', 'de', 'fr', 'zh-CN'];
const PROBE_KEYS = ['greeting', 'only_en', 'pkg.label', 'authored'];

function seed<E extends Shared>(engine: E): E {
  engine.loadTranslations('en', { greeting: 'Hello', only_en: 'Only English' });
  engine.loadTranslations('de', { greeting: 'Hallo' });
  engine.replacePackageTranslations('pkg_a', {
    en: { pkg: { label: 'Package A' } },
    de: { pkg: { label: 'Paket A' } },
  });
  engine.replaceAuthoredTranslations({ en: { authored: 'Authored' } });
  engine.setDefaultLocale('en');
  engine.setSourceLocale('en');
  return engine;
}

/** The read calls both engines share, each over every probe. */
const sharedReads = {
  t: (e: Shared) => PROBE_LOCALES.flatMap((locale) => PROBE_KEYS.map((key) => e.t(key, locale))),
  getTranslations: (e: Shared) => PROBE_LOCALES.map((locale) => e.getTranslations(locale)),
  getAuthoredTranslations: (e: Shared) => PROBE_LOCALES.map((locale) => e.getAuthoredTranslations(locale)),
  getLocales: (e: Shared) => e.getLocales(),
  getDefaultLocale: (e: Shared) => e.getDefaultLocale(),
  getSourceLocale: (e: Shared) => e.getSourceLocale(),
  getPackageSourceLocale: (e: Shared) => ['pkg_a', 'pkg_b'].map((id) => e.getPackageSourceLocale(id)),
};

/** The write calls both engines share, each changing an answer on the seeded engine. */
const sharedWrites = {
  loadTranslations: (e: Shared) => e.loadTranslations('fr', { greeting: 'Bonjour' }),
  replacePackageTranslations: (e: Shared) =>
    e.replacePackageTranslations('pkg_a', { en: { pkg: { label: 'Package A, version 2' } } }),
  replaceAuthoredTranslations: (e: Shared) => e.replaceAuthoredTranslations({ en: { authored: 'Authored, edited' } }),
  setSupportedLocales: (e: Shared) => e.setSupportedLocales(['en', 'de', 'fr']),
  setDefaultLocale: (e: Shared) => e.setDefaultLocale('de'),
  setSourceLocale: (e: Shared) => e.setSourceLocale('de'),
  setPackageSourceLocale: (e: Shared) => e.setPackageSourceLocale('pkg_a', 'de'),
};

const fileBattery: Battery<FileI18nAdapter, FileI18nAdapterMethodName> = {
  engine: 'FileI18nAdapter',
  make: () => seed(new FileI18nAdapter({ defaultLocale: 'en', fallbackLocale: 'en' })),
  kinds: FILE_I18N_ADAPTER_METHOD_KINDS,
  calls: {
    ...sharedReads,
    getFallbackLocale: (e) => e.getFallbackLocale(),
    ...sharedWrites,
  },
};

const memoryBattery: Battery<MemoryI18n, MemoryI18nMethodName> = {
  engine: 'createMemoryI18n',
  make: () => seed(createMemoryI18n()),
  kinds: MEMORY_I18N_METHOD_KINDS,
  calls: {
    ...sharedReads,
    ...sharedWrites,
    // `only_en` read in `de`: the key until a fallback is declared, the English text after.
    setFallbackLocale: (e) => e.setFallbackLocale('en'),
  },
};

function runBattery<E extends Shared, M extends string>(battery: Battery<E, M>): void {
  const names = Object.keys(battery.kinds) as M[];
  const writes = names.filter((name) => battery.kinds[name] === 'write');
  const reads = names.filter((name) => battery.kinds[name] === 'read');

  /** Every answer the engine gives, through every `read` row, copied out. */
  function answers(engine: E): string {
    return JSON.stringify(reads.map((name) => [name, battery.calls[name](engine)]));
  }

  describe(`${battery.engine} counts its own changes (ADR-0156 D2)`, () => {
    it('classifies every method, and calls each kind at least once', () => {
      expect(Object.keys(battery.calls).sort()).toEqual([...names].sort());
      expect(writes.length).toBeGreaterThan(0);
      expect(reads.length).toBeGreaterThan(0);
    });

    it('starts at 0 before any write', () => {
      const fresh = battery.engine === 'FileI18nAdapter' ? new FileI18nAdapter() : createMemoryI18n();
      expect(fresh.revision).toBe(0);
    });

    it.each(writes)('write %s moves revision, and the next answer shows the change', (name) => {
      const engine = battery.make();
      const before = engine.revision;
      const answered = answers(engine);
      battery.calls[name](engine);
      expect(engine.revision, `${name} must move revision`).not.toBe(before);
      expect(answers(engine), `${name} must change an answer (the battery's call is chosen to)`).not.toBe(answered);
    });

    it.each(writes)('write %s moves revision on every call, one that changes no answer included', (name) => {
      const engine = battery.make();
      battery.calls[name](engine);
      const before = engine.revision;
      const answered = answers(engine);
      battery.calls[name](engine);
      expect(answers(engine), `repeating ${name} leaves every answer equal`).toBe(answered);
      expect(engine.revision, `a repeated ${name} still moves revision`).not.toBe(before);
    });

    it.each(reads)('read %s leaves revision, and every answer, alone', (name) => {
      const engine = battery.make();
      const before = engine.revision;
      const answered = answers(engine);
      battery.calls[name](engine);
      expect(engine.revision, `${name} must not move revision`).toBe(before);
      expect(answers(engine), `${name} must not change an answer`).toBe(answered);
    });

    it('an empty withdraw moves revision: the package goes, and a package with no rows moves it too', () => {
      const engine = battery.make();
      let before = engine.revision;
      const answered = answers(engine);
      engine.replacePackageTranslations('pkg_a', {});
      expect(engine.revision).not.toBe(before);
      expect(answers(engine)).not.toBe(answered);
      expect(engine.t('pkg.label', 'de')).toBe('pkg.label');

      before = engine.revision;
      const withdrawn = answers(engine);
      engine.replacePackageTranslations('never_installed', {});
      expect(answers(engine)).toBe(withdrawn);
      expect(engine.revision).not.toBe(before);
    });
  });
}

runBattery(fileBattery);
runBattery(memoryBattery);

describe('createMemoryI18n: the kind table names every function member of the object', () => {
  it('has a row for each method the object carries, and none for anything else', () => {
    const engine = createMemoryI18n() as unknown as Record<string, unknown>;
    const methods = Object.keys(engine).filter((key) => typeof engine[key] === 'function').sort();
    expect(methods).toEqual(Object.keys(MEMORY_I18N_METHOD_KINDS).sort());
  });
});
