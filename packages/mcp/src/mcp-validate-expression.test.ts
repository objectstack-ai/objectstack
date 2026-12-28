// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach } from 'vitest';

import {
  EVALUATED_EXPRESSION_SOURCE_REQUIRED,
  TYPED_EXPRESSION_SOURCE_REQUIRED,
} from '@objectstack/spec/shared';

import {
  AUTHORED_CONDITION_ID,
  AUTHORED_FLOW_NAME,
  AUTHORED_FORMULA_FIELD_NAME,
  AUTHORED_RULE_NAME,
  validateStackExpressions,
} from '@objectstack/lint';

import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { provisionSearchCompanion, SEARCH_COMPANION_FIELD } from '@objectstack/objectql/core';

import { MCPServerRuntime, describeServedObject } from './mcp-server-runtime.js';
import type { McpDataBridge } from './mcp-http-tools.js';

/**
 * A data bridge whose `describeObject` returns a realistic schema (field names
 * AND types), so the `validate_expression` tool can run the full build-time
 * check — including the #1928 type-soundness warning that needs field types.
 */
function makeBridge(): McpDataBridge {
  return {
    async listObjects() {
      return [{ name: 'crm_opportunity', label: 'Opportunity', fieldCount: 4 }];
    },
    async describeObject(name: string) {
      if (name !== 'crm_opportunity') return null;
      return {
        name: 'crm_opportunity',
        label: 'Opportunity',
        fields: [
          { name: 'amount', type: 'currency', label: 'Amount', required: false },
          { name: 'probability', type: 'percent', label: 'Probability', required: false },
          { name: 'title', type: 'text', label: 'Title', required: true },
          { name: 'is_active', type: 'boolean', label: 'Active', required: false },
          { name: 'stage', type: 'select', label: 'Stage', required: false },
        ],
      };
    },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
  };
}

function mcpRequest(body: unknown): Request {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
}

async function call(runtime: MCPServerRuntime, body: unknown, bridge?: unknown, allowSystemObjects?: boolean) {
  const res = await runtime.handleHttpRequest(mcpRequest(body), {
    bridge,
    parsedBody: body,
    ...(allowSystemObjects !== undefined ? { toolOptions: { allowSystemObjects } } : {}),
  } as never);
  const json = res.status === 202 ? null : await res.json();
  return { status: res.status, json };
}

const toolsCall = (id: number, name: string, args: Record<string, unknown>) => ({
  jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args },
});

async function validate(
  runtime: MCPServerRuntime,
  bridge: McpDataBridge,
  args: Record<string, unknown>,
  allowSystemObjects?: boolean,
) {
  const { json } = await call(runtime, toolsCall(1, 'validate_expression', args), bridge, allowSystemObjects);
  return JSON.parse(json.result.content[0].text);
}

