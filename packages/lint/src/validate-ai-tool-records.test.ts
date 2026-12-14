// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0109 amendment, the M2 lint row] A tool record's binding judged against
// its target. Each check has a failing fixture and a passing one beside it.

import { describe, expect, it } from 'vitest';

import { ToolSchema } from '@objectstack/spec/ai';

import { AUTHORING_RULES } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { AI_TOOL_EFFECT_READ_FLOW_WRITES_EXPLANATION } from './rule-explanations/ai-tool-records.js';
import { FLOW_WRITE_NODE_TYPES } from './validate-flow-node-writes.js';
import {
  AI_TOOL_BINDING_INPUT_UNKNOWN,
  AI_TOOL_BINDING_INPUT_UNSOURCED,
  AI_TOOL_BINDING_MCP_UNNARROWED,
  AI_TOOL_BINDING_NOT_HEADLESS,
  AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
  AI_TOOL_BINDING_TARGET_UNKNOWN,
  AI_TOOL_EFFECT_READ_FLOW_WRITES,
  hasHeadlessInvocationPath,
  validateAiToolRecords,
} from './validate-ai-tool-records.js';

type AnyRec = Record<string, unknown>;

function tool(binding: AnyRec, extra: AnyRec = {}): AnyRec {
  return {
    name: 'open_case_tool',
    label: 'Open case',
    description: 'Opens a support case',
    parameters: { type: 'object', properties: { subject: { type: 'string' } } },
    binding,
    ...extra,
  };
}

const openCase: AnyRec = {
  name: 'open_case',
  label: 'Open case',
  type: 'script',
  target: 'open_case_handler',
  params: [{ name: 'subject', type: 'text', required: true }],
};

function stackWith(tools: AnyRec[], extra: AnyRec = {}): AnyRec {
  return {
    manifest: { id: 'com.acme.support', type: 'app' },
    objects: [{ name: 'support_case', fields: { subject: { type: 'text', required: true } }, actions: [openCase] }],
    actions: [{ name: 'sync_all', label: 'Sync', type: 'script', body: { language: 'js', source: 'return 1;' } }],
    flows: [{ name: 'triage_flow', label: 'Triage', type: 'autolaunched' }],
    tools,
    ...extra,
  };
}

const rulesOf = (stack: AnyRec) => validateAiToolRecords(stack).map((f) => `${f.severity}:${f.rule}:${f.path}`);

