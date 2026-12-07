import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';

// Plain-JS CI helper; its types are INFERRED from the .mjs source by
// `tsconfig.scripts.json` (`allowJs`) — same arrangement as
// `check-eager-closure-budget.test.ts` next door.
import {
  BUILT_IN_LANGUAGE_CODES,
  CATALOGUE_CHUNK_PREFIX,
  catalogueCodeOfChunkName,
  catalogueCodeOfFileName,
  evaluateEagerCatalogues,
  I18N_RUNTIME_CHUNK,
} from '../check-eager-locale-catalogues.mjs';

// Rooted on THIS FILE, never on `process.cwd()`: the same assertion reads a
// different tree under a package-scoped vitest invocation than under the
// repo-root one (AGENTS.md, objectui#7791 / objectui#7799).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const registrySource = fs.readFileSync(
  path.join(repoRoot, 'packages/i18n/src/locales/registry.ts'),
  'utf8',
);

/** A v2 report whose eager `files[]` carry exactly these chunk names. */
function reportWith(names: readonly string[]) {
  return {
    reportVersion: 2,
    entryChunks: ['assets/index-A.js'],
    eagerChunkCount: names.length,
    totalChunkCount: names.length + 400,
    eagerGzipBytes: 1_000,
    eagerRawBytes: 4_000,
    files: names.map((name) => ({
      fileName: `assets/${name}-hash.js`,
      name,
      bytes: 100,
      gzipBytes: 40,
    })),
  };
}

/** The emitted catalogue chunk files a healthy build writes, one per code. */
const ALL_EMITTED = BUILT_IN_LANGUAGE_CODES.map(
  (code: string) => `${CATALOGUE_CHUNK_PREFIX}${code}-Hash1.js`,
);

