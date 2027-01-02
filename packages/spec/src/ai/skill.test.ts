import { describe, it, expect } from 'vitest';
import {
  SKILL_TRIGGER_LIST_VALUE_OPERATORS,
  SkillSchema,
  SkillTriggerConditionSchema,
  defineSkill,
  optionalSkillTools,
  skillBindsRecordContextTool,
  type Skill,
} from './skill.zod';

describe('SkillTriggerConditionSchema', () => {
  it('should accept all operators — each with the value shape it reads', () => {
    // #7113: `value` is coupled to `operator`. This used to hand a scalar to
    // ALL FIVE, which is precisely the shape the tightening refuses — `in` /
    // `not_in` are membership tests and take the list. The list vocabulary is
    // read from the schema's own export so a future operator cannot be added
    // without being classified there.
    const operators = ['eq', 'neq', 'in', 'not_in', 'contains'] as const;
    const listOperators = SKILL_TRIGGER_LIST_VALUE_OPERATORS as readonly string[];

    operators.forEach(operator => {
      expect(() => SkillTriggerConditionSchema.parse({
        field: 'objectName',
        operator,
        value: listOperators.includes(operator) ? ['support_case'] : 'support_case',
      })).not.toThrow();
    });
  });

  it('should accept array value for in/not_in', () => {
    const result = SkillTriggerConditionSchema.parse({
      field: 'userRole',
      operator: 'in',
      value: ['admin', 'support_agent'],
    });
    expect(result.value).toEqual(['admin', 'support_agent']);
  });

  it('should accept string value', () => {
    const result = SkillTriggerConditionSchema.parse({
      field: 'channel',
      operator: 'eq',
      value: 'web',
    });
    expect(result.value).toBe('web');
  });
});

describe('SkillSchema', () => {
  it('should accept minimal skill', () => {
    const skill: Skill = {
      name: 'case_management',
      label: 'Case Management',
      tools: ['create_case', 'update_case', 'resolve_case'],
    };

    const result = SkillSchema.parse(skill);
    expect(result.name).toBe('case_management');
    expect(result.active).toBe(true);
    expect(result.tools).toHaveLength(3);
  });

  it('should accept full skill', () => {
    const skill = {
      name: 'order_management',
      label: 'Order Management',
      description: 'Handles order lifecycle operations',
      instructions: 'Use these tools to manage customer orders. Always verify order ownership first.',
      tools: ['create_order', 'update_order', 'cancel_order', 'query_orders'],
      triggerConditions: [
        { field: 'objectName', operator: 'eq' as const, value: 'order' },
        { field: 'userRole', operator: 'in' as const, value: ['sales', 'support'] },
      ],
      active: true,
    };

    const result = SkillSchema.parse(skill);
    expect(result.name).toBe('order_management');
    expect(result.tools).toHaveLength(4);
    expect(result.triggerConditions).toHaveLength(2);
  });

  it('REJECTS a `permissions` key and says where the gate really is — the caller\'s own permissions, never an agent field', () => {
    // This used to be stripped, so an author who wrote it believed they had
    // gated skill invocation and had not — a silent permission hole, which is
    // the worst thing for this key in particular to be quiet about. The
    // rejection now carries the prescription the old comment only told readers
    // of this file (#4001).
    const result = SkillSchema.safeParse({
      name: 'order_management',
      label: 'Order Management',
      instructions: 'x',
      tools: ['create_order'],
      permissions: ['order.manage'],
    } as Record<string, unknown>);
    expect(result.success).toBe(false);
    const message = result.success ? '' : result.error.issues[0].message;
    expect(message).toContain('`permissions` is not a skill key');
    expect(message).toContain("that person's permission sets grant");
    // The agent-level gate it once pointed at is retired too (#40906).
    expect(message).not.toMatch(/Gate at the AGENT|agent\.(access|permissions)/);
  });

  it('should enforce snake_case for skill name', () => {
    const validNames = ['case_management', 'order_ops', 'knowledge_search'];
    validNames.forEach(name => {
      expect(() => SkillSchema.parse({
        name,
        label: 'Test',
        tools: [],
      })).not.toThrow();
    });

    // `_internal`: a leading `_` is router-reserved (ADR-0150 D5).
    const invalidNames = ['caseManagement', 'Order-Ops', '123skill', '_internal'];
    invalidNames.forEach(name => {
      expect(() => SkillSchema.parse({
        name,
        label: 'Test',
        tools: [],
      })).toThrow();
    });
  });

  it('should accept empty tools array', () => {
    const result = SkillSchema.parse({
      name: 'empty_skill',
      label: 'Empty Skill',
      tools: [],
    });
    expect(result.tools).toHaveLength(0);
  });

  it('should accept skill with instructions', () => {
    const result = SkillSchema.parse({
      name: 'knowledge_search',
      label: 'Knowledge Search',
      instructions: 'Search the knowledge base before escalating to a human agent.',
      tools: ['search_knowledge', 'get_article'],
    });
    expect(result.instructions).toContain('knowledge base');
  });

  it('should enforce snake_case for tool name references', () => {
    expect(() => SkillSchema.parse({
      name: 'valid_skill',
      label: 'Test',
      tools: ['valid_tool', 'another_tool'],
    })).not.toThrow();

    expect(() => SkillSchema.parse({
      name: 'valid_skill',
      label: 'Test',
      tools: ['InvalidTool'],
    })).toThrow();

    expect(() => SkillSchema.parse({
      name: 'valid_skill',
      label: 'Test',
      tools: ['valid_tool', 'Invalid-Tool'],
    })).toThrow();
  });
});

