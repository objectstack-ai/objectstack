// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateAiAgentAuthoring as validateAiAgentAuthoringUnrecorded,
  validateAgentDeclarations as validateAgentDeclarationsUnrecorded,
  customerAgentBoundViolations,
  AGENT_AUTHORING_WITHDRAWN,
  DEFAULT_AGENT_OUTSIDE_ROSTER,
  DEFAULT_AGENT_LEGACY_ALIAS,
} from './validate-ai-agent-authoring.js';
import { explainRule } from './rule-explanations.js';
import { agentSkillCallerScope, agentSkillHoldersFromRows, resolveAgentSkillNames } from '@objectstack/metadata-core';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';

// [#22161] Each finding is one verdict sentence; the reasoning it used to carry
// is the id's `os explain` entry. Every call below records what it fired, and
// the last cases in this file hold each recorded verdict to one line of at most
// 200 characters — every firing variant this suite exercises, not a chosen few.
// Run the whole file: those cases read what the cases above fired.
const fired: Array<{ rule: string; path: string; message: string; hint: string }> = [];
const validateAiAgentAuthoring: typeof validateAiAgentAuthoringUnrecorded = (...args) => {
  const findings = validateAiAgentAuthoringUnrecorded(...args);
  fired.push(...findings);
  return findings;
};
const validateAgentDeclarations: typeof validateAgentDeclarationsUnrecorded = (...args) => {
  const findings = validateAgentDeclarationsUnrecorded(...args);
  fired.push(...findings);
  return findings;
};