describe('validate_expression MCP tool (#1928)', () => {
  let runtime: MCPServerRuntime;
  let bridge: McpDataBridge;

  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'objectstack-test', version: '9.9.9' });
    bridge = makeBridge();
  });

  it('registers as a read-only tool', async () => {
    const { json } = await call(runtime, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, bridge);
    const byName = Object.fromEntries(json.result.tools.map((t: any) => [t.name, t]));
    expect(byName.validate_expression).toBeDefined();
    expect(byName.validate_expression.annotations.readOnlyHint).toBe(true);
  });

  it('accepts a sound formula and reports its inferred type + in-scope context', async () => {
    const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'record.amount / 100', site: 'formula' });
    expect(r.ok).toBe(true);
    expect(r.errors).toHaveLength(0);
    expect(r.warnings).toHaveLength(0); // currency → dyn, so int-literal arithmetic is fine
    expect(r.inScope.fields).toContain('amount');
    expect(r.inScope.functions).toContain('daysBetween');
  });

  it('flags a bare field reference in a record-scoped formula (error)', async () => {
    const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'amount > 100', site: 'formula' });
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/bare reference `amount`|record\.amount/);
  });

  it('flags an unknown field with a did-you-mean (error)', async () => {
    const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'record.amont > 100', site: 'validation' });
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/unknown field `amont`/);
  });

  it('warns (does not error) on a text field misused in arithmetic — tier 4', async () => {
    const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'record.title * 2', site: 'formula' });
    expect(r.ok).toBe(true);
    expect(r.warnings.some((w: any) => /type mismatch/i.test(w.message))).toBe(true);
  });

  // [#29904] A validation rule fails closed, and the publish gate refuses the
  // comparison there; the tool's `validation` site answers what the gate will.
  it('errors on a text field ordered against a number at a validation site (#29904)', async () => {
    const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'record.title > 5', site: 'validation' });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e: any) => e.code)).toEqual(['type-mismatch-fail-closed']);
    expect(r.warnings).toHaveLength(0);
  });

  it('validates a flattened flow condition (bare fields correct; type-soundness still applies)', async () => {
    const ok = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'stage == "won" && amount > 1000', site: 'flow_condition' });
    expect(ok.ok).toBe(true);
    expect(ok.warnings).toHaveLength(0);
    // [#29926] A flow condition fails the run on the fault, and the publish
    // gate refuses the comparison on a record-triggered flow; the tool's
    // `flow_condition` site answers what the gate will.
    const bad = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'title * 2 > 10', site: 'flow_condition' });
    expect(bad.ok).toBe(false);
    expect(bad.warnings).toHaveLength(0);
    expect(bad.errors.map((e: any) => e.code)).toEqual(['type-mismatch-run-fails']);
    expect(bad.errors[0].message).toContain('fails the run');
  });

  // [#29959] The two facts the gate's fault-outcome ledger reads off the rule
  // and the flow, as optional inputs: for every value, the tool's verdict on
  // a text-vs-number comparison is the publish gate's own (severity and
  // message), read off `validateStackExpressions` on the same rule or flow.
  describe('answers the publish gate for each severity and trigger kind (#29959)', () => {
    const fields = { title: { type: 'text', required: true } };
    const typeVerdicts = (issues: ReturnType<typeof validateStackExpressions>) =>
      issues.filter((i) => /^type mismatch/.test(i.message)).map((i) => [i.severity, i.message]);
    const toolVerdicts = (r: { errors: { message: string }[]; warnings: { message: string }[] }) => [
      ...r.errors.map((e) => ['error', e.message]),
      ...r.warnings.map((w) => ['warning', w.message]),
    ];

    for (const severity of [undefined, 'error', 'warning', 'info'] as const) {
      it(`site validation, severity ${severity ?? '(omitted)'}`, async () => {
        const expression = 'record.title > 5';
        const gate = typeVerdicts(validateStackExpressions({
          objects: [{
            name: 'crm_opportunity',
            fields,
            validations: [{ name: 'r', type: 'script', condition: expression, message: 'm', ...(severity ? { severity } : {}) }],
          }],
        }));
        expect(gate).toHaveLength(1);
        const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression, site: 'validation', ...(severity ? { severity } : {}) });
        expect(toolVerdicts(r)).toEqual(gate);
      });
    }

    // The severity column is the ledger's own answer (`faultOutcomeOf`): a
    // time-relative sweep binds a row of the swept object as its record
    // (#29959) — `objectName`'s, unless `sweepObject` names another (#30026).
    // `startObject: null` is a start node naming no objectName: the gate then
    // types the conditions against the swept object, the tool's `objectName`.
    const sweep = (object: string) => ({ timeRelative: { object, field: 'close_date', offsetDays: 1 }, schedule: '0 * * * *' });
    for (const [label, triggerKind, sweepObject, startObject, startConfig, flowType, severity] of [
      ['(omitted)', undefined, undefined, 'crm_opportunity', { triggerType: 'record-after-update' }, 'autolaunched', 'error'],
      ['record_change', 'record_change', undefined, 'crm_opportunity', { triggerType: 'record-after-create' }, 'autolaunched', 'error'],
      ['time_relative', 'time_relative', undefined, 'crm_opportunity', sweep('crm_opportunity'), 'autolaunched', 'error'],
      ['time_relative, sweepObject objectName', 'time_relative', 'crm_opportunity', 'crm_opportunity', sweep('crm_opportunity'), 'autolaunched', 'error'],
      ['time_relative, start names no objectName', 'time_relative', undefined, null, sweep('crm_opportunity'), 'autolaunched', 'error'],
      ['time_relative, sweepObject another object', 'time_relative', 'crm_task', 'crm_opportunity', sweep('crm_task'), 'autolaunched', 'warning'],
      ['schedule', 'schedule', undefined, 'crm_opportunity', { schedule: '0 * * * *' }, 'autolaunched', 'warning'],
      ['api', 'api', undefined, 'crm_opportunity', {}, 'api', 'warning'],
      ['none', 'none', undefined, 'crm_opportunity', {}, 'autolaunched', 'warning'],
    ] as const) {
      it(`site flow_condition, triggerKind ${label}`, async () => {
        const expression = 'title * 2 > 10';
        const gate = typeVerdicts(validateStackExpressions({
          objects: [{ name: 'crm_opportunity', fields }, { name: 'crm_task', fields: { close_date: { type: 'date' } } }],
          flows: [{
            name: 'f',
            type: flowType,
            nodes: [
              { id: 'start', type: 'start', config: { ...(startObject ? { objectName: startObject } : {}), condition: expression, ...startConfig } },
              { id: 'end', type: 'end' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'end' }],
          }],
        }));
        expect(gate).toHaveLength(1);
        expect(gate[0]![0]).toBe(severity);
        const r = await validate(runtime, bridge, {
          objectName: 'crm_opportunity', expression, site: 'flow_condition',
          ...(triggerKind ? { triggerKind } : {}), ...(sweepObject ? { sweepObject } : {}),
        });
        expect(toolVerdicts(r)).toEqual(gate);
      });
    }

    it('refuses an input on a site it does not describe', async () => {
      for (const args of [
        { site: 'flow_condition', severity: 'warning' },
        { site: 'formula', severity: 'error' },
        { severity: 'info' },
        { site: 'validation', triggerKind: 'api' },
        { triggerKind: 'record_change' },
        // [#30026] The swept object describes a time-relative flow alone.
        { site: 'flow_condition', sweepObject: 'crm_task' },
        { site: 'flow_condition', triggerKind: 'record_change', sweepObject: 'crm_task' },
        { site: 'validation', sweepObject: 'crm_task' },
        { sweepObject: 'crm_task' },
        // [#33147] The start condition describes a flow; the field, a formula's.
        { site: 'validation', startCondition: 'true' },
        { startCondition: 'true' },
        // [#33176] …and so do the flow's declared variables.
        { site: 'validation', variables: [{ name: 'title', type: 'text' }] },
        { site: 'template', variables: [{ name: 'title', type: 'text' }] },
        { variables: [] },
        { site: 'validation', field: 'title' },
        { site: 'flow_condition', field: 'title' },
        { site: 'template', field: 'title' },
      ]) {
        const { json } = await call(runtime, toolsCall(1, 'validate_expression', { objectName: 'crm_opportunity', expression: 'record.title > 5', ...args }), bridge);
        const { result } = json as { result: { isError?: boolean; content: { text: string }[] } };
        expect(result.isError, JSON.stringify(args)).toBe(true);
        expect(result.content[0]!.text, JSON.stringify(args)).toMatch(/applies only with site/);
      }
    });

    it('leaves a well-typed condition clean at every input', async () => {
      for (const severity of ['error', 'warning', 'info'] as const) {
        const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'size(record.title) > 5', site: 'validation', severity });
        expect([r.errors, r.warnings], severity).toEqual([[], []]);
      }
      for (const triggerKind of ['record_change', 'time_relative', 'schedule', 'api', 'none'] as const) {
        const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'size(title) > 5', site: 'flow_condition', triggerKind });
        expect([r.errors, r.warnings], triggerKind).toEqual([[], []]);
      }
    });
  });

  it('errors clearly when the object does not exist', async () => {
    const { json } = await call(runtime, toolsCall(1, 'validate_expression', { objectName: 'nope', expression: 'record.x > 1' }), bridge);
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/not found/i);
  });

  // A blank source is refused by the save/build gate (the spec's evaluated-slot
  // and template-slot input schemas). The tool's verdict must be that gate's:
  // ok:false, the schema's own issue code, and its published sentence.
  describe('a blank or whitespace-only expression gets the save gate verdict', () => {
    for (const expression of ['', '   ', '\t\n ']) {
      for (const site of ['formula', 'validation', 'flow_condition'] as const) {
        it(`refuses ${JSON.stringify(expression)} at site ${site}`, async () => {
          const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression, site });
          expect(r.ok).toBe(false);
          expect(r.errors).toHaveLength(1);
          expect(r.errors[0].code).toBe('invalid_union');
          expect(r.errors[0].message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
          expect(r.warnings).toHaveLength(0);
          expect(r.inferredType).toBeUndefined();
          // The scope context still comes back, so the agent can self-correct.
          expect(r.inScope.fields).toContain('amount');
        });
      }
      it(`refuses ${JSON.stringify(expression)} at site template with the template sentence`, async () => {
        const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression, site: 'template' });
        expect(r.ok).toBe(false);
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0].code).toBe('invalid_union');
        expect(r.errors[0].message).toBe(TYPED_EXPRESSION_SOURCE_REQUIRED.template);
      });
    }

    it('defaults to the formula site when none is given', async () => {
      const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: '' });
      expect(r.ok).toBe(false);
      expect(r.errors[0].message).toBe(EVALUATED_EXPRESSION_SOURCE_REQUIRED);
    });

    it('keeps the verdict of a non-blank control expression unchanged', async () => {
      const r = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: ' record.amount / 100 ', site: 'formula' });
      expect(r.ok).toBe(true);
      expect(r.errors).toHaveLength(0);
      expect(r.inferredType).toBeDefined();
      const t = await validate(runtime, bridge, { objectName: 'crm_opportunity', expression: 'Hi {{ record.title }}', site: 'template' });
      expect(t.ok).toBe(true);
      expect(t.errors).toHaveLength(0);
    });
  });

  it('refuses system objects (fail-closed guard)', async () => {
    const { json } = await call(runtime, toolsCall(1, 'validate_expression', { objectName: 'sys_user', expression: 'record.x > 1' }), bridge);
    expect(json.result.isError).toBe(true);
    expect(JSON.parse(json.result.content[0].text).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });
});

