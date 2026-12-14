import { describe, it, expect } from 'vitest';
import {
  ToolSchema,
  defineTool,
  type Tool,
} from './tool.zod';
import { composeStacks, defineStack, ObjectStackDefinitionSchema } from '../stack.zod';

describe('ToolSchema', () => {
  it('should accept minimal tool', () => {
    const tool: Tool = {
      name: 'list_records',
      label: 'List Records',
      description: 'List records from a data object',
      parameters: {
        type: 'object',
        properties: {
          objectName: { type: 'string' },
        },
        required: ['objectName'],
      },
      binding: { type: 'flow', name: 'list_records_flow' },
      effect: 'read',
    };

    const result = ToolSchema.parse(tool);
    expect(result.name).toBe('list_records');
  });

  it('should accept full tool', () => {
    const tool = {
      name: 'create_case',
      label: 'Create Support Case',
      description: 'Creates a new support case record',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Case subject' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        required: ['subject'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          caseNumber: { type: 'string' },
        },
      },
      objectName: 'support_case',
      binding: {
        type: 'action',
        objectName: 'support_case',
        name: 'open_case',
        input: { subject: { param: 'subject' }, origin: 'ai' },
      },
    };

    const result = ToolSchema.parse(tool);
    expect(result.name).toBe('create_case');
    expect(result.objectName).toBe('support_case');
  });

  it('should enforce snake_case for tool name', () => {
    const validNames = ['list_records', 'create_case', 'query_orders'];
    validNames.forEach(name => {
      expect(() => ToolSchema.parse({
        name,
        label: 'Test',
        description: 'Test',
        parameters: {},
        binding: { type: 'flow', name: 'some_flow' },
        effect: 'write',
      })).not.toThrow();
    });

    // `_internal_tool`: a leading `_` is router-reserved (ADR-0150 D5).
    const invalidNames = ['listRecords', 'Create-Case', '123tool', '_internal_tool'];
    invalidNames.forEach(name => {
      expect(() => ToolSchema.parse({
        name,
        label: 'Test',
        description: 'Test',
        parameters: {},
      })).toThrow();
    });
  });

  it('should enforce snake_case for objectName', () => {
    expect(() => ToolSchema.parse({
      name: 'test_tool',
      label: 'Test',
      description: 'Test',
      parameters: {},
      objectName: 'supportCase',
    })).toThrow();

    expect(() => ToolSchema.parse({
      name: 'test_tool',
      label: 'Test',
      description: 'Test',
      parameters: {},
      objectName: 'support_case',
      binding: { type: 'action', objectName: 'support_case', name: 'open_case' },
    })).not.toThrow();
  });
});

