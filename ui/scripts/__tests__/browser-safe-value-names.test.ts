import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

import {
  BROWSER_SAFE_ENTRY,
  browserSafeNamesByEntry,
  browserSafeRestrictedImportPaths,
  browserSafeValueNames,
} from '../browser-safe-value-names.mjs';

/**
 * The browser-safe import guard (objectstack#40029): `browser-safe-value-names.mjs` derives the names, and
 * `eslint.config.js` refuses a ui source file that value-imports one of them from any other spec entry. The
 * second half lints fixture text through the REAL config, so a merge that shadows the guard, a scope that
 * misses source files or an emptied name list turns this red.
 */

const UI_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOURCE_FILE = path.join(UI_ROOT, 'packages/core/src/browser-safe-guard-fixture.ts');
const TEST_FILE = path.join(UI_ROOT, 'packages/core/src/browser-safe-guard-fixture.test.ts');

const eslint = new ESLint({ cwd: UI_ROOT, ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-imports' });

async function refusals(code: string, filePath = SOURCE_FILE): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result?.messages.filter((m) => m.fatal), 'the fixture must parse').toEqual([]);
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

describe('browser-safe value names (derived from packages/spec/src/browser-safe/index.ts)', () => {
  const names = browserSafeValueNames();

  it('reads the value re-exports, positive control: names the first load reads are on the list', () => {
    for (const name of ['FIELD_TYPES', 'resolveI18nLabel', 'normalizeFilterOperator', 'parseFilterAST', 'ACTION_LOCATIONS']) {
      expect(names).toContain(name);
    }
  });

  it('leaves out type exports, in both spellings', () => {
    // `export type { WellKnownCapabilities }` and `type FlowDecisionEdgeBranch` inside a value line's braces.
    expect(names).not.toContain('WellKnownCapabilities');
    expect(names).not.toContain('FilterCondition');
    expect(names).not.toContain('FlowDecisionEdgeBranch');
  });

  it('maps each name only to entries that serve the same declaration, never to browser-safe itself', () => {
    const byEntry = browserSafeNamesByEntry();
    expect(byEntry.has(BROWSER_SAFE_ENTRY)).toBe(false);
    expect(byEntry.get('@objectstack/spec/data')).toContain('FIELD_TYPES');
    expect(byEntry.get('@objectstack/spec/ui')).toContain('resolveI18nLabel');
    for (const [entry, served] of byEntry) {
      expect(served.filter((name) => !names.includes(name)), `${entry} lists a name browser-safe does not serve`).toEqual([]);
    }
    // Schemas share no declaration with browser-safe, so they are never on a list.
    expect([...byEntry.values()].flat()).not.toContain('FieldSchema');
  });

  it('builds one no-restricted-imports path per entry, type imports allowed', () => {
    const paths = browserSafeRestrictedImportPaths();
    expect(paths.length).toBeGreaterThan(0);
    for (const entry of paths) {
      expect(entry.allowTypeImports).toBe(true);
      expect(entry.importNames.length).toBeGreaterThan(0);
    }
  });
});

describe('eslint.config.js: the browser-safe import guard', () => {
  it('refuses a value import of a browser-safe name from @objectstack/spec/data', async () => {
    const messages = await refusals("import { FIELD_TYPES } from '@objectstack/spec/data';\nexport const n = FIELD_TYPES.length;\n");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(`'${BROWSER_SAFE_ENTRY}'`);
  });

  it('refuses one from the root entry and a re-export, and flags only the browser-safe name of a mixed import', async () => {
    expect(await refusals("export { isAggregatedViewContainer } from '@objectstack/spec';\n")).toHaveLength(1);
    const mixed = await refusals("import { FieldSchema, resolveFieldScale } from '@objectstack/spec/data';\nexport { FieldSchema, resolveFieldScale };\n");
    expect(mixed).toHaveLength(1);
    expect(mixed[0]).toContain("'resolveFieldScale'");
  });

  it('allows a type-only import, in both spellings', async () => {
    expect(await refusals("import type { FIELD_TYPES } from '@objectstack/spec/data';\nexport type T = typeof FIELD_TYPES;\n")).toEqual([]);
    expect(await refusals("import { type FIELD_TYPES, FieldSchema } from '@objectstack/spec/data';\nexport type T = typeof FIELD_TYPES;\nexport { FieldSchema };\n")).toEqual([]);
  });

  it('allows a name browser-safe does not serve, and the browser-safe entry itself', async () => {
    expect(await refusals("import { FieldSchema } from '@objectstack/spec/data';\nexport { FieldSchema };\n")).toEqual([]);
    expect(await refusals("import { FIELD_TYPES } from '@objectstack/spec/browser-safe';\nexport { FIELD_TYPES };\n")).toEqual([]);
  });

  it('does not judge a test file', async () => {
    expect(await refusals("import { FIELD_TYPES } from '@objectstack/spec/data';\nexport { FIELD_TYPES };\n", TEST_FILE)).toEqual([]);
  });

  it('keeps the FormField restriction it shares the rule with, in source and in tests', async () => {
    const code = "import type { FormField } from '@objectstack/spec/ui';\nexport type F = FormField;\n";
    expect(await refusals(code)).toHaveLength(1);
    expect(await refusals(code, TEST_FILE)).toHaveLength(1);
  });
});