describe('[ADR-0164 point 1] the declaration limb — a customer agent within its bounds', () => {
  it('is silent for a stack with no agents, and for an agent within the bounds', () => {
    expect(validateAgentDeclarations({ skills: [{ name: 's', tools: [] }] })).toEqual([]);
    expect(validateAgentDeclarations({ agents: [] })).toEqual([]);
    expect(validateAgentDeclarations({})).toEqual([]);
    // The card's example: a fixed instruction over a record, `ask` skills only.
    expect(
      validateAgentDeclarations({
        skills: [{ name: 'triage_rules', surface: 'ask' }, { name: 'shared_kb', surface: 'both' }],
        agents: [{ name: 'ticket_triage', surface: 'ask', skills: ['triage_rules', 'shared_kb', 'schema_reader'] }],
      }),
    ).toEqual([]);
  });

  it('no longer warns on every declared agent (the #6041 / #14461 warning tier is overturned for this limb)', () => {
    expect(validateAgentDeclarations({ agents: [{ name: 'sales_copilot', skills: ['live_data'] }] })).toEqual([]);
    // …and the value limb no longer reads `agents` at all.
    expect(validateAiAgentAuthoring({ agents: [{ name: 'sales_copilot' }] })).toEqual([]);
  });

  it('refuses each bound at `error`, one finding per bound, pathed at the key', () => {
    const findings = validateAgentDeclarations({
      skills: [{ name: 'designer', surface: 'build' }],
      agents: [{
        name: 'build',
        surface: 'build',
        skills: ['designer'],
      }],
    });
    expect(findings.map((f) => [f.severity, f.rule, f.path])).toEqual([
      ['error', AGENT_AUTHORING_WITHDRAWN, 'agents[0].name'],
      ['error', AGENT_AUTHORING_WITHDRAWN, 'agents[0].surface'],
      ['error', AGENT_AUTHORING_WITHDRAWN, 'agents[0].skills[0]'],
    ]);
    for (const f of findings) expect(f.where).toBe('agent "build"');
  });

  it('reserves all four platform names, the retired aliases included', () => {
    for (const name of ['ask', 'build', 'data_chat', 'metadata_assistant']) {
      const findings = validateAgentDeclarations({ agents: [{ name }] });
      expect(findings, name).toHaveLength(1);
      expect(findings[0]!.path).toBe('agents[0].name');
      expect(findings[0]!.message).toContain('platform agent name');
    }
  });

  it('does not judge `access` or `permissions`: the retired keys are the strict parse\'s, one prescription each (#40906)', () => {
    // The tombstones on `AgentSchema` refuse both keys before this rule reads
    // the agent, and an older package's agent is converted (the keys deleted)
    // before it registers; this rule adds no second refusal of its own.
    expect(validateAgentDeclarations({ agents: [{ name: 'a', access: ['hr_team'], permissions: ['hr_reader'] }] })).toEqual([]);
    expect(customerAgentBoundViolations({ name: 'a', access: [], permissions: [] }, { skills: [], complete: true })).toEqual([]);
  });

  it("a build judges only the skills the stack declares: an unknown name may be the platform's", () => {
    expect(validateAgentDeclarations({ agents: [{ name: 'a', skills: ['nowhere'] }] })).toEqual([]);
  });

  it('a runtime door with a complete catalog refuses a skill that does not exist', () => {
    const agentSkills = { skills: [{ name: 'triage_rules' }], complete: true };
    const findings = validateAgentDeclarations(
      { agents: [{ name: 'a', skills: ['triage_rules', 'nowhere'] }] },
      { agentSkills },
    );
    expect(findings.map((f) => f.path)).toEqual(['agents[0].skills[1]']);
    expect(findings[0]!.message).toContain('"nowhere" does not exist');
    // An incomplete catalog (a host that could not list) states nothing about absence.
    expect(
      validateAgentDeclarations({ agents: [{ name: 'a', skills: ['nowhere'] }] }, {
        agentSkills: { skills: [], complete: false },
      }),
    ).toEqual([]);
  });

  it("an absent skill surface is `ask`, as the runtime reads it", () => {
    expect(
      validateAgentDeclarations({ skills: [{ name: 'plain' }], agents: [{ name: 'a', skills: ['plain'] }] }),
    ).toEqual([]);
  });

  it("does not judge a platform package's stack (manifest scope `system` / `cloud`)", () => {
    const bad = { name: 'build', surface: 'build', skills: ['designer'] };
    for (const scope of ['system', 'cloud']) {
      expect(validateAgentDeclarations({ manifest: { id: 'com.objectstack.ai', scope }, agents: [bad] }), scope)
        .toEqual([]);
    }
    // A customer package's manifest — `project`, or no scope at all — is judged.
    for (const manifest of [{ id: 'com.acme.crm', scope: 'project' }, { id: 'com.acme.crm' }]) {
      expect(validateAgentDeclarations({ manifest, skills: [{ name: 'designer', surface: 'build' }], agents: [bad] })).toHaveLength(3);
    }
  });

  it('[ADR-0165 D1] refuses a `trigger` on an agent with no `writeBack`, and accepts one with it', () => {
    const trigger = { on: 'create', condition: "record.status == 'open'" };
    const findings = validateAgentDeclarations({ agents: [{ name: 'ticket_triage', trigger }] });
    expect(findings.map((f) => [f.severity, f.rule, f.path])).toEqual([
      ['error', AGENT_AUTHORING_WITHDRAWN, 'agents[0].trigger'],
    ]);
    expect(findings[0]!.message).toContain('`trigger` needs a `writeBack` target');
    expect(
      validateAgentDeclarations({
        agents: [{ name: 'ticket_triage', trigger, writeBack: { object: 'ticket', field: 'summary' } }],
      }),
    ).toEqual([]);
    // A `writeBack` alone is not judged here (its target is `validateAgentWriteBack`'s).
    expect(validateAgentDeclarations({ agents: [{ name: 'a', writeBack: { object: 'ticket', field: 'summary' } }] })).toEqual([]);
    // The shared predicate answers the same, for the install door.
    expect(customerAgentBoundViolations({ name: 'a', trigger }, { skills: [], complete: true }).map((v) => v.key))
      .toEqual(['trigger']);
  });

  it('[ADR-0032 1a, ADR-0165 D1] refuses a `trigger.condition` that is not a valid CEL predicate, in either evaluated-slot shape', () => {
    const writeBack = { object: 'ticket', field: 'summary' };
    const at = (condition: unknown) =>
      customerAgentBoundViolations({ name: 'a', writeBack, trigger: { on: 'update', condition } }, { skills: [], complete: true });
    // A broken parse, the template-brace trap, and an envelope of another dialect: each refused at the condition.
    for (const condition of ['record.status ==', "{record.status} == 'open'", { dialect: 'cel', source: 'record.status ==' }, { dialect: 'template', source: 'x' }]) {
      const v = at(condition);
      expect(v.map((x) => x.key), JSON.stringify(condition)).toEqual(['trigger.condition']);
      expect(v[0]!.message).toContain('`trigger.condition` is not a valid CEL predicate');
    }
    // The control: a valid predicate, bare or as an envelope, is within the bounds.
    expect(at("record.status == 'open' && (previous == null || previous.status != 'open')")).toEqual([]);
    expect(at({ dialect: 'cel', source: "record.status == 'open'" })).toEqual([]);
  });

  it('reports every agent with stable paths and tolerates junk shapes', () => {
    const stack = { agents: [{ name: 'a', surface: 'build' }, { name: 'b' }, { name: 'ask' }] };
    expect(validateAgentDeclarations(stack).map((f) => f.path)).toEqual(['agents[0].surface', 'agents[2].name']);
    expect(validateAgentDeclarations({ agents: 'nope' } as never)).toEqual([]);
    expect(validateAgentDeclarations({ agents: [null, 7] } as never)).toEqual([]);
    expect(validateAgentDeclarations({ agents: [{ skills: 'nope' }] } as never)).toEqual([]);
    expect(customerAgentBoundViolations(null, { skills: [], complete: true })).toEqual([]);
  });
});

