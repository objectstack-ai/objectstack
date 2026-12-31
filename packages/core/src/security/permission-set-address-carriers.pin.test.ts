// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3 · ADR-0090 Addendum] Every production source that touches
 * `ExecutionContext.permissionSetAddresses`, with what it does to it.
 *
 * An address says which package's set a name is, and the posts the set is held
 * through. A source that builds a context forwards the entries WHOLE: one
 * that rebuilds them from a package and a name drops the posts, and the
 * security plugin then reads the person's grants again on every operation of
 * that context. A new file turns this red until its line here says which of
 * these it is:
 *
 *  - `resolves`: builds the entries from the grants;
 *  - `forwards`: hands entries it was given to another context, whole;
 *  - `restates`: hands on a copy of the entries without the posts an earlier
 *    moment stored, so that the posts held now are read;
 *  - `drops`: removes them with the grants they address;
 *  - `reads`: reads entries and hands them to no context;
 *  - `declares`: the type.
 *
 * The scan surface is the `packages/` `.ts` glob of this package's entry in
 * scripts/cross-package-test-inputs.mjs, which is also why this file is listed
 * in this package's `repo` vitest project.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');
/** The same budget as the sibling scan pins in this directory. */
const SCAN_TIMEOUT_MS = 60_000;

const FIELD = 'permissionSetAddresses';

type Role = 'resolves' | 'forwards' | 'restates' | 'drops' | 'reads' | 'declares';

const CARRIERS: Readonly<Record<string, Role>> = {
  'packages/core/src/security/access-impact.ts': 'reads',
  'packages/core/src/security/assemble-execution-context.ts': 'forwards',
  'packages/core/src/security/resolve-authz-context.ts': 'resolves',
  'packages/core/src/security/security-catalog.ts': 'reads',
  'packages/core/src/security/user-security-context.ts': 'forwards',
  'packages/objectql/src/engine-rule-message-rendering.ts': 'forwards',
  'packages/objectql/src/engine-scoped-context.ts': 'forwards',
  'packages/plugins/plugin-approvals/src/approval-service/approval-actors.ts': 'reads',
  'packages/plugins/plugin-audit/src/mention-recipient-gate.ts': 'forwards',
  'packages/plugins/plugin-auth/src/auth-manager.ts': 'forwards',
  'packages/plugins/plugin-auth/src/organization-access-policy-binding.ts': 'forwards',
  'packages/plugins/plugin-security/src/app-automation-organization-wall.ts': 'drops',
  'packages/plugins/plugin-security/src/explain-engine.ts': 'reads',
  'packages/plugins/plugin-security/src/record-depth.ts': 'reads',
  'packages/plugins/plugin-security/src/record-reach-report.ts': 'reads',
  'packages/plugins/plugin-security/src/security-plugin-authz-middleware.ts': 'forwards',
  'packages/plugins/plugin-security/src/security-plugin-permission-sets.ts': 'reads',
  'packages/plugins/plugin-sharing/src/own-company-default.ts': 'reads',
  'packages/runtime/src/domains/mcp-authoring.ts': 'forwards',
  'packages/runtime/src/domains/mcp-package-docs.ts': 'forwards',
  'packages/runtime/src/flow-run-principal.ts': 'forwards',
  'packages/services/service-automation/src/engine-extension-contracts.ts': 'declares',
  'packages/services/service-automation/src/plugin.ts': 'forwards',
  'packages/services/service-automation/src/resumed-run-posts.ts': 'restates',
  'packages/services/service-automation/src/run-decision-delegation.ts': 'drops',
  'packages/services/service-automation/src/run-resume.ts': 'forwards',
  'packages/services/service-automation/src/runtime-identity.ts': 'forwards',
  'packages/services/service-automation/src/supplier-record-reads.ts': 'forwards',
  'packages/services/service-storage/src/storage-service-plugin.ts': 'forwards',
  'packages/spec/src/kernel/execution-context.zod.ts': 'declares',
};

const isProductionSource = (path: string) =>
  !path.endsWith('.d.ts') && !/\.(test|spec|testkit)\.ts$/.test(path) && !path.includes('/__tests__/') && !path.startsWith('packages/qa/');

/** The production sources whose code (comments blanked) names the field, by path. */
function touching(): Map<string, string> {
  const stdout = execFileSync(
    'git',
    ['grep', '--files-with-matches', '-z', '--untracked', '--text', '--fixed-strings', '-e', FIELD, '--', ':(glob)packages/**/*.ts'],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  const files = new Map<string, string>();
  for (const file of stdout.split('\0').filter((line) => line.length > 0 && isProductionSource(line))) {
    const code = maskComments(readFileSync(join(REPO_ROOT, file), 'utf8'));
    if (code.includes(FIELD)) files.set(file, code);
  }
  return files;
}

describe('[ADR-0150 D3] who carries a context\'s permission-set addresses', () => {
  const files = touching();

  it('is exactly the ledger above', () => {
    expect([...files.keys()].sort()).toEqual(Object.keys(CARRIERS).sort());
  }, SCAN_TIMEOUT_MS);

  it('a carrier hands the entries on whole: none builds one from a package and a name', () => {
    const rebuilt = [...files]
      .filter(([file]) => CARRIERS[file] === 'forwards')
      .filter(([, code]) => new RegExp(`${FIELD}[^;]{0,160}\\.map\\(`).test(code) || new RegExp(`${FIELD}\\s*:\\s*\\[\\s*\\{`).test(code))
      .map(([file]) => file);
    expect(rebuilt).toEqual([]);
  });
});
