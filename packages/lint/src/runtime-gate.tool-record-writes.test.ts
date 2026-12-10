// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] A `tool` write is
 * judged at the publish door by the rule `os validate` runs.
 *
 * The host hands the gate the packages' targets it read (`toolRecordReach`),
 * the gate hands them to `validateAiToolRecords`, and the rule composes the
 * stack the CLI's per-package pass judges. These pins go through the gate's
 * own entry (`runRuntimeAuthoringRules`), the function the metadata door
 * calls, and hold the door's verdict equal to the CLI's on the same packages.
 * The host's read itself (registry and stored rows bucketed by package, the
 * batch's drafts on top) is pinned in `@objectstack/metadata-protocol`.
 */
import { describe, expect, it } from 'vitest';

import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  AI_TOOL_BINDING_INPUT_UNSOURCED,
  AI_TOOL_BINDING_MCP_UNNARROWED,
  AI_TOOL_BINDING_NOT_HEADLESS,
  AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
  AI_TOOL_BINDING_TARGET_UNKNOWN,
  validateAiToolRecords,
  type AiToolRecordDoorReach,
} from './validate-ai-tool-records.js';

type AnyRec = Record<string, any>;

const CONTEXT = { objects: [], permissions: [], books: [], datasets: [] };

const BASE: AnyRec = {
  id: 'com.acme.crm',
  type: 'app',
  objects: [{
    name: 'crm_case',
    fields: { subject: { type: 'text', required: true } },
    actions: [
      { name: 'close_case', label: 'Close', type: 'script', target: 'close_handler', params: [{ field: 'subject' }] },
      { name: 'open_form', label: 'Open', type: 'modal', target: 'case_form' },
      { name: 'reassign', label: 'Reassign', type: 'script', target: 'h', ai: { exposed: true, description: 'Reassigns.' } },
    ],
  }],
  actions: [{ name: 'sync_all', label: 'Sync', type: 'script', body: { language: 'js', source: 'return 1;' } }],
  flows: [{ name: 'crm_case_escalation', label: 'Escalate', type: 'autolaunched' }],
};
const PAIR: AnyRec = { id: 'com.acme.crm.custom', type: 'module', flows: [{ name: 'pair_flow', label: 'P', type: 'autolaunched' }] };
const SIBLING: AnyRec = { id: 'com.acme.billing', type: 'app', actions: [{ name: 'invoice', label: 'I', type: 'script', target: 'h' }] };
const PLATFORM: AnyRec = { id: 'sys.core', type: 'plugin', scope: 'system', actions: [{ name: 'reset', label: 'R', type: 'script', target: 'h' }] };

const record = (name: string, binding: AnyRec, extra: AnyRec = {}): AnyRec => ({
  name,
  label: name,
  description: `Runs ${String(binding.name)}.`,
  parameters: { type: 'object', properties: {} },
  binding,
  ...extra,
});

/** The CLI's per-package pass: the body as the stack, its own manifest, the artifact's packages. */
const cliStack = (body: AnyRec, all: AnyRec[], tools: AnyRec[]): AnyRec => ({
  ...body,
  manifest: body,
  packages: all.map((manifest) => ({ manifest })),
  tools,
});

/**
 * What a host's read of the same packages hands the door: each package's
 * actions with an object's own actions flattened beside them under their
 * `objectName`, and its objects with their fields.
 */
const doorReach = (ownId: string, all: AnyRec[]): AiToolRecordDoorReach => ({
  packageId: ownId,
  packages: all.map((body) => {
    const { id, objects = [], actions = [], flows = [], ...manifest } = body;
    return {
      id,
      manifest,
      actions: [
        ...actions,
        ...objects.flatMap((o: AnyRec) => (o.actions ?? []).map((a: AnyRec) => ({ ...a, objectName: o.name }))),
      ],
      flows,
      objects: objects.map((o: AnyRec) => ({ name: o.name, fields: o.fields })),
    };
  }),
});

const atDoor = (item: AnyRec, toolRecordReach?: AiToolRecordDoorReach) =>
  runRuntimeAuthoringRules({
    type: 'tool',
    item,
    context: CONTEXT,
    ...(toolRecordReach !== undefined ? { toolRecordReach } : {}),
  });

const verdictOf = (findings: ReadonlyArray<AnyRec>) =>
  findings.map((f) => ({ severity: f.severity, rule: f.rule, message: f.message, hint: f.hint }));

const doorVerdict = (item: AnyRec, reach: AiToolRecordDoorReach) => {
  const result = atDoor(item, reach);
  return verdictOf([...result.errors, ...result.advisories]);
};

