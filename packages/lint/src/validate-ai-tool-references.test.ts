// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateAiToolReferences as validateAiToolReferencesUnrecorded,
  AI_SKILL_ANSWERS_FROM_UNKNOWN,
  AI_SKILL_CONTEXT_OMITTED,
  AI_SKILL_CONTEXT_UNKNOWN,
  AI_SKILL_TOOL_UNRESOLVED,
  AI_SKILL_TOOL_WILDCARD,
} from './validate-ai-tool-references.js';
import {
  MCP_DOOR_TOOL_NAMES,
  MCP_FILE_TOOL_NAMES,
  PLATFORM_PROVIDED_TOOL_NAMES,
  PLATFORM_TOOLS_BY_PACKAGE,
  PLATFORM_TOOL_FAMILY_PREFIXES,
} from '@objectstack/spec/system';
import { AI_TOOL_NAME_MAX_LENGTH, SkillSchema } from '@objectstack/spec/ai';
import { explainRule } from './rule-explanations.js';

// [#22161] Each finding is one verdict sentence; the reasoning it used to
// carry is `os explain ai-skill-tool-unresolved`. Every direct call below
// records what it fired, and the last cases in this file hold each recorded
// verdict to one line of at most 200 characters — every firing variant this
// suite exercises, not a chosen few. Run the whole file: those cases read what
// the cases above fired.
const fired: Array<{ rule: string; severity: string; message: string; hint: string }> = [];
const validateAiToolReferences: typeof validateAiToolReferencesUnrecorded = (...args) => {
  const findings = validateAiToolReferencesUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

describe('validate-ai-tool-references', () => {
  // ── The motivating corpus, measured per branch (#3806 / #3820 §3) ─────────
  // HotCRM's six skills carry 16 tool references: 6 resolve via the platform
  // registry, 10 are fictional. The rule must find exactly the 10 — a single
  // false positive on the resolvable 6 is the failure mode that got this
  // branch blocked on D0 in the first place.
  it('yields exactly the 10 fictional references on the HotCRM corpus, 0 false positives', () => {
    const stack = {
      skills: [
        { name: 'live_data', tools: ['describe_object', 'list_objects', 'query_records', 'get_record', 'aggregate_data'] },
        { name: 'customer_360', tools: ['search_knowledge'] },
        { name: 'case_triage', tools: ['triage_case'] },
        { name: 'email_drafting', tools: ['generate_email_copy', 'optimize_subject_line', 'personalize_content', 'generate_email'] },
        { name: 'lead_qualification', tools: ['analyze_lead', 'suggest_next_action'] },
        { name: 'revenue_forecasting', tools: ['analyze_pipeline', 'identify_at_risk', 'forecast_revenue'] },
      ],
    };
    const findings = validateAiToolReferences(stack);
    expect(findings).toHaveLength(10);
    expect(findings.every((f) => f.severity === 'warning')).toBe(true);
    expect(findings.every((f) => f.rule === AI_SKILL_TOOL_UNRESOLVED)).toBe(true);
    const flagged = findings.map((f) => f.message.match(/^Tool "([a-z_]+)"/)?.[1]);
    expect(flagged).toEqual([
      'triage_case',
      'generate_email_copy',
      'optimize_subject_line',
      'personalize_content',
      'generate_email',
      'analyze_lead',
      'suggest_next_action',
      'analyze_pipeline',
      'identify_at_risk',
      'forecast_revenue',
    ]);
  });

  it('checks the tools of a skill its owner keeps out of MCP (mcpPrompt: false) exactly as without the key, the MCP door tools aside (#34167)', () => {
    // The opt-out narrows MCP prompt projection: the binding is still the
    // in-product agent's tool set, and still checked in both distributions.
    // Its one effect on this rule is the MCP door's tools, which resolve only
    // for a skill offered over MCP (the #34948 and #35036 controls below); this
    // fixture names none the door alone serves.
    const stack = (mcpPrompt?: boolean) => ({
      skills: [
        {
          name: 'record_writing',
          tools: ['create_record', 'update_record', 'open_record_card'],
          ...(mcpPrompt === undefined ? {} : { mcpPrompt }),
        },
      ],
    });
    const undeclared = validateAiToolReferences(stack());
    expect(undeclared).toHaveLength(1);
    expect(validateAiToolReferences(stack(false))).toEqual(undeclared);
  });

  it('resolves declared stack.tools records (the optional refinement layer)', () => {
    const stack = {
      tools: [{ name: 'quote_discount', label: 'Quote', description: 'x' }],
      skills: [{ name: 's', tools: ['quote_discount'] }],
    };
    expect(validateAiToolReferences(stack)).toEqual([]);
  });

  const exposed = (name: string, type = 'script') => ({
    name,
    label: name,
    type,
    target: name,
    ai: { exposed: true, description: 'A sufficiently long LLM-facing description of the action.' },
  });

  it('resolves materialised action tools from stack-level and object-level actions', () => {
    const stack = {
      actions: [exposed('send_invoice')],
      objects: [{ name: 'crm_case', actions: [exposed('triage_case', 'flow')] }],
      skills: [{ name: 's', tools: ['action_send_invoice', 'action_triage_case'] }],
    };
    expect(validateAiToolReferences(stack)).toEqual([]);
  });

  // ADR-0011 — the runtime materialises `action_<name>` ONLY for an action
  // that opted in AND has a headless path. Resolving against every declared
  // action would bless a reference the agent can never call: the exact
  // failure this rule exists to catch, one layer down.
  it('does NOT resolve an action that is not AI-exposed', () => {
    const stack = {
      actions: [{ name: 'send_invoice', label: 'Send', type: 'script', target: 'send_invoice' }],
      skills: [{ name: 's', tools: ['action_send_invoice'] }],
    };
    const findings = validateAiToolReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('does not become an AI tool');
    expect(findings[0].hint).toContain('ai: { exposed: true');
  });

  it('does NOT resolve a UI-only action type, even when opted in', () => {
    // `modal`/`form`/`url` have no headless invocation path — staying
    // human-driven is a legitimate design answer, and `os explain` says so
    // ([#22161]: the one-line `fix:` names the UI-action route).
    for (const type of ['modal', 'form', 'url']) {
      const stack = {
        actions: [{ ...exposed('escalate_case'), type }],
        skills: [{ name: 's', tools: ['action_escalate_case'] }],
      };
      const findings = validateAiToolReferences(stack);
      expect(findings, type).toHaveLength(1);
      expect(findings[0].hint).toContain('recommend the UI action');
    }
    expect(explainRule(AI_SKILL_TOOL_UNRESOLVED)!.paragraphs.join('\n')).toContain(
      'stays human-driven by design: that is a legitimate answer, not a gap',
    );
  });

  it('does NOT resolve an exposed action missing its LLM-facing description', () => {
    const stack = {
      actions: [{ name: 'send_invoice', type: 'script', target: 'x', ai: { exposed: true } }],
      skills: [{ name: 's', tools: ['action_send_invoice'] }],
    };
    expect(validateAiToolReferences(stack)).toHaveLength(1);
  });

  it('does NOT resolve a flow/api action with no target to dispatch', () => {
    const stack = {
      actions: [{ name: 'run_it', type: 'flow', ai: { exposed: true, description: 'x'.repeat(45) } }],
      skills: [{ name: 's', tools: ['action_run_it'] }],
    };
    expect(validateAiToolReferences(stack)).toHaveLength(1);
  });

  it('does NOT resolve a bare action name — the tool is the materialised action tool', () => {
    // Naming the raw action is the near-miss the hint should catch, via the
    // suggestion, which offers spec's `actionToolName`: the qualified
    // `action_<object>__<action>` for an object-bound action, never the legacy
    // `action_<action>` alias (#38951 comment 7372696741, N5).
    const stack = {
      objects: [{ name: 'crm_case', actions: [exposed('triage_case', 'flow')] }],
      skills: [{ name: 's', tools: ['triage_case'] }],
    };
    const findings = validateAiToolReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "action_crm_case__triage_case"?');
    expect(findings[0].message).not.toContain('"action_triage_case"');
  });

  it('CONTROL: a bare top-level action name is offered action_<action>, its one spelling', () => {
    const findings = validateAiToolReferences({
      actions: [exposed('triage_case', 'flow')],
      skills: [{ name: 's', tools: ['triage_case'] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "action_triage_case"?');
  });

  it('offers both qualified names when two objects carry an action of the bare name', () => {
    const findings = validateAiToolReferences({
      objects: [
        { name: 'crm_case', actions: [exposed('close', 'flow')] },
        { name: 'crm_task', actions: [exposed('close', 'flow')] },
      ],
      skills: [{ name: 's', tools: ['close'] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "action_crm_case__close" or "action_crm_task__close"?');
  });

  it('names a third qualified candidate instead of dropping it', () => {
    const findings = validateAiToolReferences({
      objects: ['crm_case', 'crm_task', 'crm_deal'].map((name) => ({ name, actions: [exposed('close', 'flow')] })),
      skills: [{ name: 's', tools: ['close'] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain(
      'Did you mean "action_crm_case__close", "action_crm_task__close" or "action_crm_deal__close"?',
    );
  });

  it('keeps a suggestion of several 64-character candidates within 200 characters, counting the ones left out', () => {
    // Four objects with long names carry an action of the same long bare name:
    // each qualified name is shortened to 64 characters, and four of them
    // cannot share one line with the verdict.
    const action = 'recompute_publication_window_for_region';
    const objects = [0, 1, 2, 3].map((i) => ({
      name: `crm_knowledge_article_publish_timestamps_${i}`,
      actions: [exposed(action, 'flow')],
    }));
    const findings = validateAiToolReferences({ objects, skills: [{ name: 's', tools: [action] }] });
    expect(findings).toHaveLength(1);
    const { message } = findings[0];
    expect(message.length, message).toBeLessThanOrEqual(200);
    const shown = message.match(/"action_[a-z0-9_]+"/g) ?? [];
    expect(shown.length).toBeGreaterThanOrEqual(1);
    for (const name of shown) expect(name.length - 2).toBe(AI_TOOL_NAME_MAX_LENGTH);
    expect(message).toContain(`(+${4 - shown.length} more)?`);
  });

  it('offers a top-level action its own name beside an object-bound action of the same bare name', () => {
    // `action_close` is the top-level action's own tool, not an alias of
    // `action_crm_case__close`, so it is offered as itself.
    const stack = (tools: string[]) => ({
      objects: [{ name: 'crm_case', actions: [exposed('close', 'flow')] }],
      actions: [exposed('close', 'flow')],
      skills: [{ name: 's', tools }],
    });
    const typo = validateAiToolReferences(stack(['action_clos']));
    expect(typo).toHaveLength(1);
    expect(typo[0].message).toContain('Did you mean "action_close"?');
    const wildcard = validateAiToolReferences(stack(['action_*']));
    expect(wildcard.map((f) => f.rule)).toEqual([AI_SKILL_TOOL_WILDCARD]);
    expect(wildcard[0].hint).toBe('Replace "action_*" with each tool it stands for: "action_close", "action_crm_case__close"');
  });

  it('offers the qualified name for a near-miss of the legacy spelling, and the legacy claim itself still resolves', () => {
    const objects = [{ name: 'crm_case', actions: [exposed('triage_case', 'flow')] }];
    const typo = validateAiToolReferences({ objects, skills: [{ name: 's', tools: ['action_triage_cse'] }] });
    expect(typo).toHaveLength(1);
    expect(typo[0].message).toContain('Did you mean "action_crm_case__triage_case"?');
    // Not refused here: the legacy unqualified spelling is its own open question.
    expect(validateAiToolReferences({ objects, skills: [{ name: 's', tools: ['action_triage_case'] }] })).toEqual([]);
  });

  // #14577 — the `action_<name>` prefix pre-pass stays rule-local (it is
  // knowledge about ADR-0109's materialised family, not something the shared
  // helper should know), but a miss now falls through to `suggestName`
  // (#14268) instead of a private Levenshtein copy. This case has no
  // `action_`-prefixed match at all, so it pins that the fallback still fires
  // — via containment, the class the private copy could not reach.
  it('falls through to suggestName (containment) when the prefix pre-pass misses', () => {
    const stack = {
      tools: [{ name: 'search_knowledge_base', label: 'Search KB', description: 'x' }],
      skills: [{ name: 's', tools: ['knowledge_base'] }],
    };
    const findings = validateAiToolReferences(stack);
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('Did you mean "search_knowledge_base"?');
  });

  // [#38951 comment 7506563293, ruling 2] No wildcard in an app (package)
  // skill: refused at error, naming the entry and the fix.
  it('refuses a trailing-wildcard entry at error, naming the entry and the qualified names it stands for', () => {
    const findings = validateAiToolReferences({
      objects: [
        { name: 'crm_case', actions: [exposed('triage_case', 'flow'), exposed('escalate', 'flow')] },
        { name: 'crm_note', actions: [{ name: 'pin', label: 'pin', type: 'flow', target: 'pin' }] },
      ],
      actions: [exposed('send_digest', 'flow')],
      skills: [{ name: 'triage', tools: ['get_record', 'action_*'] }],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [AI_SKILL_TOOL_WILDCARD, 'error', 'skills[0].tools[1]', 'skill "triage" · tools'],
    ]);
    expect(findings[0].message).toBe(
      'Tool family "action_*" is a wildcard, and an app skill names each tool it grants one by one, so an admin '
        + 'can read what the skill lets the assistant do',
    );
    // The qualified spelling of each object-bound action, the top-level one's
    // own name; never the legacy alias, never an action that does not materialise.
    expect(findings[0].hint).toBe(
      'Replace "action_*" with each tool it stands for: "action_crm_case__escalate", '
        + '"action_crm_case__triage_case", "action_send_digest"',
    );
  });

  it('refuses a wildcard on the legacy prefix, listing the qualified name of each action it matches', () => {
    // The cloud runtime expands `action_convert_*` over both actions' tools,
    // so the fix names both, in the qualified spelling, once each.
    const findings = validateAiToolReferences({
      objects: [
        { name: 'crm_lead', actions: [exposed('convert_lead', 'flow'), exposed('convert_contact', 'flow')] },
        { name: 'crm_note', actions: [exposed('pin', 'flow')] },
      ],
      skills: [{ name: 's', tools: ['action_convert_*'] }],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[AI_SKILL_TOOL_WILDCARD, 'error']]);
    expect(findings[0].hint).toBe(
      'Replace "action_convert_*" with each tool it stands for: "action_crm_lead__convert_contact", '
        + '"action_crm_lead__convert_lead"',
    );
  });

  // A legacy `action_<action>` spelling that is ALSO a name of its own (a
  // top-level action's tool, a tool record). An exact claim names that one
  // tool. A wildcard is expanded by the runtime over every tool the prefix
  // reaches, so the fix names the name's own tool AND each object-bound action
  // it is the legacy spelling of.
  it('lists a top-level action AND the object-bound action of the same bare name for a wildcard on the legacy prefix', () => {
    const findings = validateAiToolReferences({
      objects: [{ name: 'crm_case', actions: [exposed('close', 'flow')] }],
      actions: [exposed('close', 'flow')],
      skills: [{ name: 's', tools: ['action_close*'] }],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[AI_SKILL_TOOL_WILDCARD, 'error']]);
    expect(findings[0].hint).toBe(
      'Replace "action_close*" with each tool it stands for: "action_close", "action_crm_case__close"',
    );
  });

  it('lists a tool record AND the object-bound action whose legacy spelling is the record\'s name, for a wildcard', () => {
    const findings = validateAiToolReferences({
      tools: [{ name: 'action_convert_lead', label: 'Convert lead', description: 'x' }],
      objects: [{ name: 'crm_lead', actions: [exposed('convert_lead', 'flow')] }],
      skills: [{ name: 's', tools: ['action_convert*'] }],
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[AI_SKILL_TOOL_WILDCARD, 'error']]);
    expect(findings[0].hint).toBe(
      'Replace "action_convert*" with each tool it stands for: "action_convert_lead", "action_crm_lead__convert_lead"',
    );
  });

  it('offers a tool record its own name for an exact near-miss, beside an object-bound action whose legacy spelling it is', () => {
    // `action_convert_lead` is the tool record's own name, not an alias of
    // `action_crm_lead__convert_lead`: a declared name is offered as itself.
    const findings = validateAiToolReferences({
      tools: [{ name: 'action_convert_lead', label: 'Convert lead', description: 'x' }],
      objects: [{ name: 'crm_lead', actions: [exposed('convert_lead', 'flow')] }],
      skills: [{ name: 's', tools: ['action_convert_lea'] }],
    });
    expect(findings.map((f) => f.rule)).toEqual([AI_SKILL_TOOL_UNRESOLVED]);
    expect(findings[0].message).toContain('Did you mean "action_convert_lead"?');
    expect(findings[0].message).not.toContain('action_crm_lead__convert_lead');
  });

  it('refuses a wildcard that matches nothing, with the two spellings a tool is named by', () => {
    const findings = validateAiToolReferences({ skills: [{ name: 's', tools: ['crm_*'] }] });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[AI_SKILL_TOOL_WILDCARD, 'error']]);
    expect(findings[0].hint).toBe(
      'Replace "crm_*" with each tool the skill calls: an action\'s qualified name (`action_<object>__<action>`) '
        + 'or a tool record\'s name',
    );
  });

  it('refuses a wildcard over platform and MCP door tools too, listing as many as one line holds', () => {
    const findings = validateAiToolReferences({ skills: [{ name: 's', tools: ['describe_*', 'resume_*'] }] });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [AI_SKILL_TOOL_WILDCARD, 'error', 'skills[0].tools[0]'],
      [AI_SKILL_TOOL_WILDCARD, 'error', 'skills[0].tools[1]'],
    ]);
    // A door-only family on a skill offered over MCP: the door's own names.
    expect(findings[1].hint).toContain('"resume_run"');
    const many = Array.from({ length: 12 }, (_, i) => exposed(`a_rather_long_action_name_${String(i).padStart(2, '0')}`, 'flow'));
    const wide = validateAiToolReferences({ objects: [{ name: 'crm_case', actions: many }], skills: [{ name: 's', tools: ['action_*'] }] });
    expect(wide).toHaveLength(1);
    expect(wide[0].hint).toMatch(/^Replace "action_\*" with each tool it stands for: "action_crm_case__a_rather_long_action_name_00", .*, and \d+ more$/);
    expect(wide[0].hint.length).toBeLessThanOrEqual(200);
  });

  // Platform skills keep the wildcard: the spec still parses it, because the
  // platform's own skills are registered in code by the cloud AI runtime and
  // never reach this rule, whose subject is the app's authored `skills`.
  it('CONTROL: the spec still parses a wildcard, for the platform skills that keep it', () => {
    const parsed = SkillSchema.safeParse({ name: 'actions_executor', label: 'Actions', tools: ['action_*'] });
    expect(parsed.success).toBe(true);
  });

  it('CONTROL: the same tools named one by one, qualified, legacy or a tool record, are clean', () => {
    expect(validateAiToolReferences({
      objects: [{ name: 'crm_case', actions: [exposed('triage_case', 'flow')] }],
      tools: [{ name: 'crm_summarise', label: 'Summarise', description: 'x' }],
      skills: [{ name: 's', tools: ['action_crm_case__triage_case', 'action_triage_case', 'crm_summarise', 'get_record'] }],
    })).toEqual([]);
  });

  it('resolves platform registry names without any stack declarations', () => {
    const stack = { skills: [{ name: 's', tools: ['query_records', 'verify_build', 'suggest_builder'] }] };
    expect(validateAiToolReferences(stack)).toEqual([]);
  });

  /**
   * [#16512] The five `service-ai-studio` tools the cloud runtime registers
   * that the registry did not list.
   *
   * `PLATFORM_PROVIDED_TOOL_NAMES` is the load-bearing half of
   * `skill.tools[]` reference integrity under ADR-0109, so while these five
   * were absent a skill naming any of them was reported as a FICTIONAL tool —
   * the precise failure the registry exists to end. The pin lives here, not
   * beside the constant: "refused" and "accepted" are this rule's verdicts,
   * and the list's own file can only pin its shape.
   */
  it('resolves the five service-ai-studio tools the registry was missing (#16512)', () => {
    const five = ['test_flow', 'toggle_flow', 'get_authoring_rules', 'load_tools', 'open_record'];
    expect(validateAiToolReferences({ skills: [{ name: 's', tools: five }] })).toEqual([]);

    // The control, without which this pin cannot fail: a sixth name shaped
    // exactly like the five and registered by nobody is STILL reported. A
    // universe widened until everything resolves would pass the assertion
    // above and fail this one.
    const control = validateAiToolReferences({
      skills: [{ name: 's', tools: [...five, 'archive_flow'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[5]');
    expect(control[0].message).toContain('archive_flow');
  });

  /**
   * [#27002] The two `service-ai` package-doc tools cloud#3335 adds to the
   * `ask` agent (`search_package_docs`, `read_package_doc`): the same widening
   * #16512 made for five `service-ai-studio` tools, so a skill naming either
   * resolves instead of being reported as a fictional tool.
   */
  it('resolves the two service-ai package-doc tools (#27002)', () => {
    const two = ['search_package_docs', 'read_package_doc'];
    expect(validateAiToolReferences({ skills: [{ name: 's', tools: two }] })).toEqual([]);

    // The control: a third name shaped like the two and registered by nobody
    // is still reported, so this pin fails on a universe widened too far.
    const control = validateAiToolReferences({
      skills: [{ name: 's', tools: [...two, 'list_package_docs'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[2]');
    expect(control[0].message).toContain('list_package_docs');
  });

  /**
   * [#34948] The MCP door's file pair. `@objectstack/mcp` registers `read_file`
   * and `create_upload_link` and offers a skill bound to them over MCP, but no
   * cloud package registers either, so they are not in the cloud registry: the
   * rule reads them from the door's list (`MCP_FILE_TOOL_NAMES`, now a part of
   * `MCP_DOOR_TOOL_NAMES`). While it did not, a skill bound to the tools it
   * uses failed `os lint --strict`.
   */
  it('resolves the MCP door\'s file tools, read_file and create_upload_link (#34948)', () => {
    const two = ['read_file', 'create_upload_link'];
    expect(validateAiToolReferences({ skills: [{ name: 'receipts', tools: two }] })).toEqual([]);
    // The lists the door's conformance tests hold equal to what it registers:
    // the file pair, inside the door's whole set, which the rule reads.
    expect([...MCP_FILE_TOOL_NAMES].sort()).toEqual([...two].sort());
    expect(MCP_DOOR_TOOL_NAMES).toEqual(expect.arrayContaining(two));

    // The control: a third name shaped like the two and registered by nobody
    // is still reported, so this pin fails on a universe widened too far.
    const control = validateAiToolReferences({
      skills: [{ name: 'receipts', tools: [...two, 'upload_file'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[2]');
    expect(control[0].message).toContain('upload_file');
  });

  /**
   * [#34948] The pair resolves only for a skill offered over MCP. No cloud
   * package registers either tool, so a skill its owner keeps out of MCP
   * (`mcpPrompt: false`) runs only in the in-product agents, which drop both
   * names: the rule must keep reporting them there, as it did before the pair
   * joined its universe.
   */
  it('still reports the MCP file tools on a skill kept out of MCP (mcpPrompt: false) (#34948)', () => {
    const findings = validateAiToolReferences({
      skills: [{ name: 'receipts', mcpPrompt: false, tools: ['read_file'] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('skills[0].tools[0]');
    expect(findings[0].message).toContain('"read_file"');
    // [#35036] The verdict says why: the name resolves over MCP only.
    expect(findings[0].message).toContain('resolves only for a skill offered over MCP');
    // The same skill with the key absent, or `true`, is offered over MCP and
    // resolves: the verdict follows `mcpPrompt` and nothing else.
    expect(validateAiToolReferences({ skills: [{ name: 'receipts', tools: ['read_file'] }] })).toEqual([]);
    expect(
      validateAiToolReferences({ skills: [{ name: 'receipts', mcpPrompt: true, tools: ['read_file'] }] }),
    ).toEqual([]);
  });

  /**
   * [#35036] Every other tool the MCP door registers. The door serves the
   * record, action, federation and dataset tools as well as the file pair, and
   * a skill offered over MCP is offered where they are listed, but the rule
   * read only the file pair: a skill bound to `run_action` or
   * `aggregate_records` failed `os lint --strict` for naming a served tool.
   * The rule reads `MCP_DOOR_TOOL_NAMES`, which `@objectstack/mcp` holds equal
   * to what the door registers.
   */
  it('resolves every tool the MCP door registers for a skill offered over MCP (#35036)', () => {
    const eight = [
      'aggregate_records', 'delete_record', 'delete_records', 'list_actions',
      'run_action', 'resume_run', 'list_remote_tables', 'import_object',
    ];
    // None of the eight is a cloud registration: each resolved from nowhere before.
    for (const name of eight) expect(PLATFORM_PROVIDED_TOOL_NAMES.has(name), name).toBe(false);
    expect(validateAiToolReferences({ skills: [{ name: 'ops', tools: eight }] })).toEqual([]);
    expect(validateAiToolReferences({ skills: [{ name: 'ops', tools: [...MCP_DOOR_TOOL_NAMES] }] })).toEqual([]);

    // The control: a name shaped like the door's and registered by nobody is
    // still reported, so this pin fails on a universe widened too far.
    const control = validateAiToolReferences({ skills: [{ name: 'ops', tools: [...eight, 'run_actions'] }] });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[8]');
    expect(control[0].message).toContain('"run_actions" resolves to no stack, platform or materialised action tool');
  });

  /**
   * [#35036] On a skill its owner keeps out of MCP (`mcpPrompt: false`), a
   * name only the door serves is still reported, since the in-product agents
   * the skill runs in have no such tool, and the verdict says the name
   * resolves over MCP only instead of calling it fictional. A door name a
   * cloud package registers too resolves there as before.
   */
  it('reports a door-only name on a mcpPrompt: false skill with a verdict that says it resolves over MCP only (#35036)', () => {
    const findings = validateAiToolReferences({
      skills: [{
        name: 'ops',
        mcpPrompt: false,
        tools: ['get_record', 'run_action', 'resume_run', 'nope_tool'],
      }],
    });
    expect(findings.map((f) => f.path)).toEqual(['skills[0].tools[1]', 'skills[0].tools[2]', 'skills[0].tools[3]']);
    expect(findings[0].message).toBe(
      'Tool "run_action" resolves only for a skill offered over MCP, and this skill sets `mcpPrompt: false`, '
        + 'so the in-product agents it runs in have no such tool',
    );
    expect(findings[0].hint).toBe(
      'Drop `mcpPrompt: false` if the skill is written for MCP clients, or remove "run_action" and the '
        + 'instructions that mention it',
    );
    expect(findings[1].message).toMatch(/^Tool "resume_run" resolves only for a skill offered over MCP/);
    // The control: a name nobody registers keeps the fictional-name verdict.
    expect(findings[2].message).toContain('"nope_tool" resolves to no stack, platform or materialised action tool');
  });

  /**
   * [ADR-0160 D4] `get_record_context` is served by the MCP door and
   * registered by cloud `service-ai` for the in-app assistant, so a skill kept
   * out of MCP (`mcpPrompt: false`) that reads a pack resolves it. Before the
   * cloud registration joined the registry, the rule reported it as an
   * MCP-only name (ADR-0160's implementation split note).
   */
  it('resolves get_record_context on a mcpPrompt: false skill, as on one MCP projects (ADR-0160 D4)', () => {
    for (const mcpPrompt of [false, true, undefined]) {
      const findings = validateAiToolReferences({
        skills: [{
          name: 'account_brief',
          ...(mcpPrompt === undefined ? {} : { mcpPrompt }),
          tools: ['get_record_context', 'get_record_contexts'],
        }],
      });
      // The control: a neighbour spelling nobody registers is still reported.
      expect(findings.map((f) => f.path), String(mcpPrompt)).toEqual(['skills[0].tools[1]']);
    }
  });

  /**
   * The chat's confirmed record write (cloud#3565; it replaced cloud#3383's
   * `draft_record`): a skill naming `create_record` / `update_record` resolves;
   * a near name nobody registers does not, and neither does the retired name.
   */
  /**
   * The `ask` product's data tools the MCP door does not register. A skill
   * offered over MCP with `instructions` that binds one is withheld from
   * every MCP `prompts/list` (`skillBindingServed`, `@objectstack/mcp`), so
   * the rule names the tool, though the name resolves.
   */
  it('names an ask tool no MCP connection serves, on a skill MCP would project, as the reason it is withheld', () => {
    const askOnly = (PLATFORM_TOOLS_BY_PACKAGE['service-ai'] ?? []).filter((n) => !MCP_DOOR_TOOL_NAMES.includes(n));
    expect(askOnly.sort()).toEqual(['aggregate_data', 'query_data', 'search_conversation', 'visualize_data']);
    const playbook = { name: 'policy_inquiry', instructions: 'Answer from the policy clauses.' };
    const findings = validateAiToolReferences({
      skills: [{ ...playbook, tools: ['query_records', 'aggregate_data', 'search_knowledge'] }],
    });
    expect(findings.map((f) => f.path)).toEqual(['skills[0].tools[1]']);
    expect(findings[0].message).toContain('"aggregate_data" is served by the in-product agents but by no MCP connection');
    expect(findings[0].hint).toContain('`mcpPrompt: false`');

    // The controls: MCP projects none of these skills, so none loses a prompt.
    for (const skill of [
      { ...playbook, mcpPrompt: false, tools: ['aggregate_data'] },
      { name: 'no_playbook', tools: ['aggregate_data'] },
      { ...playbook, instructions: '   ', tools: ['aggregate_data'] },
      { ...playbook, active: false, tools: ['aggregate_data'] },
    ]) {
      expect(validateAiToolReferences({ skills: [skill] }), JSON.stringify(skill)).toEqual([]);
    }
    // The door serves `search_knowledge` and the build product's tools may be
    // a host's authoring family, so neither costs a projected skill its prompt.
    expect(validateAiToolReferences({ skills: [{ ...playbook, tools: ['search_knowledge', 'verify_build'] }] })).toEqual([]);
  });

  it('a tool marked in optionalTools gets no withheld verdict, and a name that exists nowhere is still reported', () => {
    const playbook = { name: 'policy_inquiry', instructions: 'Answer from the policy clauses.' };
    const tools = ['query_records', 'aggregate_data', 'visualize_data', 'forecast_revenue'];
    const paths = (skill: Record<string, unknown>) =>
      validateAiToolReferences({ skills: [{ ...playbook, ...skill }] }).map((f) => [f.rule, f.path]);

    expect(paths({ tools, optionalTools: ['aggregate_data', 'forecast_revenue'] })).toEqual([
      ['ai-skill-tool-unresolved', 'skills[0].tools[2]'],
      ['ai-skill-tool-unresolved', 'skills[0].tools[3]'],
    ]);
    const [nowhere] = validateAiToolReferences({
      skills: [{ ...playbook, tools: ['forecast_revenue'], optionalTools: ['forecast_revenue'] }],
    });
    expect(nowhere.message).toContain('"forecast_revenue" resolves to no stack, platform or materialised action tool');
    // The mark decides only the MCP offer: a door-only tool on a skill kept
    // out of MCP is still one its agents do not have.
    expect(paths({ tools: ['run_action'], optionalTools: ['run_action'], mcpPrompt: false })).toHaveLength(1);
    // A mark that names no entry of `tools` excuses nothing.
    expect(paths({ tools: ['aggregate_data'], optionalTools: ['aggregate_*'] })).toHaveLength(1);
  });

  it('the withheld verdict offers the mark as a fix', () => {
    const [finding] = validateAiToolReferences({
      skills: [{ name: 'policy_inquiry', instructions: 'Answer.', tools: ['search_conversation'] }],
    });
    expect(finding.hint).toContain('add "search_conversation" to `optionalTools`');
    expect(finding.hint.length).toBeLessThanOrEqual(200);
  });

  it('resolves the service-ai-studio record-write pair', () => {
    expect(
      validateAiToolReferences({ skills: [{ name: 's', tools: ['create_record', 'update_record'] }] }),
    ).toEqual([]);

    const control = validateAiToolReferences({
      skills: [{ name: 's', tools: ['create_record', 'create_records', 'draft_record'] }],
    });
    expect(control).toHaveLength(2);
    expect(control[0].path).toBe('skills[0].tools[1]');
    expect(control[0].message).toContain('create_records');
    expect(control[1].path).toBe('skills[0].tools[2]');
    expect(control[1].message).toContain('draft_record');
  });

  /**
   * The build agent's package removal (cloud#3656), which only stages the
   * removal of a package built in the environment: a skill naming
   * `delete_package` resolves; a near name nobody registers does not.
   */
  it('resolves the service-ai-studio package removal', () => {
    expect(validateAiToolReferences({ skills: [{ name: 's', tools: ['delete_package'] }] })).toEqual([]);

    // The control: the plural registered by nobody is still reported, so this
    // pin fails on a universe widened too far.
    const control = validateAiToolReferences({
      skills: [{ name: 's', tools: ['delete_package', 'delete_packages'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[1]');
    expect(control[0].message).toContain('delete_packages');
  });

  /**
   * The build agent's read-only flow-run reader: a skill naming
   * `list_flow_runs` resolves; a near name nobody registers does not.
   */
  it('resolves the service-ai-studio flow-run reader', () => {
    expect(validateAiToolReferences({ skills: [{ name: 's', tools: ['list_flow_runs'] }] })).toEqual([]);

    // The control: a fictional neighbour registered by nobody is still
    // reported, so this pin fails on a universe widened too far.
    const control = validateAiToolReferences({
      skills: [{ name: 's', tools: ['list_flow_runs', 'retry_flow_run'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[1]');
    expect(control[0].message).toContain('retry_flow_run');
  });

  it('reports stable paths and tolerates junk shapes', () => {
    const stack = {
      skills: [{ name: 's', tools: ['query_records', 'nope_tool'] }],
    };
    const findings = validateAiToolReferences(stack);
    expect(findings.map((f) => f.path)).toEqual(['skills[0].tools[1]']);

    expect(validateAiToolReferences({})).toEqual([]);
    expect(validateAiToolReferences({ skills: 'nope', tools: 42 } as never)).toEqual([]);
    expect(
      validateAiToolReferences({ skills: [null, { tools: [7, null, 'query_records'] }] } as never),
    ).toEqual([]);
  });

  /**
   * [#15444] The declarative `operation: 'update'` action materialises a tool.
   *
   * `materialisesAsTool` mirrors the runtime's headless-invocability door, and
   * that door learned `operation` before `type` in #15079 — the declarative
   * single-record field write (#14092) is invokable with NEITHER a `target`
   * nor a `body`, because `ActionSchema` refuses both beside
   * `operation: 'update'` and the platform action route performs the write.
   * While this mirror still read `type` only, its `script` arm answered
   * `false`: `action_mark_done` was reported as a fictional tool reference and
   * the action was offered in the near-miss hint as one that never
   * materialises — for metadata the runtime lists and runs.
   */
  it('materialises a tool for a declarative `operation: \'update\'` action (no target, no body)', () => {
    const markDone = {
      name: 'mark_done',
      operation: 'update',
      patch: { status: 'done' },
      ai: { exposed: true, description: 'Mark the current task done.' },
    };
    const stack = {
      objects: [{ name: 'todo_task', actions: [markDone] }],
      skills: [{ name: 's', tools: ['action_mark_done'] }],
    };
    expect(validateAiToolReferences(stack)).toEqual([]);

    // Positive control, same rule and same shape: an AI-exposed `script`
    // action with no `operation` and nothing to dispatch on still does NOT
    // materialise, so a reference to it is still reported. Without this a
    // predicate hard-wired to `true` would pass the assertion above.
    const wiredToNothing = { ...markDone, operation: undefined, patch: undefined };
    const control = validateAiToolReferences({
      objects: [{ name: 'todo_task', actions: [wiredToNothing] }],
      skills: [{ name: 's', tools: ['action_mark_done'] }],
    });
    expect(control).toHaveLength(1);
    expect(control[0].path).toBe('skills[0].tools[0]');
  });
});

// [#31531] An object-bound action's tool is `action_<object>__<action>`
// (spec's `actionToolName`, the cloud runtime's spelling); the legacy
// `action_<action>` still resolves because the cloud runtime still resolves it.
describe('ai-skill-answers-from-unknown', () => {
  const objects = [{ name: 'acme_handbook', fields: { title: { type: 'text' }, body: { type: 'markdown' } } }];
  const run = (answersFrom: unknown) => validateAiToolReferences({
    objects, skills: [{ name: 'handbook_qa', tools: ['search_knowledge'], answersFrom }],
  }).filter((f) => f.rule === AI_SKILL_ANSWERS_FROM_UNKNOWN);

  it('is silent when every object and field exists', () => {
    expect(run([{ object: 'acme_handbook', fields: ['body'] }])).toEqual([]);
    expect(run(undefined)).toEqual([]);
  });

  it('reports an object or a field the stack does not define', () => {
    expect(run([{ object: 'acme_handbok', fields: ['body'] }])).toMatchObject([
      { severity: 'warning', path: 'skills[0].answersFrom[0].object', message: expect.stringContaining('acme_handbook') },
    ]);
    expect(run([{ object: 'acme_handbook', fields: ['body', 'text'] }])).toMatchObject([
      { path: 'skills[0].answersFrom[0].fields[1]' },
    ]);
  });
});

describe('[#31531] the qualified action tool name — ai-skill-tool-unresolved', () => {
  const exposedOn = (name: string) => ({
    name,
    label: name,
    type: 'script',
    target: name,
    ai: { exposed: true, description: 'A sufficiently long LLM-facing description of the action.' },
  });
  const crm = (tools: string[]) => ({
    objects: [
      { name: 'crm_lead', actions: [exposedOn('convert_lead')] },
      { name: 'crm_account', actions: [] },
    ],
    skills: [{ name: 's', tools }],
  });

  it('resolves a qualified claim on an action written on its object', () => {
    expect(validateAiToolReferences(crm(['action_crm_lead__convert_lead']))).toEqual([]);
  });

  it('resolves a qualified claim on a top-level action bound by `objectName`', () => {
    const stack = {
      actions: [{ ...exposedOn('convert_lead'), objectName: 'crm_lead' }],
      skills: [{ name: 's', tools: ['action_crm_lead__convert_lead', 'action_convert_lead'] }],
    };
    expect(validateAiToolReferences(stack)).toEqual([]);
  });

  it('resolves a shortened qualified claim past 64 characters', () => {
    const stack = {
      objects: [
        {
          name: 'crm_knowledge_article_publish_timestamps',
          actions: [exposedOn('recompute_publication_window_for_region')],
        },
      ],
      skills: [{ name: 's', tools: ['action_crm_knowledge_article_publish_timestamps__recomp_d455a5f0'] }],
    };
    expect(validateAiToolReferences(stack)).toEqual([]);
  });

  it('still resolves the legacy action_<action> claim on an object-bound action', () => {
    expect(validateAiToolReferences(crm(['action_convert_lead']))).toEqual([]);
  });

  it('reports a qualified claim naming the action on the wrong object', () => {
    const findings = validateAiToolReferences(crm(['action_crm_account__convert_lead']));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(AI_SKILL_TOOL_UNRESOLVED);
    expect(findings[0].path).toBe('skills[0].tools[0]');
    expect(findings[0].message).toContain('"action_crm_account__convert_lead"');
    // Not the unexposed arm: the action exists, but on another object.
    expect(findings[0].message).not.toContain('names action');
  });

  it('CONTROL: a top-level action keeps action_<action>, and grows no qualified name', () => {
    const stack = (tools: string[]) => ({ actions: [exposedOn('send_invoice')], skills: [{ name: 's', tools }] });
    expect(validateAiToolReferences(stack(['action_send_invoice']))).toEqual([]);
    const global = validateAiToolReferences(stack(['action_global__send_invoice']));
    expect(global).toHaveLength(1);
    expect(global[0].rule).toBe(AI_SKILL_TOOL_UNRESOLVED);
  });

  it('keeps the fix line of an unresolved 64-character qualified claim within 200 characters', () => {
    // A 64-character claim is a normal input under the qualified spelling
    // (AI_TOOL_NAME_MAX_LENGTH); the fix line must not grow with it.
    const claim = `action_crm_${'q'.repeat(43)}__close_it`;
    expect(claim).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    const findings = validateAiToolReferences(crm([claim]));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(AI_SKILL_TOOL_UNRESOLVED);
    expect(findings[0].message).toContain(`"${claim}"`);
    expect(findings[0].hint.length, findings[0].hint).toBeLessThanOrEqual(200);
  });

  it('keeps a 64-character claim\'s verdict with a 64-character suggestion within 200 characters, naming both', () => {
    // The measured pair: one hex digit from the real shortened tool name.
    const real = 'action_crm_knowledge_article_publish_timestamps__recomp_d455a5f0';
    const claim = 'action_crm_knowledge_article_publish_timestamps__recomp_d455a5f1';
    expect(claim).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    expect(real).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    const findings = validateAiToolReferences({
      objects: [
        {
          name: 'crm_knowledge_article_publish_timestamps',
          actions: [exposedOn('recompute_publication_window_for_region')],
        },
      ],
      skills: [{ name: 's', tools: [claim] }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(AI_SKILL_TOOL_UNRESOLVED);
    expect(findings[0].message).toContain(`"${claim}"`);
    expect(findings[0].message).toContain(`"${real}"`);
    expect(findings[0].message.length, findings[0].message).toBeLessThanOrEqual(200);
  });

  it('keeps the unexposed-action verdict within 200 characters for a 64-character qualified claim, naming both', () => {
    const unexposedOn = (name: string) => ({ name, label: name, type: 'script', target: name });
    const cases: Array<[object: string, action: string, claim: string]> = [
      // 64 characters, unshortened.
      [
        'crm_knowledge_article',
        'publish_to_portal_and_notify_owner',
        'action_crm_knowledge_article__publish_to_portal_and_notify_owner',
      ],
      // An ordinary qualified name whose full sentence is 201 characters.
      ['crm_knowledge_article', 'publish_to_portal', 'action_crm_knowledge_article__publish_to_portal'],
      // The card's shortened 64-character vector.
      [
        'crm_knowledge_article_publish_timestamps',
        'recompute_publication_window_for_region',
        'action_crm_knowledge_article_publish_timestamps__recomp_d455a5f0',
      ],
    ];
    expect(cases[0][2]).toHaveLength(AI_TOOL_NAME_MAX_LENGTH);
    for (const [object, action, claim] of cases) {
      const findings = validateAiToolReferences({
        objects: [{ name: object, actions: [unexposedOn(action)] }],
        skills: [{ name: 's', tools: [claim] }],
      });
      expect(findings, claim).toHaveLength(1);
      expect(findings[0].message, claim).toContain(`"${claim}"`);
      expect(findings[0].message, claim).toContain(`names action "${action}"`);
      expect(findings[0].message.length, findings[0].message).toBeLessThanOrEqual(200);
    }
  });

  it('names the unexposed action for a claim in either spelling', () => {
    const unexposed = { name: 'convert_lead', label: 'Convert', type: 'script', target: 'convert_lead' };
    for (const claim of ['action_crm_lead__convert_lead', 'action_convert_lead']) {
      const findings = validateAiToolReferences({
        objects: [{ name: 'crm_lead', actions: [unexposed] }],
        skills: [{ name: 's', tools: [claim] }],
      });
      expect(findings, claim).toHaveLength(1);
      expect(findings[0].message, claim).toContain('names action "convert_lead"');
    }
  });
});

describe('[#22161] one-line verdicts — ai-skill-tool-unresolved', () => {
  it('reads as one sentence per arm', () => {
    const unexposed = validateAiToolReferences({
      actions: [{ name: 'send_invoice', label: 'Send', type: 'script', target: 'send_invoice' }],
      skills: [{ name: 's', tools: ['action_send_invoice'] }],
    });
    expect(unexposed.map((f) => f.message)).toEqual([
      'Tool "action_send_invoice" names action "send_invoice", which does not become an AI tool (it needs '
        + '`ai.exposed` and a headless path), so the runtime drops the reference',
    ]);
    const fictional = validateAiToolReferences({ skills: [{ name: 's', tools: ['nope_tool'] }] });
    expect(fictional.map((f) => f.message)).toEqual([
      'Tool "nope_tool" resolves to no stack, platform or materialised action tool, so the runtime drops it '
        + 'and the agent cannot call it.',
    ]);
  });

  it('`os explain` carries what the verdict no longer says', () => {
    const entry = explainRule(AI_SKILL_TOOL_UNRESOLVED);
    expect(entry, 'no `os explain ai-skill-tool-unresolved` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    // The four sources, the wildcard, the opt-in and the headless paths are
    // each held to the rule by the cases above and the one below.
    for (const fact of [
      '`stack.tools`',
      '`PLATFORM_PROVIDED_TOOL_NAMES`',
      '`MCP_DOOR_TOOL_NAMES`',
      'only for a skill offered over MCP',
      'by a verdict that says the name resolves over MCP only',
      'name each action\'s tool with its qualified spelling, `action_<object>__<action>`',
      'rather than `run_action`',
      '`mcpPrompt: false`',
      '`stack.actions` or any object\'s `actions`',
      'trailing-wildcard',
      'refused at error as `ai-skill-tool-wildcard`',
      '`ai.exposed: true` with an `ai.description` (ADR-0011)',
      '`operation: \'update\'`',
      'a `script` action with a target or a body',
      'an `api` or `flow` action with a target',
      '`url`, `modal` or `form` action is UI-only',
      'advisory-first ratchet',
      'never at the runtime publish gate',
      'withheld from every `prompts/list`',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
  });

  it('each headless path the explanation names materialises a tool', () => {
    const description = 'A sufficiently long LLM-facing description of the action.';
    for (const action of [
      { name: 'a', type: 'script', target: 'a' },
      { name: 'a', type: 'script', body: 'return 1;' },
      { name: 'a', type: 'api', target: '/x' },
      { name: 'a', type: 'flow', target: 'f' },
    ]) {
      const stack = { actions: [{ ...action, ai: { exposed: true, description } }], skills: [{ name: 's', tools: ['action_a'] }] };
      expect(validateAiToolReferencesUnrecorded(stack), JSON.stringify(action)).toEqual([]);
    }
    // The control: the same action without its opt-in is reported.
    expect(validateAiToolReferencesUnrecorded({
      actions: [{ name: 'a', type: 'api', target: '/x' }],
      skills: [{ name: 's', tools: ['action_a'] }],
    })).toHaveLength(1);
  });

  it('every verdict the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === AI_SKILL_TOOL_UNRESOLVED);
    // The coverage control first: all four arms fired.
    expect(converted.some((f) => f.message.includes('resolves only for a skill offered over MCP'))).toBe(true);
    expect(converted.some((f) => f.message.includes('does not become an AI tool'))).toBe(true);
    expect(converted.some((f) => f.message.includes('resolves to no stack, platform or materialised action tool'))).toBe(true);
    expect(converted.some((f) => f.message.includes('is served by the in-product agents but by no MCP connection'))).toBe(true);
    for (const f of converted) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
    }
  });
});

describe('[#38951 ruling 2] one-line verdicts — ai-skill-tool-wildcard', () => {
  it('every wildcard verdict and fix the cases in this file fired is one error line of at most 200 characters', () => {
    const refused = fired.filter((f) => f.rule === AI_SKILL_TOOL_WILDCARD);
    // Coverage control: both fix arms fired.
    expect(refused.some((f) => f.hint.includes('each tool it stands for'))).toBe(true);
    expect(refused.some((f) => f.hint.includes('each tool the skill calls'))).toBe(true);
    for (const f of refused) {
      expect(f.severity).toBe('error');
      for (const line of [f.message, f.hint]) {
        expect(line).not.toContain('\n');
        expect(line.length, line).toBeLessThanOrEqual(200);
      }
    }
  });

  it('keeps a long wildcard over 64-character (shortened) matches within 200 characters', () => {
    const object = 'o'.repeat(20);
    const name = (i: number) => `${'n'.repeat(38)}_${i}`;
    const actions = [0, 1, 2].map((i) => ({
      name: name(i), label: 'x', type: 'flow', target: 'f',
      ai: { exposed: true, description: 'A sufficiently long LLM-facing description of the action.' },
    }));
    const ref = `action_${object}__${'n'.repeat(20)}*`;
    const findings = validateAiToolReferences({ objects: [{ name: object, actions }], skills: [{ name: 's', tools: [ref] }] });
    expect(findings.map((f) => f.rule)).toEqual([AI_SKILL_TOOL_WILDCARD]);
    expect(findings[0].message.length).toBeLessThanOrEqual(200);
    expect(findings[0].hint.length).toBeLessThanOrEqual(200);
    expect(findings[0].hint).toMatch(/, and \d+ more$/);
  });
});

// [#22161] Slice 12: the `fix:` line. One remedy line per arm; the design note
// on UI-only actions, the ADR-0109 default path, the family prefixes and the
// runtime-plugin exception are the explanation's.
describe('[#22161] one-line fixes — ai-skill-tool-unresolved', () => {
  it('every `fix:` line the cases in this file fired is one line of at most 200 characters', () => {
    const converted = fired.filter((f) => f.rule === AI_SKILL_TOOL_UNRESOLVED);
    // Coverage control: the MCP-only, opt-in and back-it arms all fired.
    expect(converted.some((f) => f.hint.startsWith('Drop `mcpPrompt: false`'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Opt "'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Back it'))).toBe(true);
    expect(converted.some((f) => f.hint.startsWith('Set `mcpPrompt: false`'))).toBe(true);
    for (const f of converted) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('`os explain ai-skill-tool-wildcard` says why the refusal holds and what the fix line lists', () => {
    const entry = explainRule(AI_SKILL_TOOL_WILDCARD);
    expect(entry, 'no `os explain ai-skill-tool-wildcard` entry').toBeDefined();
    const text = entry!.paragraphs.join('\n');
    // Each fact is held to the rule by the wildcard cases above.
    for (const fact of [
      'refused at error',
      'names each tool it grants one by one',
      'refused before it is resolved, whatever it matches',
      '`action_<object>__<action>`',
      'the old `action_<action>` spelling stands for the qualified name of each object-bound action',
      'and for itself too when that spelling is also a tool\'s own name',
      'a top-level action as `action_<name>`',
      'a platform tool by its registered name',
      'matches nothing',
      '`SkillSchema.tools` still parses',
    ]) {
      expect(text, `explanation names ${fact}`).toContain(fact);
    }
  });

  it('`os explain` names exactly the family prefixes the runtime materialises, and the moved text', () => {
    const text = explainRule(AI_SKILL_TOOL_UNRESOLVED)!.paragraphs.join('\n');
    expect(text).toContain(`Family prefixes materialised by the runtime: ${PLATFORM_TOOL_FAMILY_PREFIXES.join(', ')}.`);
    expect(text).toContain('the ADR-0109 default path');
    expect(text).toContain('at least 40 characters');
    expect(text).toContain('a runtime plugin outside the platform registry provides the name');
    // The ask tools the explanation names are exactly the ones the door lacks.
    const askOnly = (PLATFORM_TOOLS_BY_PACKAGE['service-ai'] ?? []).filter((n) => !MCP_DOOR_TOOL_NAMES.includes(n));
    expect(text).toContain(`(${askOnly.sort().map((n) => `\`${n}\``).join(', ')})`);
  });
});

describe('[ADR-0160 D8] a skill\'s context pack reference', () => {
  const policyPack = { name: 'policy_document', label: 'Policy document', object: 'policy' };
  const reviewPack = { name: 'policy_review', label: 'Policy review', object: 'policy' };
  const casePack = { name: 'case_brief', label: 'Case brief', object: 'case' };
  const skill = (extra: Record<string, unknown>) => ({
    name: 'policy_inquiry',
    label: 'Policy inquiry',
    instructions: 'Answer questions about one policy.',
    tools: ['get_record_context'],
    ...extra,
  });
  const contextFindings = (stack: Record<string, unknown>) =>
    validateAiToolReferences(stack).filter((f) => f.rule !== AI_SKILL_TOOL_UNRESOLVED && f.rule !== AI_SKILL_TOOL_WILDCARD);

  it('reports a context that names no pack the stack defines, located on the key', () => {
    const findings = contextFindings({ aiContexts: [policyPack], skills: [skill({ context: 'policy_documnt' })] });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[AI_SKILL_CONTEXT_UNKNOWN, 'warning', 'skills[0].context']]);
    expect(findings[0].message).toContain('"policy_documnt"');
    expect(findings[0].message).toContain('Did you mean "policy_document"?');
  });

  it('CONTROL — a context that names a pack the stack defines is clean, even beside a second pack on its object', () => {
    expect(contextFindings({ aiContexts: [policyPack, reviewPack], skills: [skill({ context: 'policy_document' })] })).toEqual([]);
  });

  it('a stack with no packs reports the reference as unknown', () => {
    expect(contextFindings({ skills: [skill({ context: 'policy_document' })] }).map((f) => f.rule)).toEqual([AI_SKILL_CONTEXT_UNKNOWN]);
  });

  it('advises a skill that binds get_record_context without context when an object has several packs (ADR-0160 D1, point 1)', () => {
    const findings = contextFindings({ aiContexts: [policyPack, casePack, reviewPack], skills: [skill({})] });
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([[AI_SKILL_CONTEXT_OMITTED, 'warning', 'skills[0]']]);
    expect(findings[0].message).toContain("object 'policy' has 2 packs (policy_document, policy_review)");
    expect(findings[0].message).not.toContain('case');
  });

  it('a wildcard that matches get_record_context is a binding for the advisory too, beside its own refusal', () => {
    const stack = { aiContexts: [policyPack, reviewPack], skills: [skill({ tools: ['get_*'] })] };
    expect(contextFindings(stack).map((f) => f.rule)).toEqual([AI_SKILL_CONTEXT_OMITTED]);
    expect(validateAiToolReferences(stack).map((f) => f.rule)).toContain(AI_SKILL_TOOL_WILDCARD);
  });

  it('CONTROL — no advisory when every object has one pack, or when the skill does not bind the tool', () => {
    expect(contextFindings({ aiContexts: [policyPack, casePack], skills: [skill({})] })).toEqual([]);
    expect(contextFindings({ aiContexts: [policyPack, reviewPack], skills: [skill({ tools: ['get_record'] })] })).toEqual([]);
  });

  describe('[ADR-0150 D3] a pack another package of the artifact ships, judged in the per-package pass', () => {
    // The stack the CLI's per-package pass hands a package (`packageBodyAsStack`):
    // the package's own body, its manifest, and the artifact's `packages[]`.
    const shipper = { id: 'com.acme.shipper', name: 'shipper', version: '1.0.0', aiContexts: [policyPack] };
    const reader = (extra: Record<string, unknown>) => ({
      id: 'com.acme.reader',
      name: 'reader',
      version: '1.0.0',
      skills: [skill({ context: 'policy_document' })],
      ...extra,
    });
    const asPackageStack = (body: Record<string, unknown>, others: Record<string, unknown>[] = [shipper]) => ({
      ...body,
      manifest: body,
      packages: [...others, body].map((manifest) => ({ manifest })),
    });
    const dependsOnShipper = { dependencies: { 'com.acme.shipper': '^1.0.0' } };

    it('a pack a declared dependency ships resolves: no warning', () => {
      expect(contextFindings(asPackageStack(reader(dependsOnShipper)))).toEqual([]);
    });

    it('CONTROL — the own-stack pack resolves: no warning', () => {
      expect(contextFindings(asPackageStack(reader({ aiContexts: [policyPack] }), []))).toEqual([]);
    });

    it('CONTROL — a pack no holder ships still warns, beside a declared dependency', () => {
      const body = reader({ ...dependsOnShipper, skills: [skill({ context: 'no_such_pack' })] });
      const findings = contextFindings(asPackageStack(body));
      expect(findings.map((f) => [f.rule, f.path])).toEqual([[AI_SKILL_CONTEXT_UNKNOWN, 'skills[0].context']]);
      expect(findings[0].message).toContain('"no_such_pack"');
    });

    it('CONTROL — a sibling package\'s pack outside the closure still warns, naming the holder and the remedy', () => {
      const findings = contextFindings(asPackageStack(reader({})));
      expect(findings.map((f) => [f.rule, f.path])).toEqual([[AI_SKILL_CONTEXT_UNKNOWN, 'skills[0].context']]);
      expect(findings[0].message).toContain('"com.acme.shipper"');
      expect(findings[0].hint).toContain('Declare a dependency');
    });

    it('two packages in the closure shipping the pack: warns, nothing picked', () => {
      const twin = { ...shipper, id: 'com.acme.twin', name: 'twin' };
      const body = reader({ dependencies: { 'com.acme.shipper': '^1.0.0', 'com.acme.twin': '^1.0.0' } });
      const findings = contextFindings(asPackageStack(body, [shipper, twin]));
      expect(findings.map((f) => f.rule)).toEqual([AI_SKILL_CONTEXT_UNKNOWN]);
      expect(findings[0].message).toContain('"com.acme.shipper"');
      expect(findings[0].message).toContain('"com.acme.twin"');
      // The `ambiguous-in-closure` arm itself: with neither package in the
      // closure the rule answers `outside-closure`, which names both holders too.
      expect(findings[0].message).toContain('more than one holder in reach');
      expect(findings[0].message).not.toContain('outside this package');
      expect(findings[0].hint).not.toContain('Declare a dependency');
    });

    it('a stack that names no package, two packages shipping the pack: the fix names no package of its own', () => {
      const twin = { ...shipper, id: 'com.acme.twin', name: 'twin' };
      const findings = contextFindings({
        skills: [skill({ context: 'policy_document' })],
        packages: [shipper, twin].map((manifest) => ({ manifest })),
      });
      expect(findings.map((f) => [f.rule, f.path])).toEqual([[AI_SKILL_CONTEXT_UNKNOWN, 'skills[0].context']]);
      expect(findings[0].message).toContain('"com.acme.shipper"');
      expect(findings[0].message).toContain('"com.acme.twin"');
      expect(findings[0].message).toContain('more than one holder in reach');
      for (const line of [findings[0].message, findings[0].hint]) {
        expect(line).not.toContain('this package');
        expect(line).not.toContain('\n');
        expect(line.length, line).toBeLessThanOrEqual(200);
      }
    });

    it('CONTROL — a stack with a package, two holders in its closure: the fix names that package', () => {
      const twin = { ...shipper, id: 'com.acme.twin', name: 'twin' };
      const body = reader({ dependencies: { 'com.acme.shipper': '^1.0.0', 'com.acme.twin': '^1.0.0' } });
      const findings = contextFindings(asPackageStack(body, [shipper, twin]));
      expect(findings).toHaveLength(1);
      expect(findings[0].hint).toContain('this package');
    });

    it('each refusal verdict and fix is one line of at most 200 characters', () => {
      const twin = { ...shipper, id: 'com.acme.twin', name: 'twin' };
      const findings = [
        ...contextFindings(asPackageStack(reader({}))),
        ...contextFindings(asPackageStack(reader({ dependencies: { 'com.acme.shipper': '^1.0.0', 'com.acme.twin': '^1.0.0' } }), [shipper, twin])),
      ];
      expect(findings).toHaveLength(2);
      for (const f of findings) {
        for (const line of [f.message, f.hint]) {
          expect(line).not.toContain('\n');
          expect(line.length, line).toBeLessThanOrEqual(200);
        }
      }
    });
  });

  it('each verdict and fix is one line of at most 200 characters', () => {
    const findings = contextFindings({
      aiContexts: [policyPack, reviewPack],
      skills: [skill({ context: 'policy_documnt' }), skill({ name: 'other' })],
    });
    expect(findings.map((f) => f.rule).sort()).toEqual([AI_SKILL_CONTEXT_OMITTED, AI_SKILL_CONTEXT_UNKNOWN]);
    for (const f of findings) {
      for (const line of [f.message, f.hint]) {
        expect(line).not.toContain('\n');
        expect(line.length, line).toBeLessThanOrEqual(200);
      }
    }
  });
});