describe('SkillSchema.mcpPrompt — the owner\'s opt-out of MCP projection (#34167)', () => {
  const base = { name: 'record_writing', label: 'Record Writing', instructions: 'Write records.', tools: ['create_record'] };

  it('accepts true and false, and refuses a non-boolean', () => {
    expect(SkillSchema.parse({ ...base, mcpPrompt: false }).mcpPrompt).toBe(false);
    expect(SkillSchema.parse({ ...base, mcpPrompt: true }).mcpPrompt).toBe(true);
    expect(SkillSchema.safeParse({ ...base, mcpPrompt: 'no' }).success).toBe(false);
  });

  it('has no default: a skill without it parses with no mcpPrompt key, as before', () => {
    expect('mcpPrompt' in SkillSchema.parse(base)).toBe(false);
  });

  it('changes nothing the in-product runtime reads: surface, tools, triggerConditions and active parse the same', () => {
    const { mcpPrompt: _optOut, ...declared } = SkillSchema.parse({ ...base, surface: 'build', mcpPrompt: false });
    expect(declared).toEqual(SkillSchema.parse({ ...base, surface: 'build' }));
  });
});

describe('defineSkill', () => {
  it('should return a parsed skill', () => {
    const skill = defineSkill({
      name: 'case_management',
      label: 'Case Management',
      description: 'Handles support case lifecycle',
      instructions: 'Use these tools to create, update, and resolve support cases.',
      tools: ['create_case', 'update_case', 'resolve_case'],
    });

    expect(skill.name).toBe('case_management');
    expect(skill.tools).toHaveLength(3);
    expect(skill.active).toBe(true);
  });

  it('should apply defaults', () => {
    const skill = defineSkill({
      name: 'simple_skill',
      label: 'Simple',
      tools: ['tool_a'],
    });

    expect(skill.active).toBe(true);
  });

  it('should throw on invalid skill name', () => {
    expect(() => defineSkill({
      name: 'InvalidName',
      label: 'Test',
      tools: [],
    })).toThrow();
  });
});

describe('retired `triggerPhrases` — phrases never routed a skill; triggerConditions do', () => {
  it('REFUSES the aged-out key as an unknown key naming the upgrade guide (#25767)', () => {
    // The tombstone that carried the routing prescription was a 16.x kit and
    // left the shape at 18; the strict refusal names the key and the guide.
    let message = '';
    try {
      SkillSchema.parse({ name: 'case_mgmt', label: 'Cases', triggerPhrases: ['open a ticket'] });
    } catch (e) {
      message = String((e as Error).message);
    }
    expect(message).toMatch(/unrecognized_keys/);
    expect(message).toMatch(/`triggerPhrases`/);
    expect(message).toContain('https://objectstack.ai/docs/protocol-upgrade');
  });

  it('does not offer the retired key as the fix for a near-miss of it', () => {
    // When `skill` went strict (#4001 batch 4) the tombstone landed in the
    // suggester's candidate list, so a `triggerPhrase` typo was answered with
    // "Did you mean `triggerPhrases`?" — routing the author onto a REMOVED key,
    // and into a second rejection telling them to delete what they had just
    // been told to write. `strictObject` now excludes keys the schema cannot
    // accept; see `shared/strict-object.test.ts` for the general rule.
    const result = SkillSchema.safeParse({
      name: 'case_mgmt',
      label: 'Cases',
      triggerPhrase: ['open a ticket'],
    });
    expect(result.success).toBe(false);
    const message = result.error?.issues.map((i) => i.message).join(' | ') ?? '';
    expect(message).toContain('`triggerPhrase`');
    expect(message).not.toContain('triggerPhrases');
  });
});