describe('defineTool', () => {
  it('should return a parsed tool', () => {
    // Not `query_records`: that name is the platform's own tool, reserved.
    const tool = defineTool({
      name: 'search_orders',
      label: 'Search Orders',
      description: 'Search and filter orders',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string' },
        },
      },
      binding: { type: 'flow', name: 'search_orders', input: { status: { param: 'status' } } },
      effect: 'read',
    });

    expect(tool.name).toBe('search_orders');
  });

  it('should throw on invalid tool name', () => {
    expect(() => defineTool({
      name: 'InvalidName',
      label: 'Test',
      description: 'Test',
      parameters: {},
    })).toThrow();
  });

  // ── #3715 / ADR-0033 §2, then ADR-0109 "Policy fields" — `requiresConfirmation` ──
  // The tool-level flag was retired because nothing read it (a safety flag
  // that is merely accepted is false compliance). It returned to the tool
  // record with its reader, the tool-record door, which refuses an unconfirmed
  // call. What must never come back is the silent strip: on a record the door
  // never runs (no binding) the key is refused at its own path, not dropped.

  it('a record with no binding that carries `requiresConfirmation` is refused at that key, never silently stripped', () => {
    const authored = {
      name: 'delete_everything',
      label: 'Delete Everything',
      description: 'Destructive',
      parameters: {},
      requiresConfirmation: true,
    };
    const result = ToolSchema.safeParse(authored);
    expect(result.success).toBe(false);
    expect(result.success ? [] : result.error.issues.map((i) => i.path.join('.'))).toEqual(['binding', 'requiresConfirmation']);
    expect(() => defineTool(authored as never)).toThrow(/requiresConfirmation/);
  });

  it('rejects an unrelated unknown key too (strictness is not special-cased)', () => {
    expect(() => ToolSchema.parse({
      name: 't', label: 'T', description: 'd', parameters: {}, notAToolField: 1,
    })).toThrow(/notAToolField/);
  });

  // ── #3896 audit close-out — the four inert authoring keys are retired ──
  // `permissions` promised an invocation gate nothing enforced; `active: false`
  // read as "withdrawn" while the tool kept reaching the LLM set; `category` /
  // `builtIn` were display-only. Each rejection must carry its own
  // prescription, and the two dangerous ones must name the REAL mechanism.

  it.each([
    ['permissions', ['case.create']],
    ['active', false],
    ['category', 'action'],
    ['builtIn', true],
  ])('REJECTS the retired `%s` with its prescription', (key, value) => {
    let message = '';
    try {
      ToolSchema.parse({
        name: 't', label: 'T', description: 'd', parameters: {}, [key]: value,
      });
    } catch (e) {
      message = String((e as Error).message);
    }
    expect(message).toContain(key);
    expect(message).toMatch(/audit close-out/);
  });

  it('the `permissions` rejection points at the gate the middleware actually runs', () => {
    let message = '';
    try {
      ToolSchema.parse({
        name: 't', label: 'T', description: 'd', parameters: {}, permissions: ['x'],
      });
    } catch (e) {
      message = String((e as Error).message);
    }
    expect(message).toMatch(/requiredPermissions/);
    expect(message).toMatch(/ADR-0066/);
  });

  it('the `active` rejection says how to actually withdraw a tool', () => {
    let message = '';
    try {
      ToolSchema.parse({
        name: 't', label: 'T', description: 'd', parameters: {}, active: false,
      });
    } catch (e) {
      message = String((e as Error).message);
    }
    expect(message).toMatch(/skills?\/agents|skill\/agent/i);
  });

  // ── #6805 — the map folded into the shared `strictObject` template ────────
  // `strictToolError` was a hand-written `$ZodErrorMap`, so no registry saw
  // `TOOL_RETIRED_KEY_GUIDANCE` and nothing judged it (#6416's blind spot,
  // which #6619's inventory recorded as closed while this one survived). The
  // acceptance surface did not move — every case above is unchanged and still
  // passes — so what these pin is the assembly: the two channels the template
  // brings that the hand-rolled map did not have.

  const rejectionMessage = (extra: Record<string, unknown>): string => {
    const result = ToolSchema.safeParse({
      name: 't', label: 'T', description: 'd', parameters: {}, ...extra,
    });
    expect(result.success).toBe(false);
    return result.success ? '' : result.error.issues.map((i) => i.message).join('\n');
  };

  it.each([
    ['labl', 'label'],
    ['paramaters', 'parameters'],
    ['objectname', 'objectName'],
    ['outputSchem', 'outputSchema'],
  ])('a near-miss `%s` now gets the rename channel, not just "not a ToolSchema field"', (written, canonical) => {
    // The hand-written map's fallback line named the problem and never the
    // fix: every unprescribed key got "`x` is not a ToolSchema field." and
    // stopped there. The template's edit-distance channel answers instead.
    // This is the one reader-visible gain of the fold, so it is pinned rather
    // than left as a claim in the PR body.
    const message = rejectionMessage({ [written]: 'x' });
    expect(message).toContain(`\`${written}\` → \`${canonical}\``);
    expect(message).not.toContain('is not a ToolSchema field');
  });

  it('a key beyond edit distance is still named, with no misleading suggestion', () => {
    // The other half of the same contract: the rename channel must stay quiet
    // when it has nothing true to say. Suggesting SOMETHING for `notAToolField`
    // would be ledger finding 7 — steering an author at a key they did not
    // want — which is worse than the removed fallback line, not better.
    const message = rejectionMessage({ notAToolField: 1 });
    expect(message).toContain('`notAToolField`');
    expect(message).not.toContain('Did you mean');
  });

  it('emission order: which key is wrong → the fix → the history, last', () => {
    // The template's ordering contract, asserted on this surface because the
    // fold is what brings this surface under it. `history` sat in the middle
    // until #5955 and pushed the fix past ~character 220 on the single-line
    // renderers several consumers use.
    const message = rejectionMessage({ permissions: ['x'], labl: 'x' });
    const preamble = 'Unrecognized key(s) on the tool definition:';
    const fix = 'action.requiredPermissions';
    const history = 'the silent-strip class';

    expect(message.startsWith(preamble)).toBe(true);
    expect(message.indexOf(fix)).toBeGreaterThan(message.indexOf(preamble));
    expect(message.indexOf(history)).toBeGreaterThan(message.indexOf(fix));
    expect(message.trimEnd().endsWith(`${history}).`)).toBe(true);
    // One history sentence per message, however many keys were written.
    expect(message.split(history)).toHaveLength(2);
  });

  it('the prescriptions survive the fold byte-for-byte — the fold moved assembly, not text', () => {
    // The whole value of `TOOL_RETIRED_KEY_GUIDANCE` is the text. A fold that
    // quietly reworded a retirement prescription would be the defect this
    // table exists to prevent, wearing the fold as cover.
    expect(rejectionMessage({ permissions: ['x'] })).toContain(
      '`tool.permissions` was removed in @objectstack/spec 17.0.0 (audit close-out) — it '
      + 'promised a capability gate on tool invocation that nothing ever enforced',
    );
    expect(rejectionMessage({ builtIn: true })).toContain(
      '`tool.builtIn` was removed in @objectstack/spec 17.0.0 (audit close-out) — no '
      + 'runtime branches on it; it never affected registration, selection or execution. Delete '
      + 'the key.',
    );
  });
});