describe('validate-ai-agent-authoring — the value limb', () => {
  describe('app.defaultAgent value (issue #6041)', () => {
    it('flags a defaultAgent value outside the platform agent roster', () => {
      // The #5985 corpus shape: a plausible-looking custom agent name pinned
      // directly on the app, never caught by the schema (any snake_case string
      // parses) or by the array-scanning limb above (this app declares no
      // `agents` at all).
      const stack = {
        apps: [{ name: 'crm', defaultAgent: 'sales_copilot' }],
      };
      const findings = validateAiAgentAuthoring(stack);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        severity: 'warning',
        rule: DEFAULT_AGENT_OUTSIDE_ROSTER,
        where: 'app "crm".defaultAgent',
        path: 'apps[0].defaultAgent',
      });
      // Names the offending value.
      expect(findings[0].message).toContain('"sales_copilot"');
      // Names the allowed set — the CANONICAL two only (#14461). The legacy
      // aliases must not appear here: this string is the prescription, and
      // offering `metadata_assistant` as a thing to write is the very defect
      // #14461 closed.
      expect(findings[0].message).toContain('ask');
      expect(findings[0].message).toContain('build');
      expect(findings[0].message).not.toContain('data_chat');
      expect(findings[0].message).not.toContain('metadata_assistant');
      expect(findings[0].hint).toContain('ask');
      expect(findings[0].hint).toContain('build');
      expect(findings[0].hint).not.toContain('metadata_assistant');
    });

    it('passes the canonical platform agent names', () => {
      for (const defaultAgent of ['ask', 'build']) {
        const stack = { apps: [{ name: 'app', defaultAgent }] };
        expect(validateAiAgentAuthoring(stack), defaultAgent).toEqual([]);
      }
    });

    describe('legacy alias values (issue #14461)', () => {
      // Studio itself pinned `metadata_assistant` while the published skill
      // told authors never to write it, and this rule — reusing the four-name
      // roster — waved the alias through. The value limb now judges against
      // the canonical two, and an alias gets its own id and prescription.
      it.each([
        ['metadata_assistant', 'build'],
        ['data_chat', 'ask'],
      ])('flags %s and prescribes %s', (alias, canonical) => {
        const findings = validateAiAgentAuthoring({
          apps: [{ name: 'studio', defaultAgent: alias }],
        });
        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({
          severity: 'warning',
          rule: DEFAULT_AGENT_LEGACY_ALIAS,
          where: 'app "studio".defaultAgent',
          path: 'apps[0].defaultAgent',
        });
        expect(findings[0].message).toContain(`"${alias}"`);
        expect(findings[0].message).toContain(`"${canonical}"`);
        expect(findings[0].hint).toContain(`defaultAgent: '${canonical}'`);
      });

      it('says the alias RESOLVES — it is a spelling defect, not a broken pin', () => {
        // The distinction the separate rule id exists to carry: an unknown
        // name is inert at runtime, an alias is not. A message that described
        // the alias as "no effect" would be false, and an author who read it
        // would go looking for a bug that is not there.
        const [alias] = validateAiAgentAuthoring({
          apps: [{ name: 'studio', defaultAgent: 'metadata_assistant' }],
        });
        const [unknown] = validateAiAgentAuthoring({
          apps: [{ name: 'crm', defaultAgent: 'sales_copilot' }],
        });
        expect(alias.message).toContain('still resolves');
        expect(alias.message).not.toContain('has no effect');
        expect(unknown.message).toContain('has no effect');
      });

      it('leaves the DECLARATION limb reserving all four names', () => {
        // The two limbs ask different questions, so they keep different
        // rosters: declaring `metadata_assistant` shadows the `build` record
        // through the alias exactly as declaring `build` does.
        for (const name of ['ask', 'build', 'data_chat', 'metadata_assistant']) {
          const findings = validateAgentDeclarations({ agents: [{ name }] });
          expect(findings, name).toHaveLength(1);
          expect(findings[0].rule, name).toBe(AGENT_AUTHORING_WITHDRAWN);
        }
      });
    });

    it('is silent when defaultAgent is absent, empty, or not a string', () => {
      expect(validateAiAgentAuthoring({ apps: [{ name: 'a' }] })).toEqual([]);
      expect(validateAiAgentAuthoring({ apps: [{ name: 'a', defaultAgent: '' }] })).toEqual([]);
      expect(
        validateAiAgentAuthoring({ apps: [{ name: 'a', defaultAgent: 42 }] } as never),
      ).toEqual([]);
      expect(validateAiAgentAuthoring({ apps: [] })).toEqual([]);
      expect(validateAiAgentAuthoring({})).toEqual([]);
    });

    it('reports every offending app with stable paths, and nothing about the agents array', () => {
      const stack = {
        agents: [{ name: 'legacy_bot', surface: 'build' }],
        apps: [
          { name: 'a', defaultAgent: 'ask' },
          { name: 'b', defaultAgent: 'rogue_one' },
          { name: 'c', defaultAgent: 'rogue_two' },
        ],
      };
      const findings = validateAiAgentAuthoring(stack);
      expect(findings.map((f) => f.rule)).toEqual([
        DEFAULT_AGENT_OUTSIDE_ROSTER,
        DEFAULT_AGENT_OUTSIDE_ROSTER,
      ]);
      expect(findings.map((f) => f.path)).toEqual([
        'apps[1].defaultAgent',
        'apps[2].defaultAgent',
      ]);
      // The pin is a warning; the declaration beside it is refused by the other limb.
      expect(findings.every((f) => f.severity === 'warning')).toBe(true);
    });

    it('tolerates junk app shapes without throwing', () => {
      expect(validateAiAgentAuthoring({ apps: 'nope' } as never)).toEqual([]);
      expect(validateAiAgentAuthoring({ apps: [null, 7] } as never)).toEqual([]);
      expect(
        validateAiAgentAuthoring({ apps: [{ defaultAgent: 'rogue' }] } as never),
      ).toHaveLength(1);
    });
  });
});