// [#32640] A relationship read BOTH through a reference field
// (`record.balance.remaining`) and as a plain value (`record.balance`) cannot
// be served: the save/publish gate refuses it (`expression-invalid`) at a
// validation rule's condition and at a formula field's `expression`, the two
// sites where the engine hydrates one hop. The tool runs the gate's own judge
// there, so its verdict at those sites is the gate's, read off
// `validateStackExpressions` on the same rule or field.
describe('validate_expression answers the gate on relationship traversal (#32640)', () => {
  const REQ = 'rtbw_leave_req';
  const BAL = 'rtbw_leave_bal';
  // Required, so the gate's null-guard pass has nothing to say and the two
  // verdicts compare whole — `balance` too, so the gate's refusal of a hop
  // through an optional reference (#41833) has nothing to say either. (This bridge serves no definition, so the tool
  // runs the shared validator alone: the gate's other passes are pinned in
  // the #32872 block below.)
  const reqFields = {
    leave_type: { type: 'text', label: 'Leave type', required: true },
    days: { type: 'number', label: 'Days', required: true },
    balance: { type: 'lookup', label: 'Balance', reference: BAL, required: true },
  };
  const balFields = {
    remaining: { type: 'number', label: 'Remaining', required: true },
    owner: { type: 'lookup', label: 'Owner', reference: REQ },
  };
  const leaveBridge = (): McpDataBridge => ({
    ...makeBridge(),
    async listObjects() {
      return [{ name: REQ }, { name: BAL }];
    },
    async describeObject(name: string) {
      const fields = name === REQ ? reqFields : name === BAL ? balFields : null;
      if (!fields) return null;
      return { name, fields: Object.entries(fields).map(([n, f]) => ({ name: n, ...f })) };
    },
  });
  const verdicts = (r: { errors: { message: string }[]; warnings: { message: string }[] }) => [
    ...r.errors.map((e) => ['error', e.message]),
    ...r.warnings.map((w) => ['warning', w.message]),
  ];
  const gateVerdicts = (issues: ReturnType<typeof validateStackExpressions>) =>
    issues.map((i) => [i.severity ?? 'error', i.message]);
  const ruleGate = (expression: string) => gateVerdicts(validateStackExpressions({
    objects: [
      { name: REQ, fields: reqFields, validations: [{ name: 'r', type: 'script', condition: expression, message: 'm' }] },
      { name: BAL, fields: balFields },
    ],
  }));
  const formulaGate = (expression: string) => gateVerdicts(validateStackExpressions({
    objects: [
      { name: REQ, fields: { ...reqFields, after: { type: 'formula', label: 'After', expression } } },
      { name: BAL, fields: balFields },
    ],
  }));

  let runtime: MCPServerRuntime;
  let bridge: McpDataBridge;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'objectstack-test', version: '9.9.9' });
    bridge = leaveBridge();
  });

  const READ_TWICE = [
    'has(record.balance) && record.leave_type == "annual" && record.days > record.balance.remaining',
    'record.balance != null && record.days > record.balance.remaining',
  ];

  for (const expression of READ_TWICE) {
    it(`site validation refuses what the gate refuses: ${expression}`, async () => {
      const gate = ruleGate(expression);
      expect(gate).toHaveLength(1);
      expect(gate[0]![0]).toBe('error');
      const r = await validate(runtime, bridge, { objectName: REQ, expression, site: 'validation' });
      expect(r.ok).toBe(false);
      expect(r.errors.map((e: { code: string }) => e.code)).toEqual(['traversal-bare-and-traversed']);
      expect(verdicts(r)).toEqual(gate);
    });

    it(`site formula refuses what the gate refuses: ${expression}`, async () => {
      const value = `${expression} ? 1 : 0`;
      const gate = formulaGate(value);
      expect(gate).toHaveLength(1);
      expect(gate[0]![0]).toBe('error');
      const r = await validate(runtime, bridge, { objectName: REQ, expression: value, site: 'formula' });
      expect(r.ok).toBe(false);
      expect(r.errors.map((e: { code: string }) => e.code)).toEqual(['traversal-bare-and-traversed']);
      expect(verdicts(r)).toEqual(gate);
    });
  }

  it('site validation refuses a second hop as the gate does', async () => {
    const expression = 'record.balance.owner.days > 1';
    const r = await validate(runtime, bridge, { objectName: REQ, expression, site: 'validation' });
    expect(r.errors.map((e: { code: string }) => e.code)).toContain('traversal-multi-hop');
    const gate = ruleGate(expression);
    for (const v of verdicts(r)) expect(gate).toContainEqual(v);
  });

  it('keeps one hop clean where the gate passes it', async () => {
    const expression = "record.leave_type == 'annual' && record.days > record.balance.remaining";
    expect(ruleGate(expression)).toEqual([]);
    const r = await validate(runtime, bridge, { objectName: REQ, expression, site: 'validation' });
    expect([r.errors, r.warnings]).toEqual([[], []]);
    expect(formulaGate(`${expression} ? 1 : 0`)).toEqual([]);
    const f = await validate(runtime, bridge, { objectName: REQ, expression: `${expression} ? 1 : 0`, site: 'formula' });
    expect([f.errors, f.warnings]).toEqual([[], []]);
  });

  // Nothing hydrates a flow condition: the gate does not run the traversal
  // checks there, and neither does the tool.
  it('leaves a flow condition to the gate verdict there (no traversal check)', async () => {
    const expression = READ_TWICE[1]!;
    const r = await validate(runtime, bridge, { objectName: REQ, expression, site: 'flow_condition' });
    expect(r.errors.map((e: { code: string }) => e.code)).not.toContain('traversal-bare-and-traversed');
    const gate = gateVerdicts(validateStackExpressions({
      objects: [{ name: REQ, fields: reqFields }, { name: BAL, fields: balFields }],
      flows: [{
        name: 'f',
        type: 'autolaunched',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: REQ, triggerType: 'record-after-update', condition: expression } },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
      }],
    }));
    expect(gate.filter(([, m]) => /read BOTH through the relationship/.test(m!))).toEqual([]);
    expect(verdicts(r).filter(([, m]) => /read BOTH through the relationship/.test(m!))).toEqual([]);
  });
});