describe('ai-tool-binding-target-unknown', () => {
  it('passes an object-bound action, a top-level action and a flow the package declares', () => {
    expect(rulesOf(stackWith([
      tool({ type: 'action', objectName: 'support_case', name: 'open_case', input: { subject: { param: 'subject' } } }),
      tool({ type: 'action', name: 'sync_all' }, { name: 'sync_tool' }),
      tool({ type: 'flow', name: 'triage_flow' }, { name: 'triage_tool' }),
    ]))).toEqual([]);
  });

  it('refuses an action and a flow the package does not declare', () => {
    const findings = validateAiToolRecords(stackWith([
      tool({ type: 'action', objectName: 'support_case', name: 'open_cases' }),
      tool({ type: 'flow', name: 'triage_flows' }, { name: 'triage_tool' }),
    ]));
    expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`)).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.objectName`,
      `error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[1].binding.name`,
    ]);
    expect(findings[0].message).toContain('Did you mean "open_case"?');
    expect(findings[1].message).toContain('Did you mean "triage_flow"?');
  });

  it('A8: a binding with no objectName never resolves to an object-bound action, and the fix names the object', () => {
    const [finding] = validateAiToolRecords(stackWith([tool({ type: 'action', name: 'open_case' })]));
    expect(finding.rule).toBe(AI_TOOL_BINDING_TARGET_UNKNOWN);
    expect(finding.severity).toBe('error');
    expect(finding.hint).toContain("objectName: 'support_case'");
  });

  it('A8: a binding naming an object for a top-level action is told to drop it', () => {
    const [finding] = validateAiToolRecords(stackWith([tool({ type: 'action', objectName: 'support_case', name: 'sync_all' })]));
    expect(finding.rule).toBe(AI_TOOL_BINDING_TARGET_UNKNOWN);
    expect(finding.hint).toContain('remove `binding.objectName`');
  });

  describe('an action declared under the object-less owner key resolves as the door resolves it', () => {
    // The tool-record door's `forwardAction`: a binding with no `objectName`
    // names any row whose owner key is object-less (`isObjectLessActionKey`:
    // absent, 'global' or '*'); a binding with one names the row of exactly
    // that key, and a standalone action declaring none is keyed 'global'.
    const ping = (objectName?: string): AnyRec => ({
      name: 'ping_all', label: 'Ping', type: 'script', target: 'ping_handler', ...(objectName ? { objectName } : {}),
    });
    const bind = (objectName?: string) => tool({ type: 'action', ...(objectName ? { objectName } : {}), name: 'ping_all' });
    const withPing = (action: AnyRec, binding: AnyRec) => stackWith([binding], { actions: [action] });

    it.each(['global', '*'])('a binding with no objectName resolves a top-level action declared with objectName \'%s\'', (key) => {
      expect(rulesOf(withPing(ping(key), bind()))).toEqual([]);
    });

    it('a binding with objectName \'global\' resolves a top-level action declaring no objectName (keyed \'global\')', () => {
      expect(rulesOf(withPing(ping(), bind('global')))).toEqual([]);
      expect(rulesOf(withPing(ping('global'), bind('global')))).toEqual([]);
    });

    it('the resolved object-less action is judged downstream: it takes no record key, either spelling', () => {
      for (const key of ['global', '*']) {
        const record = tool({ type: 'action', name: 'ping_all', input: { recordId: 'r1' } });
        expect(rulesOf(withPing(ping(key), record))).toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.recordId`]);
      }
    });

    it('the publish door gives the same verdict on the host\'s read of the package, both spellings', () => {
      for (const key of ['global', '*']) {
        const door = { packageId: 'com.acme.support', packages: [{ id: 'com.acme.support', manifest: { type: 'app' }, actions: [ping(key)], flows: [], objects: [] }] };
        expect(validateAiToolRecords({ tools: [bind()] }, door)).toEqual([]);
        const [miss] = validateAiToolRecords({ tools: [tool({ type: 'action', name: 'ping_any' })] }, door);
        expect(`${miss.severity}:${miss.rule}`).toBe(`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}`);
      }
    });

    it('control: a name no action bears is still refused, and an exact key the door does not match is too', () => {
      const [unknown] = validateAiToolRecords(withPing(ping('global'), tool({ type: 'action', name: 'ping_any' })));
      expect(`${unknown.severity}:${unknown.rule}:${unknown.path}`).toBe(`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`);
      expect(unknown.message).toContain('Did you mean "ping_all"?');
      // The door matches a named key exactly: 'global' never names a '*' row.
      const [star] = validateAiToolRecords(withPing(ping('*'), bind('global')));
      expect(`${star.severity}:${star.rule}`).toBe(`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}`);
      expect(star.hint).toContain('remove `binding.objectName`');
      // An object's name is not an object-less key: the object-bound action stays unresolved without it (A8).
      expect(rulesOf(stackWith([bind()], { actions: [ping('support_case')] })))
        .toEqual([`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`]);
    });
  });

  it('skips a platform-stamped record and a record with no binding (both are the parse\'s)', () => {
    expect(rulesOf(stackWith([
      tool({ type: 'action', name: 'nothing' }, { _provenance: 'platform' }),
      { name: 'bare', label: 'b', description: 'd', parameters: {} },
    ]))).toEqual([]);
  });
});

describe('reach: own package, and the pair\'s base app (A1, A9)', () => {
  const base: AnyRec = {
    id: 'com.acme.crm',
    type: 'app',
    objects: [{ name: 'crm_lead', fields: {}, actions: [{ name: 'qualify', label: 'Q', type: 'script', target: 'h' }] }],
    flows: [{ name: 'lead_flow', label: 'L', type: 'autolaunched' }],
  };
  const sibling: AnyRec = {
    id: 'com.acme.billing',
    type: 'app',
    actions: [{ name: 'invoice', label: 'I', type: 'script', target: 'h' }],
    flows: [{ name: 'bill_flow', label: 'B', type: 'autolaunched' }],
  };
  const platform: AnyRec = {
    id: 'sys.core',
    type: 'plugin',
    scope: 'system',
    actions: [{ name: 'reset', label: 'R', type: 'script', target: 'h' }],
  };
  // The CLI's per-package pass: the body as the stack, its own manifest, the artifact's packages.
  const asPackageStack = (body: AnyRec, all: AnyRec[]): AnyRec => ({
    ...body,
    manifest: body,
    packages: all.map((manifest) => ({ manifest })),
  });

  it('refuses a target another package of the artifact declares, naming it', () => {
    const own: AnyRec = { id: 'com.acme.support', type: 'app', tools: [
      tool({ type: 'action', name: 'invoice' }),
      tool({ type: 'flow', name: 'bill_flow' }, { name: 'bill_tool' }),
    ] };
    const findings = validateAiToolRecords(asPackageStack(own, [own, sibling]));
    expect(findings.map((f) => `${f.severity}:${f.rule}`)).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}`,
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}`,
    ]);
    expect(findings[0].message).toContain('"com.acme.billing"');
  });

  it('a declared dependency widens nothing', () => {
    const own: AnyRec = {
      id: 'com.acme.support', type: 'app', dependencies: { 'com.acme.billing': '^1.0.0' },
      tools: [tool({ type: 'action', name: 'invoice' })],
    };
    expect(rulesOf(asPackageStack(own, [own, sibling]))).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[0].binding.name`,
    ]);
  });

  it('a record in the pair binds an action and a flow of its base app', () => {
    const pair: AnyRec = { id: 'com.acme.crm.custom', type: 'module', tools: [
      tool({ type: 'action', objectName: 'crm_lead', name: 'qualify' }),
      tool({ type: 'flow', name: 'lead_flow' }, { name: 'lead_tool' }),
    ] };
    expect(rulesOf(asPackageStack(pair, [base, pair, sibling]))).toEqual([]);
  });

  it('the pair reaches nothing of another app, and nothing of a platform package (G-g)', () => {
    const pair: AnyRec = { id: 'com.acme.crm.custom', type: 'module', tools: [
      tool({ type: 'action', name: 'invoice' }),
      tool({ type: 'action', name: 'reset' }, { name: 'reset_tool' }),
    ] };
    expect(rulesOf(asPackageStack(pair, [base, pair, sibling, platform]))).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[0].binding.name`,
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[1].binding.name`,
    ]);
  });

  it('a platform package\'s own pair opens nothing of it either (G-g)', () => {
    const platformPair: AnyRec = { id: 'sys.core.custom', type: 'module', tools: [tool({ type: 'action', name: 'reset' })] };
    expect(rulesOf(asPackageStack(platformPair, [platform, platformPair]))).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[0].binding.name`,
    ]);
  });

  it('a record a platform package holds is refused even for its own package\'s target (G-g)', () => {
    const held: AnyRec = { ...platform, flows: [{ name: 'reset_flow', label: 'R', type: 'autolaunched' }], tools: [
      tool({ type: 'action', name: 'reset' }),
      tool({ type: 'flow', name: 'reset_flow' }, { name: 'reset_flow_tool' }),
    ] };
    const findings = validateAiToolRecords(asPackageStack(held, [held]));
    expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`)).toEqual([
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[0].binding.name`,
      `error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}:tools[1].binding.name`,
    ]);
    expect(findings[0].message).toContain('platform package');
    // CONTROL: the same records in an app package resolve clean.
    const app: AnyRec = { ...held, id: 'com.acme.tools', type: 'app', scope: undefined };
    expect(rulesOf(asPackageStack(app, [app]))).toEqual([]);
  });

  it('a pair whose base app the artifact does not carry is told so, at warning', () => {
    const pair: AnyRec = { id: 'com.acme.crm.custom', type: 'module', tools: [tool({ type: 'action', objectName: 'crm_lead', name: 'qualify' })] };
    const [finding] = validateAiToolRecords(asPackageStack(pair, [pair]));
    expect(`${finding.severity}:${finding.rule}`).toBe(`warning:${AI_TOOL_BINDING_TARGET_UNKNOWN}`);
    expect(finding.hint).toContain('the artifact does not carry it');
  });
});

describe('the union pass never says more than the per-package pass', () => {
  // The union pass's stack as the CLI builds it (`authoringRuleUnionStack`):
  // the artifact's own manifest, every package's collections folded to the
  // top level, and the artifact's `packages[]`.
  const unionOf = (artifactId: string, bodies: AnyRec[]): AnyRec => {
    const folded: AnyRec = { manifest: { id: artifactId, type: 'app' }, packages: bodies.map((manifest) => ({ manifest })) };
    for (const key of ['objects', 'actions', 'flows', 'tools']) {
      const items = bodies.flatMap((b) => (Array.isArray(b[key]) ? (b[key] as unknown[]) : []));
      if (items.length > 0) folded[key] = items;
    }
    return folded;
  };
  const asPackageStack = (body: AnyRec, all: AnyRec[]): AnyRec => ({ ...body, manifest: body, packages: all.map((manifest) => ({ manifest })) });
  const pair: AnyRec = { id: 'com.acme.crm.custom', type: 'module', tools: [tool({ type: 'action', objectName: 'crm_lead', name: 'qualify' })] };
  const other: AnyRec = { id: 'com.acme.billing', type: 'app', tools: [tool({ type: 'action', name: 'invoice_missing' }, { name: 'bill_tool' })] };

  it('a pair without its base app in an artifact whose own id is another package\'s: the union is silent, the package pass warns', () => {
    const bodies = [pair, other];
    expect(rulesOf(unionOf('com.acme.billing', bodies))).toEqual([]);
    expect(rulesOf(asPackageStack(pair, bodies))).toEqual([`warning:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.objectName`]);
  });

  it('an artifact whose own id is the pair\'s: another package\'s dangling binding stays the package pass\'s error', () => {
    const bodies = [pair, other];
    expect(rulesOf(unionOf('com.acme.crm.custom', bodies))).toEqual([]);
    expect(rulesOf(asPackageStack(other, bodies))).toEqual([`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`]);
  });

  it('A12: the union does not warn from another package\'s same-named exposed action', () => {
    const exposedHolder: AnyRec = {
      id: 'com.acme.exposed', type: 'app',
      actions: [{ name: 'sync_all', label: 'S', type: 'script', target: 'h', ai: { exposed: true, description: 'Syncs' } }],
    };
    const quiet: AnyRec = {
      id: 'com.acme.quiet', type: 'app',
      actions: [{ name: 'sync_all', label: 'S', type: 'script', target: 'h' }],
      tools: [tool({ type: 'action', name: 'sync_all', input: { mode: 'full' } }, { name: 'sync_tool' })],
    };
    const bodies = [exposedHolder, quiet];
    expect(rulesOf(unionOf('com.acme.exposed', bodies))).toEqual([]);
    expect(rulesOf(asPackageStack(quiet, bodies))).toEqual([]);
  });

  it('a record no carried package holds is still judged in the union pass', () => {
    const stack = { ...unionOf('com.acme.billing', [other]), tools: [tool({ type: 'flow', name: 'nowhere_flow' }, { name: 'top_tool' })] };
    expect(rulesOf(stack)).toEqual([`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`]);
  });
});

describe('the publish door judges the written record in its own package\'s pass', () => {
  // The host hands each package's installed manifest, which is the package
  // body as the registry records it: a code package that ships tool records
  // carries them as `tools` there. The door's stack marks itself as the
  // package's pass, so another package's record of the same name never makes
  // it read as the union pass, which leaves such a record unjudged.
  const BASE = 'com.acme.crm';
  const PAIR = 'com.acme.crm.custom';
  const escalation = { name: 'crm_case_escalation', label: 'Escalate', type: 'autolaunched' };
  const misspelt = tool({ type: 'flow', name: 'crm_case_escalate' }, { name: 'escalate_case' });
  const doorWith = (baseTools: AnyRec[]) => ({
    packageId: PAIR,
    packages: [
      { id: PAIR, manifest: { type: 'module', dependencies: { [BASE]: '^3' } }, actions: [], flows: [], objects: [] },
      { id: BASE, manifest: { type: 'app', dependencies: {}, tools: baseTools }, actions: [], flows: [escalation], objects: [] },
    ],
  });
  const verdict = (door: ReturnType<typeof doorWith>) =>
    validateAiToolRecords({ tools: [misspelt] }, door).map((f) => `${f.severity}:${f.rule}:${f.path}`);

  it('a pair record named like a record its base app ships is still judged', () => {
    const baseRecord = tool({ type: 'flow', name: 'crm_case_escalation' }, { name: 'escalate_case' });
    expect(verdict(doorWith([baseRecord]))).toEqual([`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`]);
    // CONTROL: the same verdict when the base app ships no record of that name.
    expect(verdict(doorWith([]))).toEqual([`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}:tools[0].binding.name`]);
  });
});

describe('ai-tool-binding-not-headless', () => {
  const withAction = (action: AnyRec) => stackWith([tool({ type: 'action', name: action.name as string })], { actions: [action] });

  it('passes each headless path the action door runs', () => {
    for (const action of [
      { name: 'a', type: 'script', target: 'h' },
      { name: 'a', type: 'script', body: { language: 'js', source: 'return 1;' } },
      { name: 'a', target: 'h' },
      { name: 'a', type: 'flow', target: 'triage_flow' },
      { name: 'a', type: 'api', target: '/api/v1/things' },
      { name: 'a', operation: 'update', patch: { status: 'closed' } },
    ]) {
      expect(hasHeadlessInvocationPath(action), JSON.stringify(action)).toBe(true);
      expect(rulesOf(withAction(action)), JSON.stringify(action)).toEqual([]);
    }
  });

  it('refuses a UI-only action, an off-origin api action and a script with nothing to run', () => {
    for (const action of [
      { name: 'a', type: 'modal', target: 'some_page' },
      { name: 'a', type: 'url', target: 'https://example.com' },
      { name: 'a', type: 'form', target: 'f' },
      { name: 'a', type: 'api', target: 'https://other.example.com/x' },
      { name: 'a', type: 'api', target: '//other.example.com/x' },
      { name: 'a', type: 'script' },
      { name: 'a', type: 'flow' },
    ]) {
      expect(hasHeadlessInvocationPath(action), JSON.stringify(action)).toBe(false);
      expect(rulesOf(withAction(action)), JSON.stringify(action)).toEqual([
        `error:${AI_TOOL_BINDING_NOT_HEADLESS}:tools[0].binding.name`,
      ]);
    }
  });
});

describe('ai-tool-binding-input-unsourced', () => {
  const bind = (input?: AnyRec, parameters?: AnyRec) =>
    tool(
      { type: 'action', objectName: 'support_case', name: 'open_case', ...(input ? { input } : {}) },
      parameters ? { parameters } : { parameters: { type: 'object', properties: {} } },
    );

  it('passes a required input mapped by a constant, a param, the current user, or a same-name parameter', () => {
    expect(rulesOf(stackWith([bind({ subject: 'From AI' })]))).toEqual([]);
    expect(rulesOf(stackWith([bind({ subject: { param: 'title' } }, { type: 'object', properties: { title: {} } })]))).toEqual([]);
    expect(rulesOf(stackWith([bind({ subject: { context: 'current_user' } })]))).toEqual([]);
    expect(rulesOf(stackWith([bind(undefined, { type: 'object', properties: { subject: {} } })]))).toEqual([]);
  });

  it('refuses a required input with no source, naming it', () => {
    const [finding] = validateAiToolRecords(stackWith([bind()]));
    expect(`${finding.severity}:${finding.rule}:${finding.path}`).toBe(
      `error:${AI_TOOL_BINDING_INPUT_UNSOURCED}:tools[0].binding.input`,
    );
    expect(finding.message).toContain('subject');
  });

  it('a field-backed param with `required` unset inherits its field\'s flag; an optional param needs no source', () => {
    const action = (params: AnyRec[]) => ({ ...openCase, params });
    const stack = (params: AnyRec[]) => stackWith([bind()], {
      objects: [{ name: 'support_case', fields: { subject: { type: 'text', required: true }, note: { type: 'text' } }, actions: [action(params)] }],
    });
    expect(rulesOf(stack([{ field: 'subject' }]))).toEqual([`error:${AI_TOOL_BINDING_INPUT_UNSOURCED}:tools[0].binding.input`]);
    expect(rulesOf(stack([{ field: 'subject', required: false }]))).toEqual([]);
    expect(rulesOf(stack([{ field: 'note' }]))).toEqual([]);
    expect(rulesOf(stack([{ name: 'subject', type: 'text', required: false }]))).toEqual([]);
  });

  it('a field-backed param with `objectOverride` inherits from the action\'s own object, as the run door reads it', () => {
    const withOverride = (ownRequired: boolean, overrideRequired: boolean) => stackWith([bind()], {
      objects: [
        { name: 'support_case', fields: ownRequired ? { role: { type: 'text', required: true } } : {}, actions: [{ ...openCase, params: [{ field: 'role', objectOverride: 'a_member' }] }] },
        { name: 'a_member', fields: { role: { type: 'text', required: overrideRequired } } },
      ],
    });
    // The override object's field is required, the own object has no `role`: the door admits every call.
    expect(rulesOf(withOverride(false, true))).toEqual([]);
    // The own object's field is required, the override's is optional: the door refuses every call.
    expect(rulesOf(withOverride(true, false))).toEqual([`error:${AI_TOOL_BINDING_INPUT_UNSOURCED}:tools[0].binding.input`]);
  });

  it('a parameter a `{ param }` entry consumes sources no input of its own name, as the door forwards it', () => {
    // The door (`mapToolRecordInput`) passes a mapped parameter only under the entry's key, never a
    // second time under its own name, so `subject` reaches the action as no value.
    const withNote = (input: AnyRec, properties: AnyRec) => stackWith([bind(input, { type: 'object', properties })], {
      objects: [{ name: 'support_case', fields: {}, actions: [{ ...openCase, params: [{ name: 'subject', type: 'text', required: true }, { name: 'note', type: 'text' }] }] }],
    });
    const [finding, ...rest] = validateAiToolRecords(withNote({ note: { param: 'subject' } }, { subject: {} }));
    expect(rest).toEqual([]);
    expect(`${finding.severity}:${finding.rule}:${finding.path}`).toBe(`error:${AI_TOOL_BINDING_INPUT_UNSOURCED}:tools[0].binding.input`);
    expect(finding.message).toContain('subject');
    // Controls: an explicit entry for the input, or a same-name parameter no entry consumes, is a source.
    expect(rulesOf(withNote({ note: { param: 'subject' }, subject: { param: 'subject' } }, { subject: {} }))).toEqual([]);
    expect(rulesOf(withNote({ note: { param: 'remark' } }, { subject: {}, remark: {} }))).toEqual([]);
  });

  it('a param\'s defaultValue is a dialog prefill, not a source', () => {
    const stack = stackWith([bind()], {
      objects: [{ name: 'support_case', fields: {}, actions: [{ ...openCase, params: [{ name: 'subject', type: 'text', required: true, defaultValue: 'x' }] }] }],
    });
    expect(rulesOf(stack)).toEqual([`error:${AI_TOOL_BINDING_INPUT_UNSOURCED}:tools[0].binding.input`]);
  });
});

describe('ai-tool-binding-input-unknown', () => {
  const bindAction = (input: AnyRec, name = 'open_case', objectName: string | null = 'support_case') =>
    tool({ type: 'action', ...(objectName ? { objectName } : {}), name, input }, { parameters: { type: 'object', properties: { title: {} } } });
  const bindFlow = (input: AnyRec) => tool({ type: 'flow', name: 'triage_flow', input }, { name: 'triage_tool' });
  const withActions = (actions: AnyRec[], tools: AnyRec[]) =>
    stackWith(tools, { objects: [{ name: 'support_case', fields: {}, actions: [openCase, ...actions] }] });
  const triage = (variables: AnyRec[] | undefined) =>
    ({ name: 'triage_flow', label: 'Triage', type: 'autolaunched', ...(variables ? { variables } : {}) });

  it('passes a key naming a declared param, a field-backed param, or a dispatcher built-in', () => {
    expect(rulesOf(stackWith([bindAction({ subject: 'From AI', recordId: { param: 'title' } })]))).toEqual([]);
    const fieldBacked = { ...openCase, name: 'assign_case', params: [{ field: 'owner' }] };
    expect(rulesOf(withActions([fieldBacked], [bindAction({ owner: { context: 'current_user' }, _selectedIds: { param: 'title' } }, 'assign_case')]))).toEqual([]);
  });

  it('refuses a key the action declares no param for, one finding per key, with the near name', () => {
    const findings = validateAiToolRecords(stackWith([bindAction({ subject: 'x', subjet: 'y', priority: 'high' })]));
    expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`)).toEqual([
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.subjet`,
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.priority`,
    ]);
    expect(findings[0].message).toContain('Did you mean "subject"?');
    expect(findings[1].message).toContain('it declares subject');
  });

  it('a { param } key is judged too: the door refuses it whenever the model supplies the value', () => {
    expect(rulesOf(stackWith([bindAction({ subject: 'x', note: { param: 'title' } })])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.note`]);
  });

  it('a param-less handler action keeps the pass-through; only a built-in near-miss is refused, as the door refuses it', () => {
    expect(rulesOf(stackWith([bindAction({ anything: 'x' }, 'sync_all', null)]))).toEqual([]);
    const [finding] = validateAiToolRecords(stackWith([bindAction({ selectedIds: { param: 'title' } }, 'sync_all', null)]));
    expect(`${finding.severity}:${finding.rule}:${finding.path}`).toBe(`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.selectedIds`);
    expect(finding.hint).toContain('_selectedIds');
  });

  it('a declarative update takes exactly its declared params, none when it declares none', () => {
    const close = { name: 'close_case', label: 'Close', operation: 'update', patch: { status: 'closed' } };
    expect(rulesOf(withActions([close], [bindAction({ status: 'open' }, 'close_case')])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.status`]);
    expect(rulesOf(withActions([close], [bindAction({ recordId: { param: 'title' } }, 'close_case')]))).toEqual([]);
  });

  it('an api action that folds decision outputs admits the outputs.KEY family, a wrapped one does not', () => {
    const decide = { name: 'decide', label: 'Decide', type: 'api', target: '/api/v1/approvals/decide', params: [{ name: 'comment', type: 'text' }] };
    expect(rulesOf(withActions([decide], [bindAction({ 'outputs.score': 3 }, 'decide')]))).toEqual([]);
    const wrapped = { ...decide, bodyShape: { wrap: 'data' } };
    expect(rulesOf(withActions([wrapped], [bindAction({ 'outputs.score': 3 }, 'decide')])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.outputs.score`]);
  });

  it('a flow takes only the variables it declares isInput, and a flow declaring none takes no key', () => {
    const inputs = [{ name: 'case_id', type: 'text', isInput: true }, { name: 'tally', type: 'number' }];
    expect(rulesOf(stackWith([bindFlow({ case_id: { param: 'subject' } })], { flows: [triage(inputs)] }))).toEqual([]);
    const findings = validateAiToolRecords(stackWith([bindFlow({ case_ids: 'x', tally: 1 })], { flows: [triage(inputs)] }));
    expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`)).toEqual([
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.case_ids`,
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.tally`,
    ]);
    expect(findings[0].message).toContain('Did you mean "case_id"?');
    expect(rulesOf(stackWith([bindFlow({ case_id: 'x' })], { flows: [triage(undefined)] })))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.case_id`]);
    expect(rulesOf(stackWith([bindFlow({})], { flows: [triage(undefined)] }))).toEqual([]);
  });

  it('a pair record is refused only when its own package and the base app both refuse the key', () => {
    const base = { manifest: { id: 'com.acme.crm', type: 'app', flows: [triage([{ name: 'lead', isInput: true }])] } };
    const pair = (input: AnyRec, own: AnyRec[]) => ({
      manifest: { id: 'com.acme.crm.custom', type: 'app' },
      flows: own,
      packages: [base],
      tools: [bindFlow(input)],
    });
    expect(rulesOf(pair({ lead: 'x' }, [triage([{ name: 'deal', isInput: true }])]))).toEqual([]);
    expect(rulesOf(pair({ deal: 'x' }, []))).toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.deal`]);
  });

  // The runtime's `objectLessActionRecordKeyFailure` refuses `recordId` and
  // `_selectedIds` on an action bound to no object, before the param contract.
  const notify = { name: 'notify_team', label: 'Notify', type: 'script', target: 'notify_handler', params: [{ name: 'note', type: 'text' }] };
  const topLevel = (actions: AnyRec[], tools: AnyRec[]) => stackWith(tools, { actions });

  it('an object-less action takes no record key: recordId and _selectedIds are refused, declared params or pass-through', () => {
    const findings = validateAiToolRecords(topLevel([notify], [bindAction({ note: 'x', recordId: { param: 'title' }, _selectedIds: 'r1' }, 'notify_team', null)]));
    expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`)).toEqual([
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.recordId`,
      `error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input._selectedIds`,
    ]);
    expect(findings[0].message).toContain('bound to no object');
    expect(rulesOf(stackWith([bindAction({ recordId: { context: 'current_user' } }, 'sync_all', null)])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.recordId`]);
    expect(rulesOf(stackWith([bindAction({ _selectedIds: { param: 'title' } }, 'sync_all', null)])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input._selectedIds`]);
    // `'global'` is an object-less owner key too, as the door reads it.
    const global = { ...notify, objectName: 'global' };
    expect(rulesOf(topLevel([global], [bindAction({ recordId: 'r1' }, 'notify_team', 'global')])))
      .toEqual([`error:${AI_TOOL_BINDING_INPUT_UNKNOWN}:tools[0].binding.input.recordId`]);
  });

  it('an object-less action keeps what the door keeps: objectName, and a record key fixed to null or an empty string', () => {
    expect(rulesOf(topLevel([notify], [bindAction({ objectName: 'support_case', recordId: null, _selectedIds: '' }, 'notify_team', null)])))
      .toEqual([]);
  });

  it('control: an object-bound action takes both record keys', () => {
    expect(rulesOf(stackWith([bindAction({ subject: 'x', recordId: { param: 'title' }, _selectedIds: 'r1' })]))).toEqual([]);
    const bound = { ...notify, objectName: 'support_case' };
    expect(rulesOf(topLevel([bound], [bindAction({ recordId: 'r1', _selectedIds: { param: 'title' } }, 'notify_team', 'support_case')])))
      .toEqual([]);
  });
});