describe('[#22161] one-line verdicts — the three agent-authoring ids', () => {
  const IDS = [AGENT_AUTHORING_WITHDRAWN, DEFAULT_AGENT_OUTSIDE_ROSTER, DEFAULT_AGENT_LEGACY_ALIAS];

  it('every verdict and `fix:` line the cases above fired is one line of at most 200 characters', () => {
    // The coverage control first: all three ids fired, and every bound of the
    // declaration id, so the shape assertion cannot pass over a partial record.
    expect([...new Set(fired.map((f) => f.rule))].sort()).toEqual([...IDS].sort());
    const declared = fired.filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN);
    for (const key of ['.name', '.surface', '.skills[']) {
      expect(declared.some((f) => f.path.includes(key)), key).toBe(true);
    }
    expect(declared.some((f) => f.message.includes('does not exist'))).toBe(true);
    expect(declared.some((f) => f.message.includes('`build`-surface skill'))).toBe(true);
    for (const f of fired) {
      expect(f.message, f.rule).not.toContain('\n');
      expect(f.message.length, `${f.rule}: ${f.message}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
    }
  });

  it('reads as one sentence per arm', () => {
    const declared = validateAgentDeclarations({
      skills: [{ name: 'designer', surface: 'build' }],
      agents: [{ name: 'build', surface: 'build', skills: ['designer', 'gone'] }],
    }, { agentSkills: { skills: [{ name: 'designer', surface: 'build' }], complete: true } });
    expect(declared.map((f) => f.message)).toEqual([
      'agent "build": "build" is a platform agent name, which no package\'s agent may take',
      'agent "build": `surface: \'build\'` is the platform\'s authoring product; a package\'s agent is an `ask` agent',
      'agent "build": skill "designer" is a `build`-surface skill; a package\'s agent takes `ask`-surface skills only',
      'agent "build": skill "gone" does not exist here, so the agent would run without it',
    ]);
    const findings = validateAiAgentAuthoring({
      apps: [
        { name: 'studio', defaultAgent: 'metadata_assistant' },
        { name: 'crm', defaultAgent: 'sales_copilot' },
      ],
    });
    expect(findings.map((f) => f.message)).toEqual([
      'app "studio" pins `defaultAgent` to "metadata_assistant", the RETIRED alias of platform agent ' +
        '"build": it still resolves, but only through the alias registry',
      'app "crm" pins `defaultAgent` to "sales_copilot", which is not a platform agent (ask, build), so ' +
        'it silently falls back to the platform default and the pin has no effect',
    ]);
  });

  it('`os explain` carries what the verdicts no longer say', () => {
    const facts: Record<string, string[]> = {
      [AGENT_AUTHORING_WITHDRAWN]: ['ADR-0164 D1', 'at publish, at package build and at install', 'kept this rule a warning',
        "`scope: 'system'`", 'leaves an unknown name to publish and install',
        'all three refuse them', 'The install door judges every package'],
      [DEFAULT_AGENT_OUTSIDE_ROSTER]: ['ADR-0063 §1', 'snake_case identifier', 'walked back once',
        'by `surface` affinity', 'not through a custom agent or a custom `defaultAgent` value'],
      [DEFAULT_AGENT_LEGACY_ALIAS]: ['persisted `agent_id`s', 'the weaker pin', 'in-process alias registration'],
    };
    for (const [rule, list] of Object.entries(facts)) {
      const entry = explainRule(rule);
      expect(entry, `no \`os explain ${rule}\` entry`).toBeDefined();
      const text = entry!.paragraphs.join('\n');
      for (const fact of list) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
    }
  });

  it("the roster paragraph's aliases are the ones the rule resolves", () => {
    // The explanation module imports nothing, so it spells the aliases out;
    // this holds each spelling to the rule by running it.
    const roster = explainRule(DEFAULT_AGENT_LEGACY_ALIAS)!.paragraphs[0]!;
    for (const [alias, canonical] of [['data_chat', 'ask'], ['metadata_assistant', 'build']] as const) {
      expect(roster).toContain(`\`${alias}\` for \`${canonical}\``);
      const [finding] = validateAiAgentAuthoringUnrecorded({ apps: [{ name: 'a', defaultAgent: alias }] });
      expect(finding).toMatchObject({ rule: DEFAULT_AGENT_LEGACY_ALIAS });
      expect(finding!.message).toContain(`platform agent "${canonical}"`);
      // …and the declaration limb reserves the alias the paragraph names.
      expect(validateAgentDeclarationsUnrecorded({ agents: [{ name: alias }] })).toHaveLength(1);
    }
    // One paragraph, printed under all three ids it explains.
    expect(explainRule(DEFAULT_AGENT_OUTSIDE_ROSTER)!.paragraphs[0]).toBe(roster);
    expect(explainRule(AGENT_AUTHORING_WITHDRAWN)!.paragraphs[0]).toBe(roster);
  });
});

