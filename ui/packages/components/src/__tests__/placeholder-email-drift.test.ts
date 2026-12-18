/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Drift pin: every UI copy of the placeholder email domain equals the one
 * plugin-auth mints addresses under (ruling 7828495574: placeholder emails are
 * never shown, for any account).
 *
 * plugin-auth's `PLACEHOLDER_EMAIL_DOMAIN` is the authority: it is the domain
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
 * If plugin-auth ever mints under another domain and a copy is not moved with
 * it, that face silently shows every new placeholder address again. This pin
 * reads each copy's declaration and holds it to plugin-auth's, so the drift is
 * a red test instead.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLACEHOLDER_EMAIL_DOMAIN } from '../lib/placeholder-email';

const HERE = dirname(fileURLToPath(import.meta.url));

const AUTH_SOURCE = readFileSync(
  resolve(HERE, '../../../../../packages/plugins/plugin-auth/src/placeholder-email.ts'),
  'utf8',
);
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

describe('placeholder email domain: the UI copies equal plugin-auth', () => {
  const authority = declaredDomains(AUTH_SOURCE);

  it('reads exactly one declaration in plugin-auth, the authority', () => {
    // A renamed or moved constant must fail here, not leave the pin comparing
    // the copies against nothing.
    expect(authority).toHaveLength(1);
    expect(authority[0]).toMatch(/^[a-z0-9.-]+$/);
  });

  it.each([
    ['components lib/placeholder-email.ts', RULE_SOURCE],
    ['plugin-grid importCoercionContract.ts', GRID_SOURCE],
    ['core utils/record-title.ts', CORE_SOURCE],
  ])('%s declares exactly the plugin-auth domain', (_name, source) => {
    expect(declaredDomains(source)).toEqual(authority);
  });

  it('the exported constant this package serves is the plugin-auth domain', () => {
    expect(PLACEHOLDER_EMAIL_DOMAIN).toBe(authority[0]);
  });

  it('CONTROL: the reader sees a drifted copy as different', () => {
    const drifted = RULE_SOURCE.replace(
      /(const\s+PLACEHOLDER_EMAIL_DOMAIN\s*=\s*')[^']*'/,
      "$1placeholder.example'",
    );
    expect(declaredDomains(drifted)).toEqual(['placeholder.example']);
    expect(declaredDomains(drifted)).not.toEqual(authority);
  });
});