describe('[#37013] a stored skill the platform registered keeps its provenance through a parse', () => {
  const stored = { name: 'data_explorer', label: 'Data explorer', instructions: 'Answer questions about records.', tools: ['query_records'] };

  it('`_provenance: \'platform\'` is a declared value: the parse succeeds and keeps it', () => {
    const result = SkillSchema.safeParse({ ...stored, _provenance: 'platform' });
    expect(result.success).toBe(true);
    expect(result.success && result.data._provenance).toBe('platform');
  });

  it('CONTROL — a value outside the enum is still refused at `_provenance`', () => {
    const result = SkillSchema.safeParse({ ...stored, _provenance: 'system' });
    expect(result.success).toBe(false);
    expect(result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))).toEqual(['_provenance']);
  });
});

describe('[ADR-0160 D8] SkillSchema.context — the pack a skill works from', () => {
  const base = { name: 'policy_inquiry', label: 'Policy inquiry', instructions: 'Answer questions about one policy.' };

  it('a skill that binds get_record_context by name parses with its context', () => {
    const result = SkillSchema.safeParse({ ...base, tools: ['get_record_context'], context: 'policy_document' });
    expect(result.success).toBe(true);
    expect(result.success && result.data.context).toBe('policy_document');
  });

  it('a wildcard that matches get_record_context is a binding too', () => {
    for (const wildcard of ['get_record*', 'get_*', 'g*']) {
      expect(SkillSchema.safeParse({ ...base, tools: [wildcard], context: 'policy_document' }).success, wildcard).toBe(true);
    }
  });

  it('refuses context at parse when tools does not bind get_record_context, located on tools', () => {
    for (const tools of [[], ['get_record'], ['query_*'], ['get_record_contexts']]) {
      const result = SkillSchema.safeParse({ ...base, tools, context: 'policy_document' });
      expect(result.success, JSON.stringify(tools)).toBe(false);
      const issues = result.success ? [] : result.error.issues;
      expect(issues.map((issue) => [issue.code, issue.path.join('.')])).toEqual([['custom', 'tools']]);
    }
  });

  it('CONTROL — without context the same bindings parse as before', () => {
    for (const tools of [[], ['get_record'], ['query_*']]) {
      const result = SkillSchema.safeParse({ ...base, tools });
      expect(result.success, JSON.stringify(tools)).toBe(true);
      expect(result.success && 'context' in result.data).toBe(false);
    }
  });

  it('takes a bare pack name only: a face (NS-NAME) or a non-snake name is refused at context', () => {
    for (const context of ['crm-policy_document', 'Policy', '']) {
      const result = SkillSchema.safeParse({ ...base, tools: ['get_record_context'], context });
      expect(result.success, context).toBe(false);
      expect(result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'))).toContain('context');
    }
  });

  it('skillBindsRecordContextTool answers the binding the refusal reads', () => {
    expect(skillBindsRecordContextTool(['get_record_context'])).toBe(true);
    expect(skillBindsRecordContextTool(['query_records', 'get_*'])).toBe(true);
    expect(skillBindsRecordContextTool(['get_record'])).toBe(false);
    expect(skillBindsRecordContextTool(undefined)).toBe(false);
  });
});

describe('SkillSchema.answersFrom — the text a skill\'s answers rest on', () => {
  const base = { name: 'handbook_qa', label: 'Handbook', instructions: 'Answer from the handbook.' };
  const answersFrom = [{ object: 'acme_handbook', fields: ['body'] }];

  it('parses beside a bound search_knowledge, by name or wildcard', () => {
    for (const tools of [['search_knowledge'], ['search_*']]) {
      const result = SkillSchema.safeParse({ ...base, tools, answersFrom });
      expect(result.success && result.data.answersFrom).toEqual(answersFrom);
    }
  });

  it('is refused at parse, located on tools, when search_knowledge is not bound', () => {
    const result = SkillSchema.safeParse({ ...base, tools: ['query_records'], answersFrom });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['tools']);
    expect(result.error?.issues[0]?.message).toContain('search_knowledge');
  });

  it('the refusal does not offer a wildcard as the fix: an app skill may not write one', () => {
    const result = SkillSchema.safeParse({ ...base, tools: ['query_records'], answersFrom });
    const message = result.success ? '' : result.error.issues[0]?.message ?? '';
    expect(message).toContain('search_knowledge');
    expect(message).not.toMatch(/wildcard/i);
  });

  it('refuses an empty list, an entry with no field, and an unknown key', () => {
    for (const bad of [[], [{ object: 'acme_handbook', fields: [] }], [{ object: 'acme_handbook' }], [{ ...answersFrom[0], mode: 'x' }]]) {
      expect(SkillSchema.safeParse({ ...base, tools: ['search_knowledge'], answersFrom: bad }).success).toBe(false);
    }
  });
});