// [ADR-0164 point 1 「三处都拦」] The same judgement at the build commands and
// at the runtime publish door — one registry entry, gating on both.
describe('[ADR-0164 point 1] the build and the publish door refuse the same agent', () => {
  const refused = { name: 'ask', label: 'Triage', surface: 'build' };
  const within = { name: 'ticket_triage', label: 'Triage', skills: ['triage_rules'] };

  it.each(['validate', 'build', 'lint'] as const)('`os %s` fails on a refused agent and passes one within the bounds', (command) => {
    const ids = (stack: Record<string, unknown>) =>
      runAuthoringRules(command, { parsed: stack, normalized: stack })
        .filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN)
        .map((f) => [f.severity, f.path]);
    expect(ids({ agents: [refused] })).toEqual([
      ['error', 'agents[0].name'],
      ['error', 'agents[0].surface'],
    ]);
    expect(ids({ agents: [within] })).toEqual([]);
    expect(ids({ manifest: { id: 'com.objectstack.ai', scope: 'system' }, agents: [refused] })).toEqual([]);
  });

  it('the agent door runs the entry and refuses with the skills the host states', () => {
    expect(runtimeAuthoringRulesFor('agent').map((r) => r.name)).toContain('validateAgentDeclarations');
    const atPublish = (item: Record<string, unknown>, agentSkills?: { skills: unknown[]; complete: boolean }) =>
      runRuntimeAuthoringRules({ type: 'agent', item, context: {}, ...(agentSkills ? { agentSkills } : {}) })
        .errors.filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN).map((f) => f.path);
    expect(atPublish(refused)).toEqual(['agents[0].name', 'agents[0].surface']);
    expect(atPublish(within)).toEqual([]);
    // With the environment's skills stated, a name none of them carries is refused…
    expect(atPublish(within, { skills: [{ name: 'other' }], complete: true })).toEqual(['agents[0].skills[0]']);
    // …and a `build`-surface skill is refused whoever declares it.
    expect(atPublish(within, { skills: [{ name: 'triage_rules', surface: 'build' }], complete: true }))
      .toEqual(['agents[0].skills[0]']);
    expect(atPublish(within, { skills: [{ name: 'triage_rules', surface: 'ask' }], complete: true })).toEqual([]);
  });
});

