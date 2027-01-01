// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37444 — the boot registrations do not carry the Studio
 * designer's string table onto every page's first load.
 *
 * `services/builtinComponents.tsx` runs at boot: it registers the `form`
 * metadata list with `FORM_LIST_COLUMNS`. When `formListColumns.tsx` imported
 * the designer's `t()` (`metadata-admin/i18n.ts`) statically, the Console's
 * `index.html` preloaded that module and the `studio` namespace's English
 * catalogue on home, list and record pages alike (about 81 KiB, measured on
 * the Console build of `0ba5e06ae7` against `1afd9c13`). The "On" cell now
 * loads its words with `import()` on first render.
 *
 * The walk follows each module's STATIC relative imports in source (type-only
 * imports and `import()` excluded, as the browser loads them) and asserts the
 * boot module never reaches the designer's string table. It is checked to see
 * the edge it guards: the Studio list module itself must reach it.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { FORM_LIST_COLUMNS } from '../../views/studio-design/publicForm/formListColumns.js';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DESIGNER_I18N_FILE = resolve(SRC, 'views/metadata-admin/i18n.ts');
const DESIGNER_I18N_SPECIFIER = /^@object-ui\/i18n\/namespaces\/studio$/;

/** Static value imports of one module: `import … from '…'`, `import '…'` and `export … from '…'`, never `import type`. */
function staticSpecifiers(code: string): string[] {
  const out: string[] = [];
  const re = /^\s*(import|export)\s+(?!type\s)([^;]*?\bfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const m of code.matchAll(re)) {
    if (m[1] === 'export' && !m[2]) continue;
    out.push(m[3]);
  }
  return out;
}

function resolveRelative(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier.replace(/\.js$/, ''));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** The first chain from `entry` to the designer string table, or `null`. */
function chainToDesignerI18n(entry: string): string[] | null {
  const start = resolve(SRC, entry);
  const prev = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  const chainTo = (at: string | null, tail: string[] = []) => {
    const chain = [...tail];
    for (; at; at = prev.get(at) ?? null) chain.unshift(at.slice(SRC.length + 1));
    return chain;
  };
  while (queue.length) {
    const file = queue.shift() as string;
    for (const specifier of staticSpecifiers(readFileSync(file, 'utf8'))) {
      if (DESIGNER_I18N_SPECIFIER.test(specifier)) return chainTo(file, [specifier]);
      if (!specifier.startsWith('.')) continue;
      const next = resolveRelative(file, specifier);
      if (!next || prev.has(next)) continue;
      prev.set(next, file);
      if (next === DESIGNER_I18N_FILE) return chainTo(next);
      queue.push(next);
    }
  }
  return null;
}

describe('the boot registrations carry no Studio designer string table (objectstack#37444)', () => {
  it('the walk sees the edge it guards: the Studio resource list reaches the designer table', () => {
    expect(chainToDesignerI18n('views/metadata-admin/ResourceListPage.tsx')).not.toBeNull();
  });

  it('services/builtinComponents.tsx reaches no designer string table through static imports', () => {
    expect(chainToDesignerI18n('services/builtinComponents.tsx')).toBeNull();
  });

  it('the form list "On" cell still shows its translated words once rendered', { timeout: 20000 }, async () => {
    const column = FORM_LIST_COLUMNS.find((c) => c.key === 'publicState');
    const on = { name: 'intake', sharing: { enabled: true, allowAnonymous: true, publicLink: 'intake' } };
    const off = { name: 'draft', sharing: { enabled: false, publicLink: 'draft' } };
    // The Studio list loads the designer's strings before it draws this column.
    await import('../../views/metadata-admin/i18n.js');
    render(
      <MemoryRouter>
        {column?.render?.(undefined, on) as React.ReactNode}
        {column?.render?.(undefined, off) as React.ReactNode}
      </MemoryRouter>,
    );
    expect(await screen.findByText('On', undefined, { timeout: 10000 })).toBeTruthy();
    expect(await screen.findByText('Off', undefined, { timeout: 10000 })).toBeTruthy();
    expect(screen.getByTestId('form-list-state-intake').getAttribute('data-on')).toBe('true');
    expect(screen.getByTestId('form-list-state-draft').getAttribute('data-on')).toBe('false');
  });
});