describe('ai-tool-binding-mcp-unnarrowed (advisory, A12)', () => {
  const exposed: AnyRec = { ...openCase, ai: { exposed: true, description: 'Opens a support case for the caller' } };
  const stack = (action: AnyRec, input: AnyRec) => stackWith(
    [tool({ type: 'action', objectName: 'support_case', name: 'open_case', input })],
    { objects: [{ name: 'support_case', fields: {}, actions: [action] }] },
  );

  it('warns when a record fixes an input of an action that is also AI-exposed', () => {
    for (const fixed of ['From AI', { context: 'current_user' }]) {
      const findings = validateAiToolRecords(stack(exposed, { subject: fixed }));
      expect(findings.map((f) => `${f.severity}:${f.rule}`)).toEqual([`warning:${AI_TOOL_BINDING_MCP_UNNARROWED}`]);
      expect(findings[0].hint).toContain('Remove `ai.exposed`');
    }
  });

  it('is silent when the action is not exposed, or the record only maps parameters', () => {
    expect(rulesOf(stack(openCase, { subject: 'From AI' }))).toEqual([]);
    expect(rulesOf(stack(exposed, { subject: { param: 'subject' } }))).toEqual([]);
  });

  describe('a policy key declared on an exposed action is not applied over MCP either', () => {
    const confirmed = (action: AnyRec, input: AnyRec = { subject: { param: 'subject' } }) => stackWith(
      [tool({ type: 'action', objectName: 'support_case', name: 'open_case', input }, { requiresConfirmation: true })],
      { objects: [{ name: 'support_case', fields: {}, actions: [action] }] },
    );

    it('warns at the record\'s own key when it asks for a confirmation the MCP action tools never ask', () => {
      const findings = validateAiToolRecords(confirmed(exposed));
      expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`))
        .toEqual([`warning:${AI_TOOL_BINDING_MCP_UNNARROWED}:tools[0].requiresConfirmation`]);
      expect(findings[0].message).toContain('runs unconfirmed');
      expect(findings[0].hint).toContain('ai.requiresConfirmation: true');
    });

    it('a record that fixes an input and asks for a confirmation gets one warning for each', () => {
      expect(rulesOf(confirmed(exposed, { subject: 'From AI' }))).toEqual([
        `warning:${AI_TOOL_BINDING_MCP_UNNARROWED}:tools[0].binding.input`,
        `warning:${AI_TOOL_BINDING_MCP_UNNARROWED}:tools[0].requiresConfirmation`,
      ]);
    });

    it('is silent when the action is not exposed, or confirms by itself (MCP asks its own flag too)', () => {
      expect(rulesOf(confirmed(openCase))).toEqual([]);
      const selfConfirmed = { ...openCase, ai: { exposed: true, requiresConfirmation: true, description: 'Opens a case' } };
      expect(rulesOf(confirmed(selfConfirmed))).toEqual([]);
    });

    it('a pair record on an exposed base action is told the action is the base app owner\'s to change', () => {
      const BASE = 'com.acme.support';
      const PAIR = 'com.acme.support.custom';
      const [finding] = validateAiToolRecords({ tools: [tool(
        { type: 'action', objectName: 'support_case', name: 'open_case', input: { subject: { param: 'subject' } } },
        { requiresConfirmation: true },
      )] }, {
        packageId: PAIR,
        packages: [
          { id: PAIR, manifest: { type: 'module', dependencies: { [BASE]: '^1' } }, actions: [], flows: [], objects: [] },
          { id: BASE, manifest: { type: 'app', dependencies: {} }, actions: [{ ...exposed, objectName: 'support_case' }], flows: [], objects: [] },
        ],
      });
      expect(`${finding.severity}:${finding.rule}`).toBe(`warning:${AI_TOOL_BINDING_MCP_UNNARROWED}`);
      expect(finding.hint).toContain('only its owner can remove');
    });
  });
});

describe('ai-tool-effect-read-flow-writes (advisory)', () => {
  const start = { id: 'start', type: 'start', label: 'Start' };
  const update = { id: 'close', type: 'update_record', label: 'Close the case', config: { objectName: 'support_case', fields: { status: 'closed' } } };
  const create = { id: 'log', type: 'create_record', label: 'Log it', config: { objectName: 'support_case', fields: { subject: 'x' } } };
  const read = { id: 'look', type: 'get_record', label: 'Look up', config: { objectName: 'support_case' } };
  const guarded = { id: 'guard', type: 'try_catch', label: 'Guard', config: { try: { nodes: [create] }, catch: { nodes: [] } } };
  const flowWith = (nodes: AnyRec[]) => ({ name: 'triage_flow', label: 'Triage', type: 'autolaunched', nodes });
  const stack = (nodes: AnyRec[], extra: AnyRec = { effect: 'read' }) =>
    stackWith([tool({ type: 'flow', name: 'triage_flow' }, { name: 'triage_tool', ...extra })], { flows: [flowWith(nodes)] });

  it('warns at the record\'s `effect` when the flow holds a record-write node, inside a region too', () => {
    for (const [nodes, type] of [[[start, update], 'update_record'], [[start, guarded], 'create_record']] as const) {
      const findings = validateAiToolRecords(stack([...nodes]));
      expect(findings.map((f) => `${f.severity}:${f.rule}:${f.path}`))
        .toEqual([`warning:${AI_TOOL_EFFECT_READ_FLOW_WRITES}:tools[0].effect`]);
      expect(findings[0].message).toContain(`\`${type}\``);
      expect(findings[0].message).toContain('runs without asking the person to confirm');
      expect(findings[0].hint).toContain("effect: 'write'");
    }
  });

  it('is silent on `effect: \'write\'`, and on a `read` flow whose nodes only read', () => {
    expect(rulesOf(stack([start, update], { effect: 'write' }))).toEqual([]);
    expect(rulesOf(stack([start, read]))).toEqual([]);
  });

  it('a record that also asks for a confirmation is told the call is confirmed, and still warned', () => {
    const [finding] = validateAiToolRecords(stack([start, update], { effect: 'read', requiresConfirmation: true }));
    expect(`${finding.severity}:${finding.rule}`).toBe(`warning:${AI_TOOL_EFFECT_READ_FLOW_WRITES}`);
    expect(finding.message).toContain('still confirmed');
  });

  it('a pair record on a writing base app flow is told the call is confirmed (G-b), and still warned', () => {
    const BASE = 'com.acme.support';
    const PAIR = 'com.acme.support.custom';
    const [finding] = validateAiToolRecords({ tools: [tool({ type: 'flow', name: 'triage_flow' }, { name: 'triage_tool', effect: 'read' })] }, {
      packageId: PAIR,
      packages: [
        { id: PAIR, manifest: { type: 'module', dependencies: { [BASE]: '^1' } }, actions: [], flows: [], objects: [] },
        { id: BASE, manifest: { type: 'app', dependencies: {} }, actions: [], flows: [flowWith([start, update])], objects: [] },
      ],
    });
    expect(`${finding.severity}:${finding.rule}`).toBe(`warning:${AI_TOOL_EFFECT_READ_FLOW_WRITES}`);
    expect(finding.message).toContain('still confirmed');
  });

  it('the publish door gives the same verdict on the host\'s read of the package', () => {
    const record = tool({ type: 'flow', name: 'triage_flow' }, { name: 'triage_tool', effect: 'read' });
    const door = (nodes: AnyRec[]) => ({
      packageId: 'com.acme.support',
      packages: [{ id: 'com.acme.support', manifest: { type: 'app' }, actions: [], flows: [flowWith(nodes)], objects: [] }],
    });
    const verdict = (nodes: AnyRec[]) => validateAiToolRecords({ tools: [record] }, door(nodes)).map((f) => `${f.severity}:${f.rule}:${f.path}`);
    expect(verdict([start, update])).toEqual(rulesOf(stack([start, update])));
    expect(verdict([start, update])).toEqual([`warning:${AI_TOOL_EFFECT_READ_FLOW_WRITES}:tools[0].effect`]);
    expect(verdict([start, read])).toEqual([]);
  });

  it('the `os explain` entry names exactly the node types the check reads', () => {
    const text = AI_TOOL_EFFECT_READ_FLOW_WRITES_EXPLANATION.paragraphs.join(' ');
    const named = [...text.matchAll(/`([a-z]+_record)`/g)].map((m) => m[1]);
    // The entry names the write nodes the check reads, then `delete_record` as one it does not.
    expect(named.filter((t) => t !== 'delete_record').sort()).toEqual([...FLOW_WRITE_NODE_TYPES].sort());
    expect(FLOW_WRITE_NODE_TYPES).not.toContain('delete_record');
  });
});