// ── ADR-0109 amendment (M2, first): `binding`, and the bindingless refusal ──
// A tool record names the action or flow it runs (A4, A8, "The `binding`
// shape"); a record without one is refused at parse with the ruled
// prescription, "delete it or add `binding`". The platform's own boot-mirror
// records stand outside the rule by provenance.

describe('ToolSchema binding (ADR-0109 amendment)', () => {
  const base = {
    name: 'qualify_lead',
    label: 'Qualify Lead',
    description: 'Qualifies a lead',
    parameters: { type: 'object', properties: { reason: { type: 'string' } } },
  };

  const issuesOf = (value: unknown) => {
    const result = ToolSchema.safeParse(value);
    expect(result.success).toBe(false);
    return result.success ? [] : result.error.issues;
  };

  it('parses an action binding, object-bound or top-level', () => {
    expect(ToolSchema.safeParse({ ...base, binding: { type: 'action', objectName: 'lead', name: 'qualify' } }).success).toBe(true);
    expect(ToolSchema.safeParse({ ...base, binding: { type: 'action', name: 'qualify' } }).success).toBe(true);
  });

  it('parses a flow binding', () => {
    expect(ToolSchema.safeParse({ ...base, binding: { type: 'flow', name: 'lead_qualification' }, effect: 'write' }).success).toBe(true);
  });

  it('refuses a bindingless record at `binding`, naming both forms and the delete route', () => {
    const issues = issuesOf(base);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toEqual(['binding']);
    expect(issues[0]!.message).toContain("type: 'action'");
    expect(issues[0]!.message).toContain("type: 'flow'");
    expect(issues[0]!.message).toMatch(/delete the record/);
  });

  it('a platform record (the boot mirror, `_provenance: platform`) stands outside the binding and reserved-name rules', () => {
    expect(ToolSchema.safeParse({ ...base, name: 'query_records', _provenance: 'platform' }).success).toBe(true);
    // Any other provenance is an authored record and is judged.
    expect(issuesOf({ ...base, _provenance: 'org' }).map((i) => i.path.join('.'))).toEqual(['binding']);
  });

  it('refuses a binding type other than action or flow (no connector form in this release)', () => {
    const issues = issuesOf({ ...base, binding: { type: 'connector', connector: 'erp', action: 'lookup' } });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['binding.type']);
    expect(issues[0]!.message).toContain("'action' or 'flow'");
  });

  it('refuses an unknown key on a binding', () => {
    expect(issuesOf({ ...base, binding: { type: 'flow', name: 'f', objectName: 'lead' } })[0]!.code).toBe('unrecognized_keys');
  });

  it.each([
    ['a string', 'ai'],
    ['a number', 3],
    ['a boolean', false],
    ['null', null],
    ['a parameter reference', { param: 'reason' }],
    ['the current user', { context: 'current_user' }],
  ])('accepts %s as an input value', (_label, value) => {
    expect(ToolSchema.safeParse({ ...base, binding: { type: 'flow', name: 'f', input: { target: value } }, effect: 'write' }).success).toBe(true);
  });

  it.each([
    ['an object constant', { tier: 'gold' }],
    ['an array constant', ['a', 'b']],
    ['an unknown context value', { context: 'current_org' }],
  ])('refuses %s as an input value, at that input', (_label, value) => {
    const issues = issuesOf({ ...base, binding: { type: 'flow', name: 'f', input: { target: value } }, effect: 'write' });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['binding.input.target']);
    expect(issues[0]!.message).toMatch(/scalar constant/);
  });

  it('refuses a reference with an extra key, naming the key', () => {
    // The union answers with its closest member's issue here: the reference
    // form is recognised, and the key it does not take is the one named.
    const issues = issuesOf({ ...base, binding: { type: 'flow', name: 'f', input: { target: { param: 'reason', fallback: 'x' } } }, effect: 'write' });
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path.slice(0, 3)).toEqual(['binding', 'input', 'target']);
    expect(issues[0]!.message).toContain('fallback');
  });

  it('refuses `{ param }` naming a parameter the record does not declare', () => {
    const issues = issuesOf({ ...base, binding: { type: 'flow', name: 'f', input: { target: { param: 'missing' } } }, effect: 'write' });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['binding.input.target.param']);
    expect(issues[0]!.message).toContain("'missing'");
    expect(issues[0]!.message).toContain("'reason'");
  });

  it.each([
    ['a platform tool', 'query_records'],
    ['an MCP door tool', 'run_action'],
    ['the action tool family', 'action_lead__qualify'],
  ])('refuses a record named as %s', (_label, name) => {
    const issues = issuesOf({ ...base, name, binding: { type: 'flow', name: 'f' }, effect: 'write' });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['name']);
  });

  it('refuses a record-level `objectName` that the action binding does not carry (point 1)', () => {
    // Absent on the binding means a top-level action: the silent mismatch the rule closes.
    expect(issuesOf({ ...base, objectName: 'lead', binding: { type: 'action', name: 'qualify' } })
      .map((i) => i.path.join('.'))).toEqual(['objectName']);
    expect(issuesOf({ ...base, objectName: 'lead', binding: { type: 'action', objectName: 'account', name: 'qualify' } })
      .map((i) => i.path.join('.'))).toEqual(['objectName']);
    expect(ToolSchema.safeParse({ ...base, objectName: 'lead', binding: { type: 'action', objectName: 'lead', name: 'qualify' } }).success)
      .toBe(true);
    // A flow binding names no object, so the record-level key only labels the tool.
    expect(ToolSchema.safeParse({ ...base, objectName: 'lead', binding: { type: 'flow', name: 'f' }, effect: 'write' }).success).toBe(true);
  });
});