// [ADR-0150 D3; cloud#5879] With the agent's package and the package registry
// stated (the publish gate), each skill name is judged by the rule the hosted
// run resolves it with — `resolveAgentSkillNames` in metadata-core, the one
// copy — so the door refuses exactly the names a run would fail on.
describe('[ADR-0150 D3] the publish door judges skills by the run\'s rule', () => {
  const APP = 'com.acme.ops';
  const DEP = 'com.acme.dep';
  const DEP2 = 'com.acme.dep2';
  const OTHER = 'com.acme.other';
  const rows = [
    { manifest: { id: APP, type: 'app', dependencies: { [DEP]: '^1', [DEP2]: '^1' } } },
    { manifest: { id: DEP, type: 'module' } },
    { manifest: { id: DEP2, type: 'module' } },
    { manifest: { id: OTHER, type: 'app' } },
  ];
  const registry = { getPackage: (id: string) => rows.find((r) => r.manifest.id === id), getAllPackages: () => rows };
  const judged = (skills: Record<string, unknown>[], names: string[]) =>
    validateAgentDeclarations(
      { agents: [{ name: 'triage_helper', label: 'Triage', skills: names }] },
      { agentSkills: { skills, complete: true, packages: { callerPackageId: APP, registry } } },
    ).map((f) => [f.path, f.message]);
  const sk = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, instructions: 'x', tools: [], ...extra });

  it('admits a dependency holder, the own skill, and a platform skill no package in reach holds', () => {
    expect(judged([sk('a', { _packageId: DEP })], ['a'])).toEqual([]);
    expect(judged([sk('a', { _packageId: APP }), sk('a', { _packageId: DEP }), sk('a', { _provenance: 'platform' })], ['a'])).toEqual([]);
    expect(judged([sk('a', { _provenance: 'platform' })], ['a'])).toEqual([]);
  });

  it.each([
    ['an undeclared package holder', [sk('a', { _packageId: OTHER })], 'outside the dependencies'],
    ['two holders in reach', [sk('a', { _packageId: DEP }), sk('a', { _packageId: DEP2 })], 'more than one holder'],
    ['a platform skill beside a reachable holder', [sk('a', { _packageId: DEP }), sk('a', { _provenance: 'platform' })], 'more than one holder'],
    ['the own skill switched off (ruling A)', [sk('a', { _packageId: APP, active: false }), sk('a', { _packageId: DEP })], 'switched off'],
    ['a name nothing holds', [sk('b', { _packageId: APP })], 'does not exist here'],
    ['a build-surface own skill', [sk('a', { _packageId: APP, surface: 'build' })], 'another surface'],
  ] as const)('refuses %s at the name\'s first index', (_what, skills, fragment) => {
    const out = judged([...skills], ['a', 'a']);
    expect(out).toHaveLength(1);
    expect(out[0]![0]).toBe('agents[0].skills[0]');
    expect(out[0]![1]).toContain('skill "a"');
    expect(out[0]![1]).toContain(fragment);
  });

  it('agrees with the shared rule on every case: refused names are exactly its unresolved names', () => {
    const skills = [
      sk('dep', { _packageId: DEP }), sk('other', { _packageId: OTHER }),
      sk('two', { _packageId: DEP }), sk('two', { _packageId: DEP2 }),
      sk('beside', { _packageId: DEP }), sk('beside', { _provenance: 'platform' }),
      sk('off', { _packageId: APP, active: false }), sk('off', { _packageId: DEP }),
      sk('plat', { _provenance: 'platform' }),
    ];
    const names = ['dep', 'other', 'two', 'beside', 'off', 'plat', 'none'];
    const rule = resolveAgentSkillNames(names, agentSkillHoldersFromRows(skills), agentSkillCallerScope(APP, registry));
    const unresolved = rule.filter((r) => r.status === 'unresolved').map((r) => `agents[0].skills[${names.indexOf(r.name)}]`);
    expect(judged(skills, names).map(([path]) => path)).toEqual(unresolved);
    expect(unresolved).toEqual(['agents[0].skills[1]', 'agents[0].skills[2]', 'agents[0].skills[3]', 'agents[0].skills[4]', 'agents[0].skills[6]']);
  });

  it('judges an agent bound to no package environment-wide: one holder admitted, two package holders refused', () => {
    const unbound = (skills: Record<string, unknown>[]) => validateAgentDeclarations(
      { agents: [{ name: 'triage_helper', label: 'Triage', skills: ['a'] }] },
      { agentSkills: { skills, complete: true, packages: { callerPackageId: undefined, registry } } },
    ).map((f) => f.message);
    expect(unbound([sk('a', { _packageId: OTHER })])).toEqual([]);
    expect(unbound([sk('a')])).toEqual([]);
    const two = unbound([sk('a', { _packageId: DEP }), sk('a', { _packageId: OTHER })]);
    expect(two).toHaveLength(1);
    expect(two[0]).toContain('more than one holder');
  });

  it('an agent bound to no package: an environment skill switched off holds the name (S1 of the contract review)', () => {
    const out = validateAgentDeclarations(
      { agents: [{ name: 'triage_helper', label: 'Triage', skills: ['a'] }] },
      { agentSkills: { skills: [sk('a', { active: false }), sk('a', { _packageId: OTHER })], complete: true, packages: { callerPackageId: undefined, registry } } },
    ).map((f) => f.message);
    expect(out).toEqual([expect.stringContaining('switched off in this environment')]);
  });

  it('a registry with no getPackage answers could-not-be-checked, never outside the dependencies (S4 of the contract review)', () => {
    const listsOnly = { getAllPackages: () => rows };
    const out = validateAgentDeclarations(
      { agents: [{ name: 'triage_helper', label: 'Triage', skills: ['a'] }] },
      { agentSkills: { skills: [sk('a', { _packageId: DEP })], complete: true, packages: { callerPackageId: APP, registry: listsOnly } } },
    ).map((f) => f.message);
    expect(out).toEqual([expect.stringContaining('could not be checked')]);
    expect(out[0]).not.toContain('outside the dependencies');
  });

  it('a row the skill schema refuses holds nothing, as the run drops it', () => {
    expect(judged([{ name: 'a', _packageId: DEP }], ['a']).map(([, m]) => m)).toEqual([expect.stringContaining('does not exist here')]);
  });

  it('without the registry, a complete catalog still refuses only a name no skill carries', () => {
    const out = validateAgentDeclarations(
      { agents: [{ name: 'triage_helper', label: 'Triage', skills: ['a'] }] },
      { agentSkills: { skills: [sk('a', { _packageId: OTHER })], complete: true } },
    );
    expect(out).toEqual([]);
  });
});

