// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `AuthConfig.providers` RETIRED (ADR-0049 enforce-or-remove): an array of
 * social sign-in providers that no code read. `socialProviders` is the record
 * the auth plugin forwards to better-auth.
 *
 * Pinned below:
 *   1. The `retiredKey()` tombstone on `AuthConfigSchema`. The object has a
 *      `catchall`, so a bare deletion would take the key in silence. The input
 *      type names the replacement, because `os validate`, where the shared mark
 *      sends its reader, does not read a plugin instance's options.
 *   2. The ADR-0087 registration: the key, the def that left with it, and one
 *      D3 entry. No D2 conversion: host plugin configuration, not a stack
 *      collection member or a stored row.
 *   3. A tree-scoped absence scan.
 *
 * plugin-auth's own half, that a boot names the key and does not refuse it, is
 * pinned in `packages/plugins/plugin-auth/src/retired-providers-notice.test.ts`.
 *
 * A schema refusal here is a `ZodError` with `code` and `path` and no ADR-0112
 * `status` (this schema has no authoring door of its own), so the pins assert
 * those and the prescription.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

import { ALL_CONVERSIONS } from '../conversions/registry';
import { MIGRATIONS_BY_MAJOR, RETIRED_DEFS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { AUTH_PROVIDERS_RETIRED, AuthConfigSchema, type AuthConfig } from './auth-config.zod';
import * as system from './index';

const D3_ID = 'auth-config-providers-array-retired';
const ENTRY = { id: 'google', clientId: 'id', clientSecret: 'secret' } as const;

describe('AuthConfig.providers retirement: the tombstone', () => {
  it('the prescription names the replacement, and promises no migrate tool', () => {
    expect(AUTH_PROVIDERS_RETIRED).toMatch(/^`AuthConfig\.providers` was removed in @objectstack\/spec 19\.1\.0 /);
    expect(AUTH_PROVIDERS_RETIRED).toContain('`socialProviders`');
    expect(AUTH_PROVIDERS_RETIRED).not.toMatch(/os migrate meta/);
  });

  for (const value of [[ENTRY], [], {}, null, 'google']) {
    it(`the schema refuses ${JSON.stringify(value)} at the key, with the prescription`, () => {
      const r = AuthConfigSchema.safeParse({ baseUrl: 'https://a.example', providers: value });
      expect(r.success).toBe(false);
      if (r.success) return;
      expect(r.error.issues).toHaveLength(1);
      const issue = r.error.issues[0]!;
      expect(issue.code).toBe('invalid_type');
      expect(issue.path).toEqual(['providers']);
      expect(issue.message).toBe(AUTH_PROVIDERS_RETIRED);
    });
  }

  it('CONTROL: the same provider written in `socialProviders` parses, and no `providers` key grows', () => {
    const { id, ...google } = ENTRY;
    const parsed = AuthConfigSchema.parse({ socialProviders: { [id]: google }, providers: undefined });
    expect(parsed.socialProviders?.google).toMatchObject(google);
    expect(AuthConfigSchema.parse({ socialProviders: { [id]: google } })).not.toHaveProperty('providers');
  });

  it('fails tsc at the authoring site, with a type that names `socialProviders`', () => {
    const config: AuthConfig = {
      // @ts-expect-error — `providers` is a retiredKey() tombstone: no value is assignable.
      providers: [{ id: 'google', clientId: 'id', clientSecret: 'secret' }],
    };
    expect(AuthConfigSchema.safeParse(config).success).toBe(false);
    // The mark's one property is the sentence tsc prints. Its key type names the replacement.
    type Mark = keyof NonNullable<AuthConfig['providers']>;
    type Names<T> = T extends `[REMOVED] ${string}\`socialProviders\`${string}` ? true : false;
    const named: Names<Mark> = true;
    expect(named).toBe(true);
  });

  it('the entry schema left with the key', () => {
    expect(system).not.toHaveProperty('AuthProviderConfigSchema');
    expect(system).toHaveProperty('SocialProviderConfigSchema'); // CONTROL: the replacement is there
  });
});

describe('AuthConfig.providers retirement: ADR-0087 registration', () => {
  it('declares the key and the def under major 19, with one D3 entry and no D2 conversion', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('system/AuthConfig:providers');
    expect(RETIRED_DEFS_BY_MAJOR[19]).toContain('system/AuthProviderConfig');
    const entry = MIGRATIONS_BY_MAJOR[19]!.semantic.find((m) => m.id === D3_ID);
    expect(entry, `D3 entry ${D3_ID} is not registered in step 19`).toBeDefined();
    expect(entry!.replacement).toContain('socialProviders');
    expect(entry!.conversionIds).toBeUndefined();
    expect(ALL_CONVERSIONS.filter((c) => JSON.stringify(c).includes('AuthConfig.providers'))).toEqual([]);
  });
});