// ── ADR-0109 amendment, "Policy fields" (M2): `effect` and the record's own
// `requiresConfirmation` join `ToolSchema` with the tool-record door that reads
// them (ADR-0049: a policy key ships with its enforcement). `effect` is read on
// a `flow` binding, and required there (the amendment: "`effect` is required on
// a record whose binding is of type `flow`"); on an `action` binding no rule
// reads it, so it is refused there. `requiresConfirmation: true` asks the
// person on every call, on either binding; it only ever tightens, so `false`
// is refused rather than parsed and ignored ("Not decided by this amendment"
// point 5).

describe('ToolSchema policy fields (ADR-0109 amendment, "Policy fields")', () => {
  const base = {
    name: 'lookup_lead',
    label: 'Lookup Lead',
    description: 'Looks a lead up',
    parameters: { type: 'object', properties: { reason: { type: 'string' } } },
  };
  const flow = { type: 'flow', name: 'lead_lookup' } as const;
  const action = { type: 'action', objectName: 'lead', name: 'qualify' } as const;

  const issuesOf = (value: unknown) => {
    const result = ToolSchema.safeParse(value);
    expect(result.success).toBe(false);
    return result.success ? [] : result.error.issues;
  };

  it('a flow binding takes `effect: \'read\'` or `effect: \'write\'`', () => {
    for (const effect of ['read', 'write'] as const) {
      const parsed = ToolSchema.safeParse({ ...base, binding: flow, effect });
      expect(parsed.success, effect).toBe(true);
      expect(parsed.success && parsed.data.effect).toBe(effect);
    }
  });

  it('refuses a flow binding without `effect`, at `effect`, naming both values (required, never a silent default)', () => {
    const issues = issuesOf({ ...base, binding: flow });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['effect']);
    expect(issues[0]!.code).toBe('custom');
    expect(issues[0]!.message).toContain("effect: 'write'");
    expect(issues[0]!.message).toContain("effect: 'read'");
    // CONTROL: an action binding needs no `effect` (and refuses one, below).
    expect(ToolSchema.safeParse({ ...base, binding: action }).success).toBe(true);
  });

  it('refuses an `effect` that is neither value, at `effect`', () => {
    const issues = issuesOf({ ...base, binding: flow, effect: 'delete' });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['effect']);
    expect(issues[0]!.code).not.toBe('unrecognized_keys');
  });

  it('refuses `effect` on an action binding, at `effect`, naming the keys that do confirm an action call', () => {
    for (const effect of ['read', 'write']) {
      const issues = issuesOf({ ...base, binding: action, effect });
      expect(issues.map((i) => i.path.join('.'))).toEqual(['effect']);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message).toContain('requiresConfirmation: true');
      expect(issues[0]!.message).toContain('ai.requiresConfirmation');
    }
  });

  it('`requiresConfirmation: true` parses on an action binding and on a flow binding', () => {
    expect(ToolSchema.safeParse({ ...base, binding: action, requiresConfirmation: true }).success).toBe(true);
    expect(ToolSchema.safeParse({ ...base, binding: flow, effect: 'read', requiresConfirmation: true }).success).toBe(true);
  });

  it('refuses `requiresConfirmation: false`, at that key: the key only tightens', () => {
    const issues = issuesOf({ ...base, binding: action, requiresConfirmation: false });
    expect(issues.map((i) => i.path.join('.'))).toEqual(['requiresConfirmation']);
    expect(issues[0]!.code).not.toBe('unrecognized_keys');
    expect(issues[0]!.message).toContain('omit the key');
  });

  it('a record with no binding (a platform record) carries neither key: nothing would read it', () => {
    const platform = { ...base, name: 'query_records', _provenance: 'platform' };
    expect(ToolSchema.safeParse(platform).success).toBe(true);
    expect(issuesOf({ ...platform, effect: 'read' }).map((i) => i.path.join('.'))).toEqual(['effect']);
    expect(issuesOf({ ...platform, requiresConfirmation: true }).map((i) => i.path.join('.'))).toEqual(['requiresConfirmation']);
  });

  it('the strict parse still refuses the removed keys, each with its prescription', () => {
    const issues = issuesOf({ ...base, binding: flow, effect: 'write', permissions: ['x'] });
    expect(issues[0]!.code).toBe('unrecognized_keys');
    expect(issues[0]!.message).toContain('`tool.permissions` was removed');
  });
});