// [ADR-0165 D1] A trigger with no write-back target is refused at the three
// doors ADR-0164 point 1 holds a definition's bounds at: the package build,
// the runtime publish door (here) and install (the install-local door's own
// suite, `marketplace-install-local-agent-bounds.test.ts`).
describe('[ADR-0165 D1] the build and the publish door refuse a trigger without writeBack, or with a condition that does not parse', () => {
  const bare = { name: 'ticket_triage', label: 'Triage', instructions: 'Summarise.', trigger: { on: 'write' } };
  const bound = { ...bare, writeBack: { object: 'ticket', field: 'summary' } };

  it.each(['validate', 'build', 'lint'] as const)('`os %s` refuses the trigger and passes it beside a writeBack', (command) => {
    const paths = (stack: Record<string, unknown>) =>
      runAuthoringRules(command, { parsed: stack, normalized: stack })
        .filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN)
        .map((f) => [f.severity, f.path]);
    expect(paths({ agents: [bare] })).toEqual([['error', 'agents[0].trigger']]);
    expect(paths({ agents: [bound] })).toEqual([]);
  });

  it('the runtime agent door refuses the trigger and passes it beside a writeBack', () => {
    const atPublish = (item: Record<string, unknown>) =>
      runRuntimeAuthoringRules({ type: 'agent', item, context: {} })
        .errors.filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN).map((f) => f.path);
    expect(atPublish(bare)).toEqual(['agents[0].trigger']);
    expect(atPublish(bound)).toEqual([]);
  });

  // [ADR-0032 1a] A condition that does not parse is refused where it is
  // written, at the path of the condition: the build and the publish door
  // here, install in the install-local door's own suite.
  const broken = { ...bound, trigger: { on: 'write', condition: 'record.status ==' } };

  it.each(['validate', 'build', 'lint'] as const)('`os %s` refuses a condition that does not parse, at `agents[i].trigger.condition`', (command) => {
    const found = runAuthoringRules(command, { parsed: { agents: [broken] }, normalized: { agents: [broken] } })
      .filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN);
    expect(found.map((f) => [f.severity, f.path])).toEqual([['error', 'agents[0].trigger.condition']]);
    expect(found[0]!.message).toContain('source: `record.status ==`');
  });

  it('the runtime agent door refuses a condition that does not parse, at `agents[0].trigger.condition`', () => {
    const errors = runRuntimeAuthoringRules({ type: 'agent', item: broken, context: {} })
      .errors.filter((f) => f.rule === AGENT_AUTHORING_WITHDRAWN);
    expect(errors.map((f) => f.path)).toEqual(['agents[0].trigger.condition']);
  });
});
