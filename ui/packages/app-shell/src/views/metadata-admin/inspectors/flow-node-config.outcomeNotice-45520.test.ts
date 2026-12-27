// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45520 — the approval step's "who tells the submitter the
 * outcome" setting in the flow designer. The hand-written table (drawn when
 * the engine serves no schema) and the served contract offer the same values
 * and the same default, and every reader is told in one plain sentence that
 * the platform does not check that the flow really sends something.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApprovalNodeConfigSchema } from '@objectstack/spec/automation';
import { fieldsForNodeType, localizeFlowFields, type FlowConfigField } from './flow-node-config.js';
import { jsonSchemaToFlowFields } from './json-schema-to-fields.js';

const pick = (fields: FlowConfigField[]) => fields.find((f) => f.id === 'outcomeNotice')!;
const table = () => fieldsForNodeType('approval');
const served = () => jsonSchemaToFlowFields(z.toJSONSchema(ApprovalNodeConfigSchema, { io: 'input' }))!;

describe('approval step: who tells the submitter the outcome (objectstack#45520)', () => {
  it('the table offers what the contract declares: the same values, the same default', () => {
    const [mine, contract] = [pick(table()), pick(served())];
    expect([mine.kind, contract.kind]).toEqual(['select', 'select']);
    expect(mine.options!.map((o) => o.value)).toEqual(contract.options!.map((o) => o.value));
    expect([mine.defaultValue, contract.defaultValue]).toEqual(['platform', 'platform']);
  });

  it.each([['the table', table], ['the served contract', served]] as const)(
    '%s says that nobody checks the flow sends something, in English and in Chinese',
    (_label, fields) => {
      expect(pick(fields()).help).toContain('does not check that the flow really sends something');
      expect(pick(localizeFlowFields('approval', fields(), 'zh-CN')).help).toContain('也不会检查流程是否真的发出了通知');
    },
  );
});