// ─── Tree-scoped absence, with a DECLARED radius ─────────────────────────────
//
// `tsc` finds every typed site. What it never judges is Markdown, an untyped
// `.js` file, a file outside every program (plugin-auth's own `examples/`) and a
// literal typed `any`. The roots are the ones
// `scripts/cross-package-test-inputs.mjs` declares for `@objectstack/spec`.
//
// `providers` is a common key, so the scan judges it only inside the argument of
// a `new AuthPlugin(…)` or a `new AuthManager(…)`. The two retired export names
// are unique and judged anywhere. Comment contents are masked in code.
// Excluded, each for its reason:
//   - this file and plugin-auth's `retired-providers-notice.test.ts`, which
//     write the key to prove what it does;
//   - the retirement's own registry entries and the registry generated from
//     them, which name the retired def;
//   - `**/CHANGELOG.md`, release-owned history of what shipped;
//   - `packages/spec/ZOD_SCHEMA_AUDIT_REPORT.md`, a dated audit record;
//   - `packages/spec/authorable-surface.base.json`, the anchor of an earlier
//     commit, which only its own generator moves.
// The bound: `ui/`, `docs/**` and the repo-root files are outside this walk.
describe('tree-scoped absence: nothing inside the declared radius writes the retired array or names its entry type', () => {
  const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');
  const THIS_FILE = path.relative(REPO_ROOT, fileURLToPath(import.meta.url)).split(path.sep).join('/');

  const WALK_ROOTS = ['packages', 'examples', 'skills', 'content', 'scripts'];
  const CODE_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs']);
  const TEXT_EXT = new Set(['.json', '.md', '.mdx', '.yaml', '.yml']);
  const EXAMPLE_APP_SRC_TS = /^examples\/[^/]+\/src\/.+\.ts$/;
  const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', '.cache', '.objectstack', 'coverage', '.next', '.source']);

  const NOTICE_TEST = 'packages/plugins/plugin-auth/src/retired-providers-notice.test.ts';
  const EXCLUDED = new Set([
    THIS_FILE,
    NOTICE_TEST,
    'packages/spec/src/migrations/entries/semantic/19.auth-config-providers-array-retired.ts',
    'packages/spec/src/migrations/entries/retired-defs/19.system__AuthProviderConfig.ts',
    'packages/spec/src/migrations/registry.ts',
    'packages/spec/ZOD_SCHEMA_AUDIT_REPORT.md',
    'packages/spec/authorable-surface.base.json',
  ]);

  const RETIRED_NAME = /\bAuthProviderConfig(?:Schema)?\b/g;
  const CONSTRUCTED = /\bnew\s+Auth(?:Plugin|Manager)\s*\(/g;
  const IN_KEY_POSITION = /(?:^|[\s{,])["']?providers["']?\s*:/;

  /** The argument text of each construction, to its balancing parenthesis. */
  const constructionArguments = (text: string): string[] =>
    [...text.matchAll(CONSTRUCTED)].map((m) => {
      const start = m.index + m[0].length;
      let depth = 1;
      let end = start;
      for (; end < text.length && depth > 0; end++) {
        if (text[end] === '(') depth++;
        else if (text[end] === ')') depth--;
      }
      return text.slice(start, end);
    });

  const offencesIn = (text: string): string[] => [
    ...[...text.matchAll(RETIRED_NAME)].map((m) => m[0]),
    ...constructionArguments(text).filter((arg) => IN_KEY_POSITION.test(arg)).map(() => 'providers:'),
  ];

  const walk = (dir: string, out: string[]) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (!SKIPPED_DIRS.has(ent.name)) walk(path.join(dir, ent.name), out);
      } else if (ent.isFile()) {
        out.push(path.join(dir, ent.name));
      }
    }
  };

  it('no file does', () => {
    const all: string[] = [];
    for (const root of WALK_ROOTS) walk(path.join(REPO_ROOT, root), all);
    const scanned = all
      .map((abs) => path.relative(REPO_ROOT, abs).split(path.sep).join('/'))
      .filter((rel) => {
        const ext = path.extname(rel);
        if (rel.startsWith('examples/')) return TEXT_EXT.has(ext) || EXAMPLE_APP_SRC_TS.test(rel);
        return TEXT_EXT.has(ext) || CODE_EXT.has(ext);
      });
    // Anti-vacuity: the walk reached the files that carried the key.
    expect(scanned.length).toBeGreaterThan(1000);
    for (const rel of [
      'packages/plugins/plugin-auth/README.md',
      'packages/plugins/plugin-auth/examples/basic-usage.ts',
      'content/docs/permissions/authentication.mdx',
    ]) {
      expect(scanned).toContain(rel);
      expect(constructionArguments(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')).length, rel).toBeGreaterThan(0);
    }

    const offences: string[] = [];
    for (const rel of scanned) {
      if (EXCLUDED.has(rel) || rel.endsWith('/CHANGELOG.md')) continue;
      const raw = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      if (!raw.includes('AuthProviderConfig') && !/new\s+Auth(?:Plugin|Manager)/.test(raw)) continue;
      const text = CODE_EXT.has(path.extname(rel)) ? maskComments(raw) : raw;
      for (const hit of offencesIn(text)) offences.push(`${rel}: ${hit}`);
    }
    expect(offences, 'write the provider in `socialProviders`, a record keyed by the provider id').toEqual([]);
  });

  it('LIT CONTROL: the matcher finds the retired spellings and passes the live ones', () => {
    expect(offencesIn("new AuthPlugin({ secret: f(), providers: [{ id: 'google' }] })")).toEqual(['providers:']);
    expect(offencesIn('new AuthManager({\n  "providers": []\n})')).toEqual(['providers:']);
    expect(offencesIn("import type { AuthProviderConfig } from 'x'")).toEqual(['AuthProviderConfig']);
    expect(offencesIn('new AuthPlugin({ socialProviders: {}, oidcProviders: [] })')).toEqual([]);
    expect(offencesIn('new AuthPlugin({ secret }); const di = { providers: [] }')).toEqual([]);
    for (const rel of EXCLUDED) expect(fs.existsSync(path.join(REPO_ROOT, rel)), rel).toBe(true);
  });
});
