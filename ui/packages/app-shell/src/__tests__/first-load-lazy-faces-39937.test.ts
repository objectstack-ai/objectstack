/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39937: three faces the console's first screen mounts or
 * registers but does not draw until a user asks for them reach their bodies
 * only through `import()`. A static import of any body below puts it, and the
 * modules only it reads, back into the console's first load, which
 * `ui/scripts/check-eager-closure-budget.mjs` weighs on a build; this pins the
 * source shape in a unit run.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe.each([
  ['views/record-approvals-renderer.tsx', './RecordApprovalsRendererBody.js'],
  ['views/record-approval-decision-renderer.tsx', './approval-decision/ApprovalDecisionPanel.js'],
  ['hooks/useConsoleActionRuntime.tsx', '../views/ActionParamDialog.js'],
])('%s', (file, body) => {
  const source = readFileSync(resolve(SRC, file), 'utf8');

  it(`loads \`${body}\` through import()`, () => {
    expect(source).toContain(`import('${body}')`);
  });

  it(`imports nothing but types from \`${body}\` statically`, () => {
    const statics = [...source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)';/gms)].filter(
      (m) => m[2] === body,
    );
    expect(statics.every((m) => m[1] !== undefined)).toBe(true);
  });
});
