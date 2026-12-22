// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] A caller's `organization_grants` travel with the caller's other
 * grants. A row is judged by the grants held in the row's own organization, so
 * a context copied by hand without them judges those rows by the member
 * baseline, and a context whose grants were REMOVED while these stayed would
 * hand one person's grants to another.
 *
 * This pin lists every production source that writes a caller's organization
 * list or permission-set addresses into an object, or removes them from one.
 * Each names `organization_grants` too, or is listed below with the reason it
 * need not. A new copy site is therefore red until one of the two is true.
 *
 * `git grep` over the authored `.ts` sources under `packages/` is a PREFILTER;
 * the verdict reads each hit with its comments blanked by the repo's one
 * code/prose separator (`scripts/js-comment-mask.mjs`). The scan surface is the
 * `packages/` `.ts` glob of this package's entry in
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

/** An object key, an assignment, a destructured removal or a `delete` of either fact. */
const WRITES = /\b(?:permissionSetAddresses|accessible_org_ids)\s*(?::(?!\s*(?:z\.|string\[\]|readonly))|=(?!=)|,|\}\s*:)|\bdelete\s[^;]*\.permissionSetAddresses/;

/** Sources that write one of the two facts and carry no grants of another organization, and why. */
const CARRIES_NONE: Readonly<Record<string, string>> = {
  'packages/core/src/security/run-caller.ts': 'the guest a run began for, who holds no grant in any organization',
  'packages/core/src/security/security-catalog.ts': 'resolves the names of one held list, and builds no context',
  'packages/lint/src/rule-explanations/rls-and-sharing.ts': 'prose',
  'packages/objectql/src/engine-driver-options.ts': 'copies a whole context and re-copies the list in it',
  'packages/plugins/plugin-approvals/src/approval-service/approval-actors.ts': 'one held list handed to the set resolver, and no context',
  'packages/plugins/plugin-approvals/src/approval-service/approval-display.ts': 'spreads the whole resolution, this fact included',
  'packages/plugins/plugin-approvals/src/exec-context-annotation.pin.ts': 'a compile-time pin of parameter types',
  'packages/plugins/plugin-auth/src/auth-manager.ts': 'asks whether a user administers ONE organization',
  'packages/plugins/plugin-auth/src/organization-access-policy-binding.ts': 'resolves the sets held in ONE organization, and reads no row',
  'packages/plugins/plugin-security/src/rls-compiler.ts': 'the values a policy expression reads, never what is granted',
  'packages/plugins/plugin-security/src/security-plugin-permission-sets.ts': 'resolves the names of one held list, and builds no context',
  'packages/plugins/plugin-security/src/security-plugin-rls-filter.ts': 'the membership resolver\'s input (a published contract)',
  'packages/plugins/plugin-sharing/src/exec-context-annotation.pin.ts': 'a compile-time pin of parameter types',
  'packages/runtime/src/domains/mcp-authoring.ts': 'spreads contextOfUserGrants, this fact included',
  'packages/runtime/src/domains/mcp-package-docs.ts': 'judges a package document\'s audience in ONE organization, and reads no row',
  'packages/services/service-knowledge/src/knowledge-organization-scope.ts': 'the organization wall\'s input, never what is granted',
  'packages/services/service-knowledge/src/testing.ts': 'conformance callers that hold no grant',
  'packages/spec/src/migrations/entries/semantic/18.cel-predicate-list-comparand-refused.ts': 'prose',
  'packages/triggers/trigger-record-change/src/record-change-trigger.ts': 'the guest a write was made by, who holds no grant in any organization',
};

const isProductionSource = (path: string) =>
  !path.endsWith('.d.ts') && !/\.(?:test|spec|testkit|generated|fixture)\.ts$/.test(path) &&
  !/\/(?:__tests__|test|fixtures|__fixtures__)\//.test(path);

function writers(): Array<{ file: string; carries: boolean }> {
  const stdout = execFileSync(
    'git',
    ['grep', '--files-with-matches', '-z', '--untracked', '--text', '--extended-regexp',
      '-e', 'permissionSetAddresses|accessible_org_ids', '--', ':(glob)packages/**/*.ts'],
    { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  return stdout.split('\0').filter((file) => file.length > 0 && isProductionSource(file)).flatMap((file) => {
    const code = maskComments(readFileSync(join(REPO_ROOT, file), 'utf8'));
    return WRITES.test(code) ? [{ file, carries: /\borganization_grants\b/.test(code) }] : [];
  });
}

describe('[ADR-0105 D4] a caller\'s grants in their other organizations travel with the caller\'s other grants', () => {
  it('every source that writes a caller\'s organizations or permission-set addresses names organization_grants, or is listed with its reason', () => {
    const found = writers();
    // The positive control: a blind scan finds neither side.
    expect(found.filter(({ carries }) => carries).map(({ file }) => file)).toContain('packages/core/src/security/user-security-context.ts');
    expect(found.filter(({ carries }) => !carries).map(({ file }) => file).sort()).toEqual(Object.keys(CARRIES_NONE).sort());
  }, 60_000);
});