// [#32872] At a validation rule and a formula field the publish gate judges
// with passes of its own beyond the shared validator, each private to
// `@objectstack/lint`'s walk. The tool asks the gate itself for them
// (`judgeAuthoredSiteExpression`) over the definitions the bridge serves
// (`servedObjectDefinitionOf`), so for each member below the tool refuses
// (or warns) where it answered `ok: true` before, in the gate's words, read
// off `validateStackExpressions` on the same rule or field. The list of the
// gate's passes at each site, and the pin that a new one cannot be added
// without this entry, is `packages/lint/src/authored-site-expression.test.ts`.
describe("validate_expression answers the gate's own passes at validation and formula sites (#32872)", () => {
  const OBJECTS: Record<string, Record<string, any>> = {
    gp_req: {
      name: 'gp_req',
      fields: {
        days: { type: 'number', label: 'Days' },
        title: { type: 'text', label: 'Title', required: true },
        // The three references a test below reads through are required: a hop
        // through an optional one is refused for itself (#41833), a verdict
        // the members here do not name.
        balance: { type: 'lookup', label: 'Balance', reference: 'gp_bal', required: true },
        meta: { type: 'lookup', label: 'Meta', reference: 'sys_metadata' },
        header: { type: 'master_detail', label: 'Header', reference: 'gp_bal' },
        approver: { type: 'lookup', label: 'Approver', reference: 'sys_user', required: true },
        gated: { type: 'lookup', label: 'Gated', reference: 'gp_gated', required: true },
      },
      // The object's own rule is the gate's business at its own door, never this call's.
      validations: [{ name: 'own', type: 'script', condition: 'record.days > 3', message: 'm' }],
    },
    gp_bal: { name: 'gp_bal', fields: { remaining: { type: 'number', label: 'Remaining', required: true } } },
    // A system object the bridge serves, which the tool's object-name guard
    // does not expose unless the server sets `allowSystemObjects`.
    sys_user: { name: 'sys_user', fields: { email: { type: 'text', label: 'Email', required: true } } },
    // An object the data API does not serve (`enable.apiEnabled: false`):
    // `describe_object` still describes it, as every MCP transport does.
    gp_gated: {
      name: 'gp_gated',
      enable: { apiEnabled: false },
      fields: { code: { type: 'text', label: 'Code', required: true } },
    },
    gp_ext: {
      name: 'gp_ext',
      external: { remoteName: 'customers' },
      fields: { email: { type: 'text', label: 'Email', required: true } },
    },
  };
  /** As the registry serves it: the injected system columns are declared fields; `describeObject` projects them. */
  const served = (name: string) => (OBJECTS[name] ? applyInjectedSystemColumns(OBJECTS[name]) : null);
  const reads: string[] = [];
  /** Every record read or write the tool asks the bridge for: none, on every call below. */
  const recordCalls: string[] = [];
  const gateBridge = (withDefinitions = true): McpDataBridge => ({
    ...makeBridge(),
    async query(object: string) {
      recordCalls.push(`query ${object}`);
      return { records: [] };
    },
    async get(object: string) {
      recordCalls.push(`get ${object}`);
      return null;
    },
    async listObjects() {
      return Object.keys(OBJECTS).map((name) => ({ name }));
    },
    async describeObject(name: string) {
      const def = served(name);
      if (!def) return null;
      return { name, fields: Object.entries(def.fields).map(([n, f]) => ({ name: n, ...(f as object) })) };
    },
    ...(withDefinitions
      ? {
          async servedObjectDefinitionOf(name: string) {
            reads.push(name);
            return served(name);
          },
        }
      : {}),
  });
  const verdicts = (r: { errors: { message: string }[]; warnings: { message: string }[] }) => [
    ...r.errors.map((e) => ['error', e.message]),
    ...r.warnings.map((w) => ['warning', w.message]),
  ];
  /** The gate's verdicts on the same rule or field, the object's own rules left out as the tool leaves them. */
  const gateOn = (site: 'validation' | 'formula', objectName: string, expression: string) => {
    const { validations: _own, ...subject } = OBJECTS[objectName]!;
    const judged = site === 'validation'
      ? { ...subject, validations: [{ name: AUTHORED_RULE_NAME, type: 'script', condition: expression, message: 'm' }] }
      : { ...subject, fields: { ...subject.fields, [AUTHORED_FORMULA_FIELD_NAME]: { type: 'formula', label: 'F', expression } } };
    const others = Object.keys(OBJECTS).filter((n) => n !== objectName).map((n) => OBJECTS[n]!);
    const name = site === 'validation' ? AUTHORED_RULE_NAME : AUTHORED_FORMULA_FIELD_NAME;
    return validateStackExpressions({ objects: [judged, ...others] })
      .filter((i) => i.where.includes(`'${name}'`))
      .map((i) => [i.severity ?? 'error', i.message]);
  };
  const sorted = (v: unknown[][]) => [...v].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'objectstack-test', version: '9.9.9' });
    reads.length = 0;
    recordCalls.length = 0;
  });

  // [member, site, object, expression, severity, the subject the finding names]
  const MEMBERS: Array<[string, 'validation' | 'formula', string, string, 'error' | 'warning', string]> = [
    ['null-guard gate', 'validation', 'gp_req', 'record.days > 3', 'error', 'days'],
    ['undeclared field one hop away', 'validation', 'gp_req', 'record.balance.nope > 1', 'error', 'nope'],
    ['undeclared field one hop away', 'formula', 'gp_req', 'record.balance.nope > 1 ? 1 : 0', 'error', 'nope'],
    ['hop into a stored-metadata table', 'validation', 'gp_req', "record.meta.name == 'x'", 'error', 'sys_metadata'],
    ['hop into a stored-metadata table', 'formula', 'gp_req', "record.meta.name == 'x' ? 1 : 0", 'error', 'sys_metadata'],
    ['a validation rule reading `parent`', 'validation', 'gp_req', 'parent.remaining > 1', 'error', 'parent'],
    ['unprovisioned anchor (warning)', 'validation', 'gp_ext', "record.owner_id == 'u1'", 'warning', 'owner_id'],
    ['unprovisioned anchor (warning)', 'formula', 'gp_ext', "record.owner_id == 'u1' ? 1 : 0", 'warning', 'owner_id'],
  ];

  it('judges the authored body: an injected column is no declared nullable field', async () => {
    const expression = "record.created_at > timestamp('2020-01-01T00:00:00Z')";
    expect(gateOn('validation', 'gp_req', expression)).toEqual([]);
    const r = await validate(runtime, gateBridge(), { objectName: 'gp_req', expression, site: 'validation' });
    expect([r.ok, r.errors, r.warnings]).toEqual([true, [], []]);
  });

  for (const [member, site, objectName, expression, severity, names] of MEMBERS) {
    it(`site ${site}: ${member} — the tool gives the gate's verdict`, async () => {
      const gate = gateOn(site, objectName, expression);
      expect(gate.map(([level]) => level)).toEqual([severity]);
      const r = await validate(runtime, gateBridge(), { objectName, expression, site });
      expect(r.ok).toBe(severity !== 'error');
      expect(sorted(verdicts(r))).toEqual(sorted(gate));
      expect(verdicts(r).some(([, message]) => message!.includes(names))).toBe(true);
    });
  }

  it('reads the definition of each object the expression reads through, and no other', async () => {
    await validate(runtime, gateBridge(), { objectName: 'gp_req', expression: 'record.balance.nope > 1', site: 'validation' });
    expect(reads).toEqual(['gp_req', 'gp_bal']);
  });

  it('CONTROL — a clean rule and formula answer ok with the shape they always had', async () => {
    const expression = "record.title == 'x' && record.balance.remaining > 1";
    for (const [site, source] of [['validation', expression], ['formula', `${expression} ? 1 : 0`]] as const) {
      expect(gateOn(site, 'gp_req', source)).toEqual([]);
      const withGate = await validate(runtime, gateBridge(), { objectName: 'gp_req', expression: source, site });
      const before = await validate(runtime, gateBridge(false), { objectName: 'gp_req', expression: source, site });
      expect(withGate.ok).toBe(true);
      expect([withGate.errors, withGate.warnings]).toEqual([[], []]);
      expect(withGate).toEqual(before);
    }
  });

  it('a bridge that serves no definition answers the shared validator alone, as before', async () => {
    const r = await validate(runtime, gateBridge(false), { objectName: 'gp_req', expression: 'record.days > 3', site: 'validation' });
    expect([r.ok, r.errors, r.warnings]).toEqual([true, [], []]);
  });

  it('a hop target follows the same system-object fence as describe_object', async () => {
    const args = { objectName: 'gp_req', expression: 'record.approver.nope > 1', site: 'validation' };
    // The gate refuses the hop; a server that exposes system objects says so.
    expect(gateOn('validation', 'gp_req', args.expression).map(([level]) => level)).toEqual(['error']);
    const exposed = await validate(runtime, gateBridge(), args, true);
    expect(exposed.ok).toBe(false);
    expect(verdicts(exposed).some(([, message]) => message!.includes('nope'))).toBe(true);
    expect(reads).toEqual(['gp_req', 'sys_user']);
    // By default the target is neither read nor judged: the answer is the one
    // a bridge serving no definition gives, as `describe_object` refuses it.
    reads.length = 0;
    const fenced = await validate(runtime, gateBridge(), args);
    expect(reads).toEqual(['gp_req']);
    expect(fenced).toEqual(await validate(runtime, gateBridge(false), args));
    expect(verdicts(fenced).some(([, message]) => message!.includes('nope'))).toBe(false);
  });

  // [#22661] The hop target's DEFINITION is read, never a record of it: the
  // target's declared fields, which `describe_object` serves for the same
  // object whatever its `enable` block says. So a target the data API does
  // not serve is judged on the schema the caller can already describe, and
  // no row of it is read or served.
  it('judges a hop target the data API does not serve on its described schema, reading no record', async () => {
    const args = { objectName: 'gp_req', expression: 'record.gated.nope > 1', site: 'validation' };
    expect(gateOn('validation', 'gp_req', args.expression).map(([level]) => level)).toEqual(['error']);
    const r = await validate(runtime, gateBridge(), args);
    expect(r.ok).toBe(false);
    expect(verdicts(r).some(([, message]) => message!.includes('nope'))).toBe(true);
    expect(reads).toEqual(['gp_req', 'gp_gated']);
    // …a schema `describe_object` serves to the same caller…
    const { json } = await call(runtime, toolsCall(2, 'describe_object', { objectName: 'gp_gated' }), gateBridge());
    const described = JSON.parse((json as { result: { content: Array<{ text: string }> } }).result.content[0]!.text);
    expect(described.fields.map((f: { name: string }) => f.name)).toContain('code');
    // …and nothing of any record, of the target or of the subject.
    expect(recordCalls).toEqual([]);
  });

  it('does not judge a template: no definition is read there', async () => {
    await validate(runtime, gateBridge(), { objectName: 'gp_req', expression: '{{record.title}}', site: 'template' });
    expect(reads).toEqual([]);
  });

  // [#33147] Nothing hydrates a hop at a flow condition, so no target is read.
  it('reads the subject alone at a flow condition, whatever it reads through', async () => {
    await validate(runtime, gateBridge(), { objectName: 'gp_req', expression: 'record.balance.nope > 1', site: 'flow_condition' });
    expect(reads).toEqual(['gp_req']);
    expect(recordCalls).toEqual([]);
  });

  // ── [#33147] A flow condition, as the runtime publish gate judges a flow write ──

  /**
   * The gate's verdicts on the same condition in a record-triggered flow on
   * `objectName` (or the trigger `kind` names), on its one edge after the
   * start node (carrying `startCondition`), its locator spelled as the
   * tool's probe spells it.
   */
  const flowGateOn = (
    objectName: string,
    expression: string,
    {
      kind = 'record',
      startCondition,
      variables,
    }: { kind?: 'record' | 'schedule'; startCondition?: string; variables?: Array<Record<string, unknown>> } = {},
  ) => {
    const { validations: _own, ...subject } = OBJECTS[objectName]!;
    const others = Object.keys(OBJECTS).filter((n) => n !== objectName).map((n) => OBJECTS[n]!);
    const trigger = kind === 'record' ? { triggerType: 'record-after-update' } : { schedule: '0 * * * *' };
    const where = "flow 'g' · edge 'e1' (start→end) condition";
    const probe = `flow '${AUTHORED_FLOW_NAME}' · edge '${AUTHORED_CONDITION_ID}' (start→end) condition`;
    return validateStackExpressions({
      objects: [subject, ...others],
      flows: [{
        name: 'g',
        type: 'autolaunched',
        ...(variables ? { variables } : {}),
        nodes: [
          {
            id: 'start',
            type: 'start',
            config: { objectName, ...trigger, ...(startCondition !== undefined ? { condition: startCondition } : {}) },
          },
          { id: 'end', type: 'end' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'end', condition: expression }],
      }],
    })
      .filter((i) => i.where === where)
      .map((i) => [i.severity ?? 'error', i.message.split(where).join(probe)]);
  };

  // [member, object, condition, severity, the subject the finding names]
  const FLOW_MEMBERS: Array<[string, string, string, 'error' | 'warning', string]> = [
    ['null-guard gate on a record-triggered flow', 'gp_req', 'record.days > 3', 'error', 'record.days'],
    ['null-guard gate on `previous`', 'gp_req', 'previous.days > 3', 'error', 'previous.days'],
    ['unprovisioned anchor (warning)', 'gp_ext', "record.owner_id == 'u1'", 'warning', 'owner_id'],
  ];

  for (const [member, objectName, expression, severity, names] of FLOW_MEMBERS) {
    it(`site flow_condition: ${member} — the tool gives the gate's verdict`, async () => {
      const gate = flowGateOn(objectName, expression);
      expect(gate.map(([level]) => level)).toEqual([severity]);
      const r = await validate(runtime, gateBridge(), { objectName, expression, site: 'flow_condition' });
      expect(r.ok).toBe(severity !== 'error');
      expect(sorted(verdicts(r))).toEqual(sorted(gate));
      expect(verdicts(r).some(([, message]) => message!.includes(names))).toBe(true);
      // Before: the definition-less bridge, the shared validator alone, answered ok.
      const before = await validate(runtime, gateBridge(false), { objectName, expression, site: 'flow_condition' });
      expect([before.ok, before.errors, before.warnings]).toEqual([true, [], []]);
    });
  }

  it("site flow_condition: a bare name's null guard is os validate's, so the tool answers as before", async () => {
    // `os validate` refuses it on a flow whose bindings it can see; the
    // runtime publish gate cannot see them and does not, nor does the tool.
    expect(flowGateOn('gp_req', 'days > 3').map(([level]) => level)).toEqual(['error']);
    const args = { objectName: 'gp_req', expression: 'days > 3', site: 'flow_condition' };
    expect(await validate(runtime, gateBridge(), args)).toEqual(await validate(runtime, gateBridge(false), args));
  });

  it('site flow_condition: a start condition that guards the read is honoured, as downstream of it at the gate', async () => {
    const args = { objectName: 'gp_req', expression: 'record.days > 3', site: 'flow_condition' };
    const startCondition = 'record.days != null';
    expect(flowGateOn('gp_req', args.expression, { startCondition })).toEqual([]);
    const guarded = await validate(runtime, gateBridge(), { ...args, startCondition });
    expect([guarded.ok, guarded.errors, guarded.warnings]).toEqual([true, [], []]);
    // The start condition's own findings are not this condition's.
    const clean = await validate(runtime, gateBridge(), { ...args, expression: "record.title == 'x'", startCondition: 'record.days > 3' });
    expect([clean.ok, clean.errors, clean.warnings]).toEqual([true, [], []]);
  });

  it('site flow_condition: the null guard is a record-triggered flow\'s alone', async () => {
    // (`os validate` refuses this flow's `record` root, unbound on a schedule
    // run; that is a whole-flow judgment the runtime publish gate leaves, so
    // only the null-guard sentence is read here.)
    const nullGuard = ([, message]: unknown[]) => String(message).includes('declares as nullable');
    expect(flowGateOn('gp_req', 'record.days > 3').filter(nullGuard)).toHaveLength(1);
    expect(flowGateOn('gp_req', 'record.days > 3', { kind: 'schedule' }).filter(nullGuard)).toEqual([]);
    const r = await validate(runtime, gateBridge(), { objectName: 'gp_req', expression: 'record.days > 3', site: 'flow_condition', triggerKind: 'schedule' });
    expect([r.ok, r.errors, r.warnings]).toEqual([true, [], []]);
  });

  // ── [#33176] The flow's declared variables ──

  /** A variable named like the text field `title`, which the run binds before it flattens the record. */
  const SHADOWING = [{ name: 'title', type: 'number' }];

  it("site flow_condition: given the flow's variables, a bare read of one is the variable — the gate's whole verdict", async () => {
    const expression = 'title * 2 > 10';
    // The gate, on a flow declaring `title`, its shared validator included:
    // the shadowed-read warning, and no type verdict, since the bare name
    // holds the variable, not the text field.
    const gate = flowGateOn('gp_req', expression, { variables: SHADOWING });
    expect(gate.map(([level]) => level)).toEqual(['warning']);
    const r = await validate(runtime, gateBridge(), { objectName: 'gp_req', expression, site: 'flow_condition', variables: SHADOWING });
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(verdicts(r)).toEqual(gate);
    // The finding names the variable and the object whose field it shadows.
    expect([r.warnings[0].message.includes('`title`'), r.warnings[0].message.includes('`gp_req`')]).toEqual([true, true]);
  });

  it('site flow_condition: CONTROL — without the variables the bare name is the field, as before', async () => {
    const args = { objectName: 'gp_req', expression: 'title * 2 > 10', site: 'flow_condition' };
    const r = await validate(runtime, gateBridge(), args);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e: { code: string }) => e.code)).toEqual(['type-mismatch-run-fails']);
    expect(r.warnings).toEqual([]);
    // …the answer the shared validator alone gives, the gate adding nothing.
    expect(r).toEqual(await validate(runtime, gateBridge(false), args));
  });

  it('site flow_condition: the shadowed-read warning is the gate\'s after a start condition too', async () => {
    const startCondition = 'record.days != null';
    const gate = flowGateOn('gp_req', "title == 'x'", { startCondition, variables: SHADOWING });
    expect(gate.map(([level]) => level)).toEqual(['warning']);
    const r = await validate(runtime, gateBridge(), {
      objectName: 'gp_req', expression: "title == 'x'", site: 'flow_condition', startCondition, variables: SHADOWING,
    });
    expect(verdicts(r)).toEqual(gate);
  });

  it('site flow_condition: a variable named like no field of the object gets no warning', async () => {
    const variables = [{ name: 'threshold', type: 'number' }];
    for (const expression of ['threshold > 3', "record.title == 'x' && threshold > 3"]) {
      expect(flowGateOn('gp_req', expression, { variables }), expression).toEqual([]);
      const r = await validate(runtime, gateBridge(), { objectName: 'gp_req', expression, site: 'flow_condition', variables });
      expect([r.ok, r.errors, r.warnings], expression).toEqual([true, [], []]);
    }
  });

  it('site flow_condition: a variable is judged by the spec\'s own flow-variable shape', async () => {
    for (const variable of [{ name: 'title' }, { name: '$record', type: 'object' }, { name: 'title', type: 'text', input: true }]) {
      const { json } = await call(
        runtime,
        toolsCall(1, 'validate_expression', { objectName: 'gp_req', expression: "title == 'x'", site: 'flow_condition', variables: [variable] }),
        gateBridge(),
      );
      const { result } = json as { result: { isError?: boolean; content: { text: string }[] } };
      expect(result.isError, JSON.stringify(variable)).toBe(true);
    }
    expect(reads).toEqual([]);
  });

  it('site flow_condition: CONTROL — a clean condition answers as the definition-less bridge does', async () => {
    for (const expression of ["record.title == 'x'", 'record.days != null && record.days > 3', "title == 'x'"]) {
      expect(flowGateOn('gp_req', expression)).toEqual([]);
      const args = { objectName: 'gp_req', expression, site: 'flow_condition' };
      const withGate = await validate(runtime, gateBridge(), args);
      expect([withGate.errors, withGate.warnings], expression).toEqual([[], []]);
      expect(withGate).toEqual(await validate(runtime, gateBridge(false), args));
    }
  });
});