describe('what the parse already refuses is not repeated here', () => {
  it('a reserved name and a { param } naming no parameter are refused by ToolSchema itself', () => {
    const reserved = ToolSchema.safeParse(tool({ type: 'action', name: 'sync_all' }, { name: 'action_sync_all' }));
    expect(reserved.success).toBe(false);
    expect(reserved.error?.issues.map((i) => i.path.join('.'))).toContain('name');
    const strayParam = ToolSchema.safeParse(tool({ type: 'action', name: 'sync_all', input: { x: { param: 'nope' } } }));
    expect(strayParam.success).toBe(false);
    expect(strayParam.error?.issues.map((i) => i.path.join('.'))).toContain('binding.input.x.param');
  });
});

describe('wiring', () => {
  it('runs on all three commands as a gating rule, and every rule id it emits has an `os explain` entry', () => {
    const row = AUTHORING_RULES.find((r) => r.name === 'validateAiToolRecords');
    expect(row?.tier).toBe('gating');
    expect(row?.commands).toEqual(['validate', 'build', 'lint']);
    for (const id of [
      AI_TOOL_BINDING_TARGET_UNKNOWN,
      AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
      AI_TOOL_BINDING_NOT_HEADLESS,
      AI_TOOL_BINDING_INPUT_UNSOURCED,
      AI_TOOL_BINDING_INPUT_UNKNOWN,
      AI_TOOL_BINDING_MCP_UNNARROWED,
      AI_TOOL_EFFECT_READ_FLOW_WRITES,
    ]) {
      expect(explainRule(id)?.rule, id).toBe(id);
    }
  });

  it('is on the runtime publish gate for `tool` writes only (ruled A′ on objectstack#40552)', () => {
    const row = AUTHORING_RULES.find((r) => r.name === 'validateAiToolRecords');
    expect(row?.surfaces).toEqual(['cli', 'runtime-publish']);
    expect(row?.runtimeTypes).toEqual(['tool']);
    expect(row?.surfaceReason).toBeUndefined();
  });
});