describe('SkillSchema.optionalTools — the bound tools a skill can do without', () => {
  const base = { name: 'policy_inquiry', label: 'Policy inquiry', instructions: 'Answer from the policy clauses.' };
  const tools = ['query_records', 'search_knowledge', 'cite_records'];
  const issuesOf = (skill: Record<string, unknown>) => {
    const result = SkillSchema.safeParse({ ...base, ...skill });
    return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
  };

  it('marks entries of tools, and leaves tools the whole binding', () => {
    const parsed = SkillSchema.parse({ ...base, tools, optionalTools: ['search_knowledge', 'cite_records'] });
    expect(parsed.tools).toEqual(tools);
    expect(parsed.optionalTools).toEqual(['search_knowledge', 'cite_records']);
    // Absent, the parsed skill is what it was before the key.
    expect('optionalTools' in SkillSchema.parse({ ...base, tools })).toBe(false);
  });

  it('refuses an entry that is not in tools, at the entry, and says what to write', () => {
    expect(issuesOf({ tools: ['query_records'], optionalTools: ['query_records', 'cite_records'] })).toEqual([{
      code: 'custom',
      path: 'optionalTools.1',
      message:
        '"cite_records" is in `optionalTools` but not in `tools`. `tools` lists every tool of the skill, and '
        + '`optionalTools` marks which of those entries the skill can do without. Add "cite_records" to `tools` as '
        + 'well, or remove it from `optionalTools`.',
    }]);
  });

  it('refuses get_record_context beside context, by name or by the wildcard that binds it', () => {
    for (const entry of ['get_record_context', 'get_record*']) {
      expect(issuesOf({ tools: ['query_records', entry], optionalTools: [entry], context: 'policy_document' }), entry).toEqual([{
        code: 'custom',
        path: 'optionalTools.0',
        message:
          'A skill with `context` cannot do without `get_record_context`: its MCP prompt tells the model to call '
          + `that tool. Remove "${entry}" from \`optionalTools\`, or remove \`context\`.`,
      }]);
    }
    // CONTROL: another tool is optional beside context, and the tool is optional without it.
    expect(issuesOf({ tools: ['get_record_context', 'cite_records'], optionalTools: ['cite_records'], context: 'policy_document' })).toEqual([]);
    expect(issuesOf({ tools: ['get_record_context'], optionalTools: ['get_record_context'] })).toEqual([]);
  });

  it('accepts a wildcard spelled as in tools, and not a name the wildcard matches', () => {
    expect(issuesOf({ tools: ['action_*'], optionalTools: ['action_*'] })).toEqual([]);
    expect(issuesOf({ tools: ['action_*'], optionalTools: ['action_close_case'] }).map((i) => [i.code, i.path])).toEqual([['custom', 'optionalTools.0']]);
  });

  it('accepts an empty list, a repeated entry, every tool marked, and search_knowledge beside answersFrom', () => {
    expect(issuesOf({ tools, optionalTools: [] })).toEqual([]);
    expect(issuesOf({ tools, optionalTools: ['cite_records', 'cite_records'] })).toEqual([]);
    expect(issuesOf({ tools, optionalTools: tools })).toEqual([]);
    expect(issuesOf({
      tools,
      optionalTools: ['search_knowledge'],
      answersFrom: [{ object: 'acme_handbook', fields: ['body'] }],
    })).toEqual([]);
  });

  it('refuses a malformed tool name as tools does', () => {
    expect(issuesOf({ tools, optionalTools: ['Cite-Records'] }).map((i) => i.path)).toContain('optionalTools.0');
  });

  it('optionalSkillTools reads the marks off a raw row, and an unsound mark marks nothing', () => {
    const read = (row: unknown) => [...optionalSkillTools(row)];
    expect(read({ tools, optionalTools: ['cite_records', 'cite_records'] })).toEqual(['cite_records']);
    expect(read({ tools: ['query_records'], optionalTools: ['cite_records', 7, null] })).toEqual([]);
    expect(read({ tools: ['get_record_context', 'cite_records'], optionalTools: ['get_record_context', 'cite_records'], context: 'policy_document' })).toEqual(['cite_records']);
    for (const row of [null, 'x', {}, { tools }, { tools, optionalTools: 'cite_records' }, { optionalTools: ['cite_records'] }]) {
      expect(read(row), JSON.stringify(row)).toEqual([]);
    }
  });
});