// [#33147] The field a formula-site expression is authored on (`field`). A
// field the caller is served keeps its definition with the expression in
// place: a stored field gets the gate's stored-expression warnings, and a
// formula the cycle it would close. It resolves only through the definition
// the caller is served, so a field masked from the caller answers exactly as
// one the object does not declare.
describe('validate_expression judges the field being authored at the formula site (#33147)', () => {
  const STORED: Record<string, any> = {
    name: 'gp_stored',
    fields: {
      days: { type: 'number', label: 'Days', required: true },
      balance: { type: 'lookup', label: 'Balance', reference: 'gp_target' },
      stamp: { type: 'number', label: 'Stamp', expression: 'record.days' },
      f_x: { type: 'formula', label: 'X', expression: 'record.f_y + 1' },
      f_y: { type: 'formula', label: 'Y', expression: 'record.days * 2' },
      secret: { type: 'number', label: 'Secret', expression: 'record.days' },
    },
  };
  const TARGET = { name: 'gp_target', fields: { remaining: { type: 'number', label: 'Remaining', required: true } } };
  const OBJECTS: Record<string, Record<string, any>> = { gp_stored: STORED, gp_target: TARGET };
  /** As the caller is served it: `secret` is masked from this caller (ADR-0106 D1), at both reads. */
  const served = (name: string) => {
    const def = OBJECTS[name];
    if (!def) return null;
    const { secret: _masked, ...fields } = def.fields;
    return applyInjectedSystemColumns({ ...def, fields });
  };
  const bridge = (): McpDataBridge => ({
    ...makeBridge(),
    async listObjects() {
      return Object.keys(OBJECTS).map((name) => ({ name }));
    },
    async describeObject(name: string) {
      const def = served(name);
      if (!def) return null;
      return { name, fields: Object.entries(def.fields).map(([n, f]) => ({ name: n, ...(f as object) })) };
    },
    async servedObjectDefinitionOf(name: string) {
      return served(name);
    },
  });
  const verdicts = (r: { errors: { message: string }[]; warnings: { message: string }[] }) => [
    ...r.errors.map((e) => ['error', e.message]),
    ...r.warnings.map((w) => ['warning', w.message]),
  ];
  /** The gate's verdicts on field `name` of `gp_stored` with `expression` in place. */
  const gateOn = (name: string, expression: string) => {
    const where = `object 'gp_stored' · field '${name}' expression`;
    return validateStackExpressions({
      objects: [{ ...STORED, fields: { ...STORED.fields, [name]: { ...STORED.fields[name], expression } } }, TARGET],
    })
      .filter((i) => i.where === where)
      .map((i) => [i.severity ?? 'error', i.message]);
  };

  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'objectstack-test', version: '9.9.9' });
  });

  it("a stored field gets the gate's stored-expression warnings, where the formula probe gets none", async () => {
    for (const expression of ['record.balance.remaining + 1', 'record.days + (now() > now() ? 1 : 0)']) {
      const gate = gateOn('stamp', expression);
      expect(gate.length, expression).toBeGreaterThan(0);
      expect(gate.every(([level]) => level === 'warning'), expression).toBe(true);
      const r = await validate(runtime, bridge(), { objectName: 'gp_stored', expression, site: 'formula', field: 'stamp' });
      expect(r.ok).toBe(true);
      expect(r.warnings.map((w: { message: string }) => ['warning', w.message])).toEqual(gate);
      // [#46630] …under the rule id the save reports each by.
      expect(r.warnings.map((w: { code?: string }) => w.code)).toEqual([
        expression.includes('now()') ? 'stored-expression-volatile-input' : 'stored-expression-cross-record-input',
      ]);
      const unnamed = await validate(runtime, bridge(), { objectName: 'gp_stored', expression, site: 'formula' });
      expect([unnamed.errors, unnamed.warnings], expression).toEqual([[], []]);
    }
  });

  it('a formula is judged under its own name: the cycle it would close is refused', async () => {
    const expression = 'record.f_x + 1';
    const gate = gateOn('f_y', expression);
    expect(gate.map(([level]) => level)).toEqual(['error']);
    const r = await validate(runtime, bridge(), { objectName: 'gp_stored', expression, site: 'formula', field: 'f_y' });
    expect(r.ok).toBe(false);
    expect(verdicts(r)).toEqual(gate);
    const unnamed = await validate(runtime, bridge(), { objectName: 'gp_stored', expression, site: 'formula' });
    expect([unnamed.ok, unnamed.errors, unnamed.warnings]).toEqual([true, [], []]);
  });

  it('a field masked from the caller answers exactly as a field the object does not declare', async () => {
    for (const expression of ['record.balance.remaining + 1', 'record.days + (now() > now() ? 1 : 0)', 'record.f_x + 1']) {
      const args = { objectName: 'gp_stored', expression, site: 'formula' };
      const hidden = await validate(runtime, bridge(), { ...args, field: 'secret' });
      const absent = await validate(runtime, bridge(), { ...args, field: 'not_declared' });
      expect(hidden, expression).toEqual(absent);
      // …and both read as a new formula field: what no field name answers.
      expect(hidden, expression).toEqual(await validate(runtime, bridge(), args));
    }
  });

  it('refuses a field name that is not a field name', async () => {
    const { json } = await call(
      runtime,
      toolsCall(1, 'validate_expression', { objectName: 'gp_stored', expression: 'record.days', site: 'formula', field: 'Bad Name' }),
      bridge(),
    );
    expect((json as { result: { isError?: boolean } }).result.isError).toBe(true);
  });
});

