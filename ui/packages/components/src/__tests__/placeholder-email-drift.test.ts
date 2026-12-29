/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Drift pin: every UI copy of the placeholder email domain equals the others
 * and the literal `placeholder.invalid` (ruling 7828495574: placeholder emails
 * are never shown, for any account).
 *
 * The authority is plugin-auth's `PLACEHOLDER_EMAIL_DOMAIN`
 * (`packages/plugins/plugin-auth/src/placeholder-email.ts`): it is the domain
 * the stored `u-…@placeholder.invalid` addresses carry. The UI cannot import
 * it (no UI package depends on plugin-auth, and no package both sides read
 * exports it), so the UI holds copies:
 *
 *  - `lib/placeholder-email.ts` in this package: the shared rule the grid,
 *    the email faces of `@object-ui/fields` and plugin-detail read;
 *  - `importCoercionContract.ts` in plugin-grid: the import preview;
 *  - `utils/record-title.ts` in `@object-ui/core`, module-private: the record
 *    title ladder, below this package in the dependency graph.
 *
 * This pin stays inside `ui/`: it holds the three copies to each other and to
 * the literal below. The authority is held to the same literal by plugin-auth's
 * own `placeholder-email.test.ts`, which runs for every plugin-auth change, so
 * moving either side alone fails a test that runs for that change.
 *
 * Neither test reads the other side: a cross-tree read here or there needs its
 * own row in the CI path filters. So a change that moves plugin-auth's constant
 * together with its test, and leaves `ui/` alone, is caught by nothing. Moving
 * the domain means moving `EXPECTED_DOMAIN` and the three copies with it.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLACEHOLDER_EMAIL_DOMAIN } from '../lib/placeholder-email';

/** Mirrors plugin-auth's `PLACEHOLDER_EMAIL_DOMAIN`, the authority. */
const EXPECTED_DOMAIN = 'placeholder.invalid';

const HERE = dirname(fileURLToPath(import.meta.url));

const GRID_SOURCE = readFileSync(
  resolve(HERE, '../../../plugin-grid/src/importCoercionContract.ts'),
  'utf8',
);
const CORE_SOURCE = readFileSync(resolve(HERE, '../../../core/src/utils/record-title.ts'), 'utf8');
const RULE_SOURCE = readFileSync(resolve(HERE, '../lib/placeholder-email.ts'), 'utf8');

/**
 * Every string a source assigns to a `PLACEHOLDER_EMAIL_DOMAIN` declaration.
 * All of them, not the first: a second declaration in one file is a copy the
 * pin must see too.
 */
function declaredDomains(source: string): string[] {
  const out: string[] = [];
  const re = /\bconst\s+PLACEHOLDER_EMAIL_DOMAIN\s*=\s*(['"])([^'"]*)\1/g;
  for (let m = re.exec(source); m; m = re.exec(source)) out.push(m[2]);
  return out;
}

describe('placeholder email domain: the UI copies agree', () => {
  it.each([
    ['components lib/placeholder-email.ts', RULE_SOURCE],
    ['plugin-grid importCoercionContract.ts', GRID_SOURCE],
    ['core utils/record-title.ts', CORE_SOURCE],
  ])('%s declares exactly the expected domain, once', (_name, source) => {
    expect(declaredDomains(source)).toEqual([EXPECTED_DOMAIN]);
  });

  it('the three copies equal each other', () => {
    const all = [RULE_SOURCE, GRID_SOURCE, CORE_SOURCE].flatMap(declaredDomains);
    expect(all).toHaveLength(3);
    expect(new Set(all).size).toBe(1);
  });

  it('the exported constant this package serves is the expected domain', () => {
    expect(PLACEHOLDER_EMAIL_DOMAIN).toBe(EXPECTED_DOMAIN);
  });

  it('CONTROL: the reader sees a drifted copy as different', () => {
    const drifted = RULE_SOURCE.replace(
      /(const\s+PLACEHOLDER_EMAIL_DOMAIN\s*=\s*')[^']*'/,
      "$1placeholder.example'",
    );
    expect(declaredDomains(drifted)).toEqual(['placeholder.example']);
    expect(declaredDomains(drifted)).not.toEqual([EXPECTED_DOMAIN]);
  });
});