// ── The same rules through the stack parse (`defineStack`, `os validate`,
// `os build`) ── A stack's `tools` are judged by `ToolSchema`, so a bindingless
// record is refused at its position in the stack. And the stack refuses a tool
// record that carries `_provenance: 'platform'` (`tool-platform-stamp.ts`): the
// exemption that stamp buys in `ToolSchema` is the platform registration's
// alone, so an authored stack never validates green on it.

describe('a stack\'s tool records (ADR-0109 amendment A4)', () => {
  const manifest = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id, namespace: 'crm', version: '1.0.0', type: 'app' as const, ...extra,
  });
  const record = {
    name: 'qualify_lead',
    label: 'Qualify Lead',
    description: 'Qualifies a lead',
    parameters: { type: 'object', properties: {} },
  };
  const bound = { ...record, binding: { type: 'flow', name: 'lead_qualification' }, effect: 'write' };
  const issuesOf = (stack: unknown) => {
    const result = ObjectStackDefinitionSchema.safeParse(stack);
    return result.success ? [] : result.error.issues.map((i) => [i.path.join('.'), i.message] as const);
  };

  it('refuses a bindingless record at `tools[0].binding`, naming both forms', () => {
    const issues = issuesOf({ manifest: manifest('com.acme.crm'), tools: [record] });
    expect(issues.map(([path]) => path)).toEqual(['tools.0.binding']);
    expect(issues[0]![1]).toContain("type: 'action'");
    expect(issues[0]![1]).toContain("type: 'flow'");
    // CONTROL: the same record with a binding parses.
    expect(issuesOf({ manifest: manifest('com.acme.crm'), tools: [bound] })).toEqual([]);
  });

  it('the upgrade entry\'s acceptance walk: no binding → `tools.0.binding`; a flow binding alone → `tools.0.effect`; with `effect` it parses', () => {
    const at = (tool: unknown) => issuesOf({ manifest: manifest('com.acme.crm'), tools: [tool] }).map(([path]) => path);
    expect(at(record)).toEqual(['tools.0.binding']);
    const flowOnly = { ...record, binding: { type: 'flow', name: 'lead_qualification' } };
    expect(at(flowOnly)).toEqual(['tools.0.effect']);
    expect(issuesOf({ manifest: manifest('com.acme.crm'), tools: [flowOnly] })[0]![1]).toContain("effect: 'write'");
    expect(at({ ...flowOnly, effect: 'write' })).toEqual([]);
  });

  it('refuses `_provenance: \'platform\'` on a tool record at that key, in the artifact door\'s words', () => {
    // Bindingless and under a platform tool's name: `ToolSchema` alone exempts
    // it, so the stamp's refusal is the only issue the stack raises.
    const forged = { ...record, name: 'query_records', _provenance: 'platform' };
    expect(ToolSchema.safeParse(forged).success).toBe(true);
    const issues = issuesOf({ manifest: manifest('com.acme.crm'), tools: [forged] });
    expect(issues).toEqual([[
      'tools.0._provenance',
      "tool 'query_records' carries _provenance: 'platform': 'platform' is set only by the metadata "
        + "service's own platform registration; remove `_provenance` from the item (the door stamps the "
        + 'provenance itself).',
    ]]);
    // A bound record under its own name is refused for the stamp too.
    expect(issuesOf({ manifest: manifest('com.acme.crm'), tools: [{ ...bound, _provenance: 'platform' }] })
      .map(([path]) => path)).toEqual(['tools.0._provenance']);
    // CONTROL: any other provenance is an authored record, judged by `ToolSchema` alone.
    expect(issuesOf({ manifest: manifest('com.acme.crm'), tools: [{ ...bound, _provenance: 'package' }] })).toEqual([]);
  });

  it('refuses the stamp on a tool record inside a `packages[]` body, at that body\'s position', () => {
    const artifact = (stamp?: string) => composeStacks([
      defineStack({ manifest: manifest('com.acme.crm'), tools: [{ ...bound, ...(stamp ? { _provenance: stamp } : {}) }] } as never, { strict: false }),
      defineStack({ manifest: manifest('com.acme.orders', { type: 'module' }) } as never),
    ], { manifest: 'preserve' }) as unknown as { packages: Array<{ manifest: { id: string } }> } & Record<string, unknown>;
    const stamped = artifact('platform');
    const at = stamped.packages.findIndex((p) => p.manifest.id === 'com.acme.crm');
    const paths = issuesOf(stamped).map(([path]) => path);
    expect(paths).toContain(`packages.${at}.manifest.tools.0._provenance`);
    expect(paths.every((path) => path.endsWith('tools.0._provenance'))).toBe(true);
    // CONTROL: the same artifact without the stamp parses.
    expect(issuesOf(artifact())).toEqual([]);
  });
});