describe('a tool write at the publish door (ADR-0109 M2 publish half)', () => {
  it('the #40552 scenario: a pair record misspelling a base flow is refused with the name to write; the corrected record is clean', () => {
    const misspelt = record('escalate_case', { type: 'flow', name: 'crm_case_escalate' }, { effect: 'write' });
    const result = atDoor(misspelt, doorReach(PAIR.id, [BASE, PAIR]));
    expect(result.rulesRun).toEqual(['validateAiToolRecords']);
    expect(result.errors.map((f) => f.rule)).toEqual([AI_TOOL_BINDING_TARGET_UNKNOWN]);
    expect(result.errors[0].message).toContain('Did you mean "crm_case_escalation"?');

    const corrected = record('escalate_case', { type: 'flow', name: 'crm_case_escalation' }, { effect: 'write' });
    const clean = atDoor(corrected, doorReach(PAIR.id, [BASE, PAIR]));
    expect([...clean.errors, ...clean.advisories]).toEqual([]);
  });

  // One rule, two doors: every check gives the door the verdict `os validate`
  // gives the same record in its package's pass.
  const CASES: Array<[string, AnyRec, AnyRec, AnyRec[], string[]]> = [
    ['an own top-level action, clean', record('sync', { type: 'action', name: 'sync_all' }), BASE, [BASE], []],
    ['an unknown action', record('nope', { type: 'action', name: 'sync_al' }), BASE, [BASE], [`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}`]],
    ['A8: no objectName names a top-level action only',
      record('close', { type: 'action', name: 'close_case' }), BASE, [BASE], [`error:${AI_TOOL_BINDING_TARGET_UNKNOWN}`]],
    ['another package\'s target is out of reach',
      record('bill', { type: 'action', name: 'invoice' }), BASE, [BASE, SIBLING], [`error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}`]],
    ['a platform package\'s target is out of reach (G-g)',
      record('reset', { type: 'action', name: 'reset' }), BASE, [BASE, PLATFORM], [`error:${AI_TOOL_BINDING_TARGET_OUT_OF_REACH}`]],
    ['a modal action has no headless path',
      record('form', { type: 'action', objectName: 'crm_case', name: 'open_form' }), BASE, [BASE], [`error:${AI_TOOL_BINDING_NOT_HEADLESS}`]],
    ['a field-backed param inherits required and has no source',
      record('close', { type: 'action', objectName: 'crm_case', name: 'close_case' }), BASE, [BASE], [`error:${AI_TOOL_BINDING_INPUT_UNSOURCED}`]],
    ['the same input given a source is clean',
      record('close', { type: 'action', objectName: 'crm_case', name: 'close_case', input: { subject: 'Closed by the assistant' } }), BASE, [BASE], []],
    ['a fixed input on an AI-exposed action is warned (A12)',
      record('reassign', { type: 'action', objectName: 'crm_case', name: 'reassign', input: { owner: { context: 'current_user' } } }),
      BASE, [BASE], [`warning:${AI_TOOL_BINDING_MCP_UNNARROWED}`]],
    ['a pair record binds its base app\'s action (A9)',
      record('sync', { type: 'action', name: 'sync_all' }), PAIR, [BASE, PAIR], []],
    ['a pair whose base is not read is warned, not refused',
      record('sync', { type: 'action', name: 'sync_all' }), PAIR, [PAIR], [`warning:${AI_TOOL_BINDING_TARGET_UNKNOWN}`]],
  ];
  for (const [what, item, own, all, expected] of CASES) {
    it(`${what}: the door gives the CLI's verdict`, () => {
      const door = doorVerdict(item, doorReach(own.id, all));
      expect(door.map((f) => `${f.severity}:${f.rule}`)).toEqual(expected);
      expect(door).toEqual(verdictOf(validateAiToolRecords(cliStack(own, all, [item]))));
    });
  }

  it('an error refuses the publish, a warning does not', () => {
    const refused = atDoor(record('nope', { type: 'action', name: 'sync_al' }), doorReach(BASE.id, [BASE]));
    expect(refused.errors).toHaveLength(1);
    const warned = atDoor(record('sync', { type: 'action', name: 'sync_all' }), doorReach(PAIR.id, [PAIR]));
    expect(warned.errors).toEqual([]);
    expect(warned.advisories).toHaveLength(1);
  });

  it('without the host\'s read nothing is judged: the rule runs and finds nothing', () => {
    const result = atDoor(record('nope', { type: 'action', name: 'sync_al' }));
    expect(result.rulesRun).toEqual(['validateAiToolRecords']);
    expect([...result.errors, ...result.advisories]).toEqual([]);
  });

  it('the read rides the tool write only: another type ignores it', () => {
    const result = runRuntimeAuthoringRules({
      type: 'skill',
      item: { name: 's', label: 'S', tools: [] },
      context: CONTEXT,
      toolRecordReach: doorReach(BASE.id, [BASE]),
    });
    expect(result.rulesRun).not.toContain('validateAiToolRecords');
  });
});