describe('validate_expression keeps the hidden search companion out of scope', () => {
  // A field-scoped search object as the registry serves it with pinyin search
  // on: the companion stamped beside the declared fields, then projected the
  // way the transports project it.
  const authored = {
    name: 'sc_contact',
    label: 'Contact',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      email: { type: 'email', label: 'Email' },
    },
  };
  const served = provisionSearchCompanion(applyInjectedSystemColumns(authored));
  const bridge = (): McpDataBridge => ({
    ...makeBridge(),
    async listObjects() {
      return [{ name: 'sc_contact', label: 'Contact', fieldCount: Object.keys(served.fields).length }];
    },
    async describeObject(name: string) {
      return name === 'sc_contact' ? describeServedObject(served as never) : null;
    },
  });

  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 'objectstack-test', version: '9.9.9' });
  });

  it('the served object really carries the companion (precondition)', () => {
    expect(Object.keys(served.fields)).toContain(SEARCH_COMPANION_FIELD);
  });

  it('inScope.fields lists the ordinary fields and no companion', async () => {
    const r = await validate(runtime, bridge(), { objectName: 'sc_contact', expression: "record.name != ''", site: 'validation' });
    expect(r.ok).toBe(true);
    expect(r.inScope.fields).toContain('name');
    expect(r.inScope.fields).toContain('email');
    expect(r.inScope.fields).toContain('created_at');
    expect(r.inScope.fields).not.toContain(SEARCH_COMPANION_FIELD);
  });

  it('a read of the companion is refused as a field the object does not have, as os validate refuses it', async () => {
    const expression = `record.${SEARCH_COMPANION_FIELD} != ''`;
    const gate = validateStackExpressions({
      objects: [{ ...authored, validations: [{ name: AUTHORED_RULE_NAME, type: 'script', condition: expression, message: 'm' }] }],
    }).filter((i) => i.where.includes(`'${AUTHORED_RULE_NAME}'`));
    expect(gate.map((i) => i.severity ?? 'error')).toEqual(['error']);
    expect(gate[0]!.message).toContain(SEARCH_COMPANION_FIELD);

    for (const site of ['validation', 'formula', 'flow_condition'] as const) {
      const r = await validate(runtime, bridge(), { objectName: 'sc_contact', expression, site });
      expect(r.ok, site).toBe(false);
      const refused = r.errors.filter((e: { code?: string }) => e.code === 'unknown-field');
      expect(refused.map((e: { params?: { field?: string } }) => e.params?.field), site).toEqual([SEARCH_COMPANION_FIELD]);
    }
  });
});