describe('the population this gate looks for', () => {
  /**
   * The gate states its own ten codes rather than importing them, so that a
   * code deleted from the registry cannot silently leave it with nothing to
   * look for. That duplication is only safe while something reds when the two
   * disagree, and this is that something.
   */
  it('matches the platform locale table and the i18n registry, code for code', () => {
    // The registry's `BUILT_IN_LANGUAGE_CODES` is the table's tags spread
    // (objectstack#30511), so the table is the population to agree with.
    const declared = /export const BUILT_IN_LANGUAGE_CODES[^\n]*\[\.\.\.PLATFORM_LOCALE_TAGS\]/.exec(
      registrySource,
    );
    expect(declared).not.toBeNull();
    expect([...BUILT_IN_LANGUAGE_CODES]).toEqual([...PLATFORM_LOCALE_TAGS]);

    // And the catalogues actually written: every one, `en` included
    // (objectstack#39937), as a loader-table entry.
    const loaderTable = /const LAZY_LOCALE_LOADERS[\s\S]*?\n\}\);/.exec(registrySource);
    expect(loaderTable).not.toBeNull();
    const lazyCodes = [
      ...(loaderTable?.[0] ?? '').matchAll(/^\s{2}'?([A-Za-z-]+)'?: \(\) => import\('\.\/([A-Za-z-]+)\.js'\)/gm),
    ].map((m) => {
      // A catalogue file is named for its tag; a loader that imports another
      // tag's file would chunk under the wrong `i18n-locale-<code>` name.
      expect(m[2]).toBe(m[1]);
      return m[1];
    });
    expect(lazyCodes).toEqual([...BUILT_IN_LANGUAGE_CODES]);
  });

  it('finds no static import of a catalogue left in the registry (objectstack#39937)', () => {
    // A static `import … from './<code>.js'` (a type-only import aside) makes
    // that catalogue eager for every member; the loader table above would not
    // notice, since it still lists the code.
    const staticImports = [
      ...registrySource.matchAll(/^import\s+(?!type\b)[^;]*from\s+'\.\/([A-Za-z-]+)\.js';/gm),
    ].map((m) => m[1]);
    expect(staticImports.filter((code) => BUILT_IN_LANGUAGE_CODES.includes(code))).toEqual([]);
    // Counter-probe: the matcher sees the type-only import that is there.
    expect(/^import type \{ TranslationKeys \} from '\.\/en\.js';/m.test(registrySource)).toBe(true);
  });

  it('reads a chunk name and a file name back to the same code', () => {
    expect(catalogueCodeOfChunkName(`${CATALOGUE_CHUNK_PREFIX}zh-Hans`)).toBe('zh-Hans');
    expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}zh-Hans-Bx9f1.js`)).toBe('zh-Hans');
    expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}zh-Hant-Bx9f1.js`)).toBe('zh-Hant');
    expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}pt-BR-Bx9f1.js`)).toBe('pt-BR');
  });

  it('reads a hash that CONTAINS a hyphen — rolldown names chunks in base64url', () => {
    // ⛔ Not invented fixtures. These three file names were emitted by one
    // console build (objectui#9078's head) alongside seven siblings whose
    // hashes drew no `-`, and the previous matcher read exactly these three as
    // null — so the gate announced that zh, de and fr "were emitted under no
    // `i18n-locale-<code>` chunk at all" while all three sat in `assets/`.
    // Every fixture above this line is hyphen-free, which is why the defect
    // shipped: the suite could not tell the two spellings apart.
    expect(catalogueCodeOfFileName('assets/i18n-locale-de-cTrdGXD-.js')).toBe('de');
    expect(catalogueCodeOfFileName('assets/i18n-locale-fr-CH3jagZ-.js')).toBe('fr');
    // The third measured name is the retired `zh` code's chunk: since
    // objectstack#30511 the pack is `zh-Hans`, so that name is no code's at
    // all, and the same hash on the renamed chunk reads as the new code.
    expect(catalogueCodeOfFileName('assets/i18n-locale-zh-Ixe-DTac.js')).toBeNull();
    expect(catalogueCodeOfFileName('assets/i18n-locale-zh-Hans-Ixe-DTac.js')).toBe('zh-Hans');
    // An underscore is in the same alphabet and was never exercised either.
    expect(catalogueCodeOfFileName('assets/i18n-locale-ja-Ab_c-1D2.js')).toBe('ja');
  });

  it('still refuses to read one code as another, which is what the old matcher bought', () => {
    // The retired spelling constrained the hash in order to keep
    // `i18n-locale-en-*.js` from being read as some other code's chunk. That
    // ambiguity is about the CODE, not the hash, so it is answered by matching
    // the declared codes longest-first — and it must keep being answered.
    for (const code of BUILT_IN_LANGUAGE_CODES) {
      expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}${code}-Ab-cD.js`)).toBe(code);
    }
    // A hash has to actually follow the code.
    expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}zh-Hans.js`)).toBeNull();
    expect(catalogueCodeOfFileName(`assets/${CATALOGUE_CHUNK_PREFIX}zh-Hans-.js`)).toBeNull();
  });

  it('claims nothing it should not — the matcher must be able to say no', () => {
    // Without these the verdicts below are statements about a matcher that
    // matches everything, which agrees with every bundle.
    expect(catalogueCodeOfChunkName('i18n-runtime')).toBeNull();
    expect(catalogueCodeOfChunkName('framework')).toBeNull();
    expect(catalogueCodeOfChunkName(`${CATALOGUE_CHUNK_PREFIX}xx`)).toBeNull();
    expect(catalogueCodeOfFileName('assets/i18n-runtime-Hash1.js')).toBeNull();
    expect(catalogueCodeOfFileName('assets/vendor-react-Hash1.js')).toBeNull();
  });
});

describe('the verdict', () => {
  it('passes when no catalogue is eager', () => {
    const verdict = evaluateEagerCatalogues(reportWith([I18N_RUNTIME_CHUNK, 'framework']), ALL_EMITTED);
    expect(verdict.status).toBe('pass');
    expect(verdict.eager).toEqual([]);
    expect(verdict.lazy).toHaveLength(BUILT_IN_LANGUAGE_CODES.length);
  });

  /** The shape objectstack#39937 removed: `en` resident for every member. */
  it('fails when `en` is eager — it is no longer admitted', () => {
    const verdict = evaluateEagerCatalogues(
      reportWith([I18N_RUNTIME_CHUNK, `${CATALOGUE_CHUNK_PREFIX}en`]),
      ALL_EMITTED,
    );
    expect(verdict.status).toBe('fail');
    expect(verdict.eager).toEqual(['en']);
  });

  it('fails, and names them, when a catalogue is eager', () => {
    const verdict = evaluateEagerCatalogues(
      reportWith([
        I18N_RUNTIME_CHUNK,
        `${CATALOGUE_CHUNK_PREFIX}zh-Hant`,
        `${CATALOGUE_CHUNK_PREFIX}ru`,
      ]),
      ALL_EMITTED,
    );
    expect(verdict.status).toBe('fail');
    expect(verdict.eager).toEqual(['ru', 'zh-Hant']);
    expect(verdict.message).toContain('ru, zh-Hant');
    // ⛔ The remedy must never read as "raise a ceiling": this failure is about
    // composition, and a byte ceiling cannot fix it.
    expect(verdict.message).toContain('Raising a byte ceiling does not address this');
  });

  /**
   * The regression this whole card removed, replayed: ten catalogues eager.
   * A gate that only knew how to spot ONE stray would have been green through
   * the state that motivated it.
   */
  it('fails on the pre-objectui#7479 shape — all ten eager', () => {
    const verdict = evaluateEagerCatalogues(
      reportWith([I18N_RUNTIME_CHUNK, ...BUILT_IN_LANGUAGE_CODES.map((c: string) => `${CATALOGUE_CHUNK_PREFIX}${c}`)]),
      ALL_EMITTED,
    );
    expect(verdict.status).toBe('fail');
    expect(verdict.eager).toHaveLength(BUILT_IN_LANGUAGE_CODES.length);
  });
});

describe('the counter-probes — a gate that cannot run must be LOUDER than one that fails', () => {
  it('errors, never passes, without a built report', () => {
    const verdict = evaluateEagerCatalogues(null, []);
    expect(verdict.status).toBe('error');
    expect(verdict.message).toContain('PREREQUISITE NOT MET');
  });

  it('errors on a report version it does not understand', () => {
    const verdict = evaluateEagerCatalogues(
      { ...reportWith(['framework']), reportVersion: 3 },
      ALL_EMITTED,
    );
    expect(verdict.status).toBe('error');
  });

  /**
   * The failure this probe is for: a chunk-group rename, or ten catalogues
   * merged back into one group, leaves the matcher with nothing to find — and
   * "no catalogue is eager" is exactly what a healthy bundle prints. Without
   * this probe the most broken configuration available scores the best verdict.
   */
  it('errors when a catalogue was emitted under no chunk of its own', () => {
    const verdict = evaluateEagerCatalogues(
      reportWith([I18N_RUNTIME_CHUNK]),
      ALL_EMITTED.filter((f: string) => !f.includes(`${CATALOGUE_CHUNK_PREFIX}zh-Hant-`)),
    );
    expect(verdict.status).toBe('error');
    expect(verdict.message).toContain('zh-Hant');
    expect(verdict.message).toContain('matching nothing agrees with everything');
  });

  /**
   * The other direction. The i18n runtime holds the registry that names every
   * catalogue and the console's root renders its provider, so it is eager by
   * construction; a walk that cannot see it is a broken walk, and a broken
   * walk reports an empty eager set — which is this gate's pass condition.
   */
  it('errors when the i18n RUNTIME chunk is not eager', () => {
    const verdict = evaluateEagerCatalogues(reportWith(['framework']), ALL_EMITTED);
    expect(verdict.status).toBe('error');
    expect(verdict.message).toContain('counter-probe failed');
    expect(verdict.message).toContain(I18N_RUNTIME_CHUNK);
  });
});
