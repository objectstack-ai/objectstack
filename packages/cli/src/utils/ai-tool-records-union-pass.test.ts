// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0109 amendment, the M2 lint row] The tool-record binding rule through
// the CLI's two passes, as `os validate` runs them: the union run over
// `authoringRuleUnionStack`, then the per-package run de-duplicated against it
// by `rule`, `where`, `path` and `message` (severity is not in that key). The
// union pass cannot tell which package holds a record, so it must never be the
// pass whose verdict survives: the reported severity is the per-package one.

import { describe, expect, it } from 'vitest';
import {
  AI_TOOL_BINDING_TARGET_UNKNOWN,
  runAuthoringRules,
  type AuthoringFinding,
} from '@objectstack/lint';

import { runPerPackageAuthoringRules } from './artifact-packages.js';
import { authoringRuleUnionStack } from './stack-collections.js';

const tool = (name: string, binding: Record<string, unknown>) => ({
  name,
  label: name,
  description: `${name} tool`,
  parameters: { type: 'object', properties: {} },
  binding,
});

/** A pair (`<app id>.custom`) whose base app the artifact does not carry. */
const PAIR = {
  id: 'com.acme.crm.custom',
  name: 'crm_custom',
  version: '1.0.0',
  type: 'module',
  tools: [tool('qualify_tool', { type: 'action', objectName: 'crm_lead', name: 'qualify' })],
};

/** An app whose record binds a flow nothing declares. */
const OTHER = {
  id: 'com.acme.billing',
  name: 'billing',
  version: '1.0.0',
  type: 'app',
  tools: [{ ...tool('bill_tool', { type: 'flow', name: 'invoice_missing_flow' }), effect: 'write' }],
};

/** What `os validate` reports of this rule, union run first, then the per-package survivors. */
function reported(artifactId: string): Array<Pick<AuthoringFinding, 'severity' | 'rule' | 'where'>> {
  const parsed: Record<string, unknown> = {
    manifest: { id: artifactId, name: 'artifact', version: '1.0.0', type: 'app' },
    packages: [{ manifest: PAIR }, { manifest: OTHER }],
  };
  const union = authoringRuleUnionStack(parsed);
  const unionFindings = runAuthoringRules('validate', { normalized: union, parsed: union });
  const perPackage = runPerPackageAuthoringRules({ command: 'validate', parsed, unionFindings });
  return [...unionFindings, ...perPackage.findings]
    .filter((f) => f.rule.startsWith('ai-tool-binding-'))
    .map(({ severity, rule, where }) => ({ severity, rule, where }));
}

describe('tool-record binding verdicts through the union and per-package passes', () => {
  it('the artifact\'s own id is another package\'s: the pair record stays a warning', () => {
    expect(reported('com.acme.billing')).toEqual([
      { severity: 'warning', rule: AI_TOOL_BINDING_TARGET_UNKNOWN, where: 'package \'com.acme.crm.custom\' — tool "qualify_tool" · binding' },
      { severity: 'error', rule: AI_TOOL_BINDING_TARGET_UNKNOWN, where: 'package \'com.acme.billing\' — tool "bill_tool" · binding' },
    ]);
  });

  it('the artifact\'s own id is the pair\'s: the other package\'s dangling binding stays an error', () => {
    expect(reported('com.acme.crm.custom')).toEqual([
      { severity: 'warning', rule: AI_TOOL_BINDING_TARGET_UNKNOWN, where: 'package \'com.acme.crm.custom\' — tool "qualify_tool" · binding' },
      { severity: 'error', rule: AI_TOOL_BINDING_TARGET_UNKNOWN, where: 'package \'com.acme.billing\' — tool "bill_tool" · binding' },
    ]);
  });
});
