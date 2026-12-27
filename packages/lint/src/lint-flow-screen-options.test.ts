// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `flow-screen-option-type-mismatch` (`lint-flow-screen-options.ts`): a screen
 * field whose option values its `type` refuses on resume. That the verdict is
 * the resume's own is pinned in
 * `packages/cli/test/flow-screen-option-type-parity.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { lintFlowPatterns } from './lint-flow-patterns.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { FLOW_SCREEN_OPTION_TYPE_MISMATCH } from './lint-flow-screen-options.js';

type Rec = Record<string, unknown>;

const field = (type: string | undefined, values: unknown[], extra: Rec = {}): Rec => ({
  name: 'level',
  label: 'Level',
  ...(type === undefined ? {} : { type }),
  options: values.map((value, i) => ({ value, label: `Option ${i}` })),
  ...extra,
});

const screenFlow = (fields: unknown, config: Rec = {}): Rec => ({
  name: 'intake',
  label: 'Intake',
  type: 'screen',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { fields, ...config } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e0', source: 'start', target: 'ask' }, { id: 'e1', source: 'ask', target: 'end' }],
});

const mismatches = (flow: Rec) =>
  lintFlowPatterns({ flows: [flow] }).filter((f) => f.rule === FLOW_SCREEN_OPTION_TYPE_MISMATCH);

describe('flow-screen-option-type-mismatch', () => {
  it.each([
    ['number', ['low', 'high'], ["`'low'`", "`'high'`"]],
    ['text', [1, 2], ['`1`', '`2`']],
    ['currency', ['a'], ["`'a'`"]],
  ])('names the field, the options and the type: %s', (type, values, spelled) => {
    const findings = mismatches(screenFlow([field(type, values)]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      where: "flow 'intake' · node 'ask' (screen) · field 'level'",
      path: 'flows[0].nodes[1].config.fields[0].options',
    });
    for (const part of ["'level'", `\`type: '${type}'\``, ...spelled]) expect(findings[0].message).toContain(part);
    expect(findings[0].hint).toContain("`type: 'select'`");
  });

  it.each([
    ['select', ['low', 1, true]],
    ['number', [1, 2]],
    ['text', ['1', '2']],
    ['boolean', ['yes', 'no']],
    ['date', [1]],
    [undefined, [1]],
  ])('is silent where the resume takes every option: %s', (type, values) => {
    expect(mismatches(screenFlow([field(type, values)]))).toEqual([]);
  });

  it('is silent on a type that draws its own control instead of the picker', () => {
    expect(mismatches(screenFlow([field('file', ['a b']), field('lookup', [1], { reference: 'account' })]))).toEqual([]);
  });

  it('does not count an empty value: the resume reads it as no answer', () => {
    expect(mismatches(screenFlow([field('number', ['', 1, null])]))).toEqual([]);
  });

  it('names only the refused options when others fit, and reports each field once', () => {
    const findings = mismatches(screenFlow([field('number', [1, 'n/a']), field('text', ['x', 2], { name: 'code' })]));
    expect(findings.map((f) => f.path)).toEqual([
      'flows[0].nodes[1].config.fields[0].options',
      'flows[0].nodes[1].config.fields[1].options',
    ]);
    expect(findings[0].message).toContain("`'n/a'`");
    expect(findings[0].message).not.toContain('`1`');
    expect(findings[0].message).not.toContain('cannot be answered');
  });

  it('shortens a long list of refused options', () => {
    expect(mismatches(screenFlow([field('number', ['a', 'b', 'c', 'd', 'e', 'f', 'g'])]))[0].message)
      .toContain("`'e'` and 2 more");
  });

  it('is silent on a screen that never asks for its fields', () => {
    const bad = [field('number', ['low'])];
    expect(mismatches(screenFlow(bad, { waitForInput: false }))).toEqual([]);
    expect(mismatches(screenFlow(bad, { objectName: 'account' }))).toEqual([]);
  });

  it.each<[string, Rec, string]>([
    ['a loop body', { id: 'box', type: 'loop', label: 'Box', config: { collection: '{rows}', body: 'REGION' } }, 'config.body.nodes[0]'],
    ['a parallel branch', { id: 'box', type: 'parallel', label: 'Box', config: { branches: ['REGION'] } }, 'config.branches[0].nodes[0]'],
    ['a try region', { id: 'box', type: 'try_catch', label: 'Box', config: { try: 'REGION' } }, 'config.try.nodes[0]'],
  ])('reaches a screen inside %s, once', (_label, container, inner) => {
    const region = { nodes: [{ id: 'ask', type: 'screen', label: 'Ask', config: { fields: [field('number', ['low'])] } }], edges: [] };
    const flow = screenFlow([]);
    (flow.nodes as Rec[])[1] = JSON.parse(JSON.stringify(container).replace('"REGION"', JSON.stringify(region)));
    const findings = mismatches(flow);
    expect(findings).toHaveLength(1);
    expect(findings[0].where).toContain("'box'");
    expect(findings[0].path).toBe(`flows[0].nodes[1].${inner}.config.fields[0].options`);
  });

  it('survives malformed fields and options', () => {
    expect(mismatches(screenFlow([null, 'x', { type: 'number', options: [null, 'low'] }]))).toEqual([]);
    expect(mismatches(screenFlow('nope'))).toEqual([]);
  });

  it('refuses nothing: the flow still parses, and publish serves it as an advisory', () => {
    const flow = screenFlow([field('number', ['low', 'high'])]);
    expect(() => defineStack({ manifest: { id: 'com.example.intake', name: 'Intake', version: '1.0.0', type: 'app' }, flows: [flow] } as never)).not.toThrow();
    const result = runRuntimeAuthoringRules({ type: 'flow', item: flow });
    expect(result.errors).toEqual([]);
    expect(result.advisories.map((f) => f.rule)).toContain(FLOW_SCREEN_OPTION_TYPE_MISMATCH);
  });
});
