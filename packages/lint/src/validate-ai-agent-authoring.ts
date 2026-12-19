// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0164 D1, point 1] What a CUSTOMER agent may declare, judged where a
 * package is built (`os build`, `os validate`, `os lint`) and where an agent
 * is published (the runtime publish gate, `agent` writes) — one judgement,
 * {@link customerAgentBoundViolations}, which the install door (install-local,
 * `@objectstack/cloud-connection`, step 1c-agent-bounds) asks too.
 *
 * ## History: from "withdrawn" to "bounded"
 *
 * ADR-0063 §2 withdrew tenant and app-package agents (issue #3820), and this
 * rule warned on EVERY declared agent: the runtime filtered non-platform
 * records out of the catalog, so a declaration was inert. The warning tier
 * was ruled on #6041 and #14461 for one reason — the platform's own packages
 * legitimately author agent records, and the rule could not tell a platform
 * package from an app package by reading the stack alone.
 *
 * ADR-0164 D1 opens the `agent` type to customer authoring (#40903:
 * `allowRuntimeCreate: true`) within bounds, and the lane owner's ruling on
 * its point 1 (record 7637148428 on #40901, verbatim 「三处都拦」) holds those
 * bounds at publish, at package build and at install. That overturns the
 * #6041 / #14461 warning tier for the DECLARATION limb only: this rule no
 * longer warns on every declared agent, and it REFUSES (`error`) the cases
 * the bounds refuse:
 *
 *  - a platform-reserved name (`ask`, `build`, or a retired alias of one);
 *  - `surface: 'build'` — the authoring product is the platform's;
 *  - a skill that is not an `ask`-surface skill (`surface: 'build'`), or,
 *    where the judge holds every skill the deployment has, one that does not
 *    exist; and where it also holds the agent's package and the package
 *    registry (the publish gate), one the run would not resolve by ADR-0150
 *    D3 — held only outside the package's declared dependencies, by two
 *    holders in reach, beside a platform skill of the name, or switched off in
 *    the agent's own package (for an agent bound to no package, switched off
 *    in the environment, its home) — judged by the one rule the run resolves with
 *    (`resolveAgentSkillNames`, `@objectstack/metadata-core`), so an agent this
 *    door admits never fails a run on a skill name;
 *  - a `trigger` on an agent with no `writeBack` (ADR-0165 D1): the trigger
 *    watches the write-back object, so without one it has nothing to watch;
 *  - a `trigger.condition` that is not a valid CEL predicate (ADR-0032 1a),
 *    judged by the validator a flow's start condition goes through at
 *    `os validate` and `registerFlow` (`validateExpression('predicate', …)`,
 *    `@objectstack/formula`), so a broken condition is refused where it is
 *    written instead of binding a trigger that faults on every save.
 *
 * `access` and `permissions` are not judged here. They were bounds of this
 * rule until the keys themselves were retired (#40906, ADR-0049; ruled void on
 * objectstack-ai/cloud#5023): the strict agent parse refuses both with the
 * tombstone's prescription before this rule reads the agent, at build and at
 * publish, and an older package's agent that carries them is converted forward
 * (the keys deleted) before it registers. A second refusal of the same keys
 * here would be a second prescription for one retired key.
 *
 * ## Telling a platform package from a customer package
 *
 * The signal the reason above lacked exists: a platform package's manifest
 * declares `scope: 'system'` or `scope: 'cloud'` (`ManifestSchema.scope`),
 * the reading `isWritablePackage` (`READ_ONLY_PACKAGE_SCOPES`), the tool-record
 * rule's G-g guard ({@link isPlatformPackageManifest}) and the tool-record door
 * already take. A stack whose own manifest is a platform package's is not
 * judged here. A per-write snapshot at the publish gate carries no manifest
 * and is judged: the save door writes only into a writable package, which is
 * never a platform one. The scope is the author's own word at build time, so
 * the install door, where a package arrives from elsewhere, judges every
 * package whatever its scope: a platform package loads in-process and never
 * arrives there.
 *
 * ## What the build can and cannot see
 *
 * The platform's skills are registered by the AI runtime at boot, not declared
 * in any stack (the `validate-ai-surface-affinity.ts` scope note gives the same
 * reason), so at build a skill name the stack does not declare is not judged:
 * it may be a platform skill. A skill the stack declares with `surface:
 * 'build'` is refused. At publish the host states the skills
 * the deployment holds ({@link AgentSkillCatalog}, `complete: true`), and a
 * name none of them carries is refused there too; the install door states the
 * deployment's skills and the delivered packages' own, complete when the
 * protocol's listing answered.
 *
 * ## The value half (issue #6041)
 *
 * The declaration limb judges an agent a stack *declares*. It never looked at
 * `app.defaultAgent` — a plain
 * `SnakeCaseIdentifierSchema` string, so any snake_case value parses, builds,
 * and passes `os:check` even when it names nothing the runtime will ever
 * resolve. #5985 measured the blind spot directly: replaying the bad example
 * `defaultAgent: 'sales_copilot'` left `check:skill-examples` at 208 green,
 * EXIT=0. `app.defaultAgent` silently falls back to the platform default at
 * runtime (ADR-0063 §1) instead of crashing, which is why this limb is
 * **warning**, not error — the maintainer ruling on
 * #6041 (2026-08-07, reaffirmed 2026-08-09) is option A: add the value check
 * at warning tier, reusing `PLATFORM_AGENT_NAMES` rather than narrowing the
 * schema to an enum (a breaking authoring change ADR-0063 already walked
 * back once).
 *
 * ## Why the value limb no longer reads the same roster (issue #14461)
 *
 * `PLATFORM_AGENT_NAMES` holds FOUR names, and reusing it for the value limb
 * meant this gate accepted `defaultAgent: 'metadata_assistant'` — the exact
 * spelling `skills/objectstack-ai` tells authors is "not vocabulary". The
 * platform then taught it from its own only live example: `studio.app.ts`
 * pinned the alias. So an AI author copying the one working example in the
 * repo wrote the forbidden spelling and this rule waved it through — the
 * silent-tolerance shape ADR-0078 exists to close, committed by the gate
 * itself.
 *
 * The maintainer ruling on #14461 (2026-09-03) re-pins Studio to `build` and
 * SPLITS the two limbs' rosters, keeping both of #6041's operative decisions
 * intact (warning tier, no Zod enum); ADR-0164 point 1 leaves this limb as
 * it stands — it was not asked about:
 *
 *  - the DECLARATION limb reads all four names as RESERVED. Its question is
 *    "does this record shadow a platform record?", and declaring
 *    `metadata_assistant` shadows `build` through the alias exactly as
 *    declaring `build` does.
 *  - the VALUE limb reads `CANONICAL_AGENT_NAMES` only, and a legacy alias
 *    gets its own rule id and wording ({@link DEFAULT_AGENT_LEGACY_ALIAS}).
 *    Its question is "is this the right thing to WRITE?", and the answer for
 *    an alias is no even though it resolves.
 *
 * The alias limb stays `warning`, not `error`, and for a sharper reason than
 * the unknown-name limb: an aliased pin is not broken. It resolves, the app gets the
 * agent it meant, and nothing a user can see is wrong — which is precisely why
 * the signal has to be an authoring-time nudge rather than a build break.
 */

import { validateExpression } from '@objectstack/formula';
import {
  agentSkillCallerScope,
  agentSkillHoldersFromRows,
  agentSkillUnresolvedHint,
  agentSkillUnresolvedSentence,
  resolveAgentSkillNames,
  type PackageClosureRegistry,
} from '@objectstack/metadata-core';
import { recordsOf } from './object-graph.js';
import { isPlatformPackageManifest } from './validate-ai-tool-records.js';

/**
 * A customer agent declares what ADR-0164 D1 refuses. The id predates the
 * ruling: it named the whole declaration limb when every declared agent was
 * withdrawn, and it names the limb's refusals now (`error`).
 */
export const AGENT_AUTHORING_WITHDRAWN = 'agent-authoring-withdrawn';

/** `app.defaultAgent` names something outside the platform agent roster. */
export const DEFAULT_AGENT_OUTSIDE_ROSTER = 'default-agent-outside-roster';

/** `app.defaultAgent` spells a platform agent by its RETIRED alias (#14461). */
export const DEFAULT_AGENT_LEGACY_ALIAS = 'default-agent-legacy-alias';

export type AiAgentAuthoringSeverity = 'error' | 'warning';

export interface AiAgentAuthoringFinding {
  /** `error` on the declaration limb (ADR-0164 point 1); `warning` on the `app.defaultAgent` limb. */
  severity: AiAgentAuthoringSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `agent "sales_copilot"`. */
  where: string;
  /** Config path, e.g. `agents[0].surface`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

/**
 * The skills an agent's `skills[]` names are judged against.
 *
 * `complete: true` says `skills` is every skill the host could list — the
 * publish gate states it from the registry and the stored rows — so a name
 * none of them carries is refused as not existing.
 * A list that fails partway is still stated complete (the `toolRecordReach`
 * convention), so the failure mode is a loud refusal, never a silent pass.
 * `complete: false` (a build, which cannot see the skills the AI runtime
 * registers) judges only the names it can resolve.
 */
export interface AgentSkillCatalog {
  readonly skills: readonly unknown[];
  readonly complete: boolean;
  /**
   * [ADR-0150 D3] The agent's package as a caller, and the package registry
   * its closure is read from. With it, a complete catalog judges each name by
   * the rule the run resolves it with (`resolveAgentSkillNames`,
   * `@objectstack/metadata-core`): the agent's own skill, its customization
   * pair's, the one holder in its declared dependency closure, or the
   * platform's; a switched-off own skill still holds the name, and for an
   * agent bound to no package so does the environment's own skill switched
   * off (`inactive` either way). Each row's
   * holder is read off it (`_packageId`, `_provenance: 'platform'`). Without
   * it, only a name no skill carries is refused (an install door that states
   * no registry).
   */
  readonly packages?: {
    readonly callerPackageId: string | null | undefined;
    readonly registry: PackageClosureRegistry;
  };
}

/** One bound of ADR-0164 D1 a customer agent breaks. */
export interface CustomerAgentBoundViolation {
  /** Path below the agent, e.g. `surface`, `skills[1]`; empty for the agent's name. */
  readonly key: string;
  readonly message: string;
  readonly hint: string;
}

type AnyRec = Record<string, unknown>;

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The two platform agent ids — the only two names that are AUTHORING
 * vocabulary (ADR-0063 §1). This is the roster the `app.defaultAgent` value
 * limb judges against.
 */
const CANONICAL_AGENT_NAMES: readonly string[] = ['ask', 'build'];

/**
 * Retired spellings → the canonical id each resolves to (`data_chat` → `ask`,
 * `metadata_assistant` → `build`), registered one-way in the cloud alias
 * registry at plugin init — ADR-0063 §2. Resolution-only: they are not
 * separate records, and the agent catalog shows each agent once under its
 * canonical name. Kept resolvable for old bookmarks and persisted `agent_id`s;
 * never for new authoring (#14461).
 */
const LEGACY_AGENT_ALIASES = new Map<string, string>([
  ['data_chat', 'ask'],
  ['metadata_assistant', 'build'],
]);

/**
 * Every name that refers to a platform agent, canonically or through its
 * alias: the names ADR-0164 D1 reserves. A customer agent under any of them
 * would shadow a platform record, directly or through its alias.
 *
 * Deliberately NOT the roster the value limb reads — see the docblock's
 * "#14461" section for why the two questions take different tables.
 */
const PLATFORM_AGENT_NAMES = new Set<string>([
  ...CANONICAL_AGENT_NAMES,
  ...LEGACY_AGENT_ALIASES.keys(),
]);

/** A skill's surface; the runtime defaults an absent one to `'ask'`. */
function skillSurfaceOf(skill: AnyRec): string {
  return strName(skill.surface) ?? 'ask';
}

/**
 * The bounds of ADR-0164 D1 a customer agent breaks, in declaration order —
 * the one judgement the build, the publish gate and the install door share.
 * Empty when the agent is within them.
 */
export function customerAgentBoundViolations(
  agent: unknown,
  catalog: AgentSkillCatalog,
): CustomerAgentBoundViolation[] {
  if (!agent || typeof agent !== 'object' || Array.isArray(agent)) return [];
  const a = agent as AnyRec;
  const out: CustomerAgentBoundViolation[] = [];
  const name = strName(a.name);
  if (name !== undefined && PLATFORM_AGENT_NAMES.has(name)) {
    out.push({
      key: '',
      message: `"${name}" is a platform agent name, which no package's agent may take`,
      hint: 'Give the agent a name of its own; extend the platform agent with skills instead.',
    });
  }
  if (a.surface === 'build') {
    out.push({
      key: 'surface',
      message: "`surface: 'build'` is the platform's authoring product; a package's agent is an `ask` agent",
      hint: "Remove `surface` (it defaults to 'ask') or write `surface: 'ask'`.",
    });
  }
  // [ADR-0165 D1] A trigger watches the agent's write-back object: the
  // object is not a key of its own. With no `writeBack` there is nothing to
  // watch and nowhere to write the answer, so the trigger is refused here, the
  // one judgement the build, the publish gate and the install door share.
  if (a.trigger !== undefined && a.trigger !== null && (a.writeBack === undefined || a.writeBack === null)) {
    out.push({
      key: 'trigger',
      message: '`trigger` needs a `writeBack` target: a trigger watches the object the agent writes its answer back to, and this agent has none',
      hint: 'Add `writeBack: { object, field }` naming the object to watch and the text field the answer goes into, or remove `trigger`.',
    });
  }
  // [ADR-0032 1a, ADR-0165 D1] The condition is parsed where it is written,
  // by the validator a record-change flow's start condition goes through: a
  // condition that does not parse would bind a trigger that faults, and so
  // starts nothing, on every save. The blank condition is the strict parse's
  // to refuse (an evaluated slot), so only a non-blank one is judged here.
  const trigger = a.trigger;
  if (trigger !== null && typeof trigger === 'object' && !Array.isArray(trigger)) {
    const condition = (trigger as AnyRec).condition;
    if (condition !== undefined && condition !== null) {
      const result = validateExpression('predicate', condition as string | { dialect?: string; source?: string });
      for (const e of result.errors) {
        out.push({
          key: 'trigger.condition',
          message: `\`trigger.condition\` is not a valid CEL predicate over \`record\` and \`previous\`: ${e.message}`
            + (e.source ? ` — source: \`${e.source}\`` : ''),
          hint: "Write the condition as one CEL predicate, e.g. \"record.status == 'open' && (previous == null || previous.status != 'open')\" (`previous` is null after an insert).",
        });
      }
    }
  }
  if (catalog.complete && catalog.packages !== undefined) {
    out.push(...skillResolutionViolations(a, catalog, catalog.packages));
    return out;
  }
  const bySkillName = new Map<string, AnyRec>();
  for (const skill of recordsOf(catalog.skills)) {
    const skillName = strName(skill.name);
    if (skillName !== undefined && !bySkillName.has(skillName)) bySkillName.set(skillName, skill);
  }
  const skills = Array.isArray(a.skills) ? a.skills : [];
  for (let si = 0; si < skills.length; si++) {
    const skillName = strName(skills[si]);
    if (skillName === undefined) continue;
    const skill = bySkillName.get(skillName);
    if (skill === undefined) {
      if (!catalog.complete) continue;
      out.push({
        key: `skills[${si}]`,
        message: `skill "${skillName}" does not exist here, so the agent would run without it`,
        hint: 'Name a skill this environment holds, or publish the skill first.',
      });
    } else if (skillSurfaceOf(skill) === 'build') {
      out.push({
        key: `skills[${si}]`,
        message: `skill "${skillName}" is a \`build\`-surface skill; a package's agent takes \`ask\`-surface skills only`,
        hint: "Name an `ask`-surface skill, or set the skill's `surface` to 'ask' or 'both'.",
      });
    }
  }
  return out;
}

/**
 * [ADR-0150 D3, ADR-0164 D1] The agent's skill names judged by the rule the
 * run resolves them with (`resolveAgentSkillNames`, the one copy): one
 * violation per name that does not resolve, at the first index it is listed
 * at, naming the skill and the reason.
 */
function skillResolutionViolations(
  agent: AnyRec,
  catalog: AgentSkillCatalog,
  packages: NonNullable<AgentSkillCatalog['packages']>,
): CustomerAgentBoundViolation[] {
  const listed = Array.isArray(agent.skills) ? agent.skills : [];
  const names: string[] = [];
  const firstIndex = new Map<string, number>();
  for (let si = 0; si < listed.length; si++) {
    const skillName = strName(listed[si]);
    if (skillName === undefined || firstIndex.has(skillName)) continue;
    firstIndex.set(skillName, si);
    names.push(skillName);
  }
  if (names.length === 0) return [];
  const resolutions = resolveAgentSkillNames(
    names,
    agentSkillHoldersFromRows(recordsOf(catalog.skills)),
    agentSkillCallerScope(packages.callerPackageId, packages.registry),
    { agentSurface: 'ask' },
  );
  const out: CustomerAgentBoundViolation[] = [];
  for (const r of resolutions) {
    if (r.status !== 'unresolved') continue;
    out.push({
      key: `skills[${firstIndex.get(r.name)}]`,
      message: agentSkillUnresolvedSentence(r),
      hint: agentSkillUnresolvedHint(r.reason),
    });
  }
  return out;
}

/** The skills a stack itself declares, for a build's incomplete catalog. */
function stackSkillCatalog(stack: AnyRec): AgentSkillCatalog {
  return { skills: recordsOf(stack.skills), complete: false };
}

/** Options for {@link validateAgentDeclarations}. */
export interface AgentDeclarationOptions {
  /**
   * The skills the deployment holds, stated by a runtime door. Absent, the
   * stack's own `skills` are the catalog, incomplete (a build).
   */
  agentSkills?: AgentSkillCatalog;
}

/**
 * The DECLARATION limb: every agent a customer stack declares, judged against
 * the bounds of ADR-0164 D1 ({@link customerAgentBoundViolations}). One
 * `error` finding per broken bound. A platform package's stack (manifest
 * `scope` `system` / `cloud`) is not judged.
 */
export function validateAgentDeclarations(
  stack: AnyRec,
  options: AgentDeclarationOptions = {},
): AiAgentAuthoringFinding[] {
  const findings: AiAgentAuthoringFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  if (isPlatformPackageManifest(stack.manifest)) return findings;
  const catalog = options.agentSkills ?? stackSkillCatalog(stack);
  const agents = recordsOf(stack.agents);
  for (let ai = 0; ai < agents.length; ai++) {
    const name = strName(agents[ai].name) ?? `#${ai}`;
    for (const v of customerAgentBoundViolations(agents[ai], catalog)) {
      findings.push({
        severity: 'error',
        rule: AGENT_AUTHORING_WITHDRAWN,
        where: `agent "${name}"`,
        path: v.key === '' ? `agents[${ai}].name` : `agents[${ai}].${v.key}`,
        message: `agent "${name}": ${v.message}`,
        hint: v.hint,
      });
    }
  }
  return findings;
}

/**
 * The VALUE limb: every `app.defaultAgent` outside the platform roster, at
 * `warning` (#6041, #14461). Returns findings (empty = clean).
 */
export function validateAiAgentAuthoring(stack: AnyRec): AiAgentAuthoringFinding[] {
  const findings: AiAgentAuthoringFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const roster = CANONICAL_AGENT_NAMES.join(', ');
  const apps = recordsOf(stack.apps);
  for (let appIdx = 0; appIdx < apps.length; appIdx++) {
    const app = apps[appIdx];
    const defaultAgent = strName(app.defaultAgent);
    if (!defaultAgent || CANONICAL_AGENT_NAMES.includes(defaultAgent)) continue;

    const appName = strName(app.name) ?? `#${appIdx}`;
    const canonical = LEGACY_AGENT_ALIASES.get(defaultAgent);

    // [#14461] Two different defects share this slot, and collapsing them
    // would misdescribe both: an alias RESOLVES (the app gets the agent it
    // meant) and an unknown name does NOT (the pin is inert). Separate rule
    // ids so a consumer can act on them separately.
    if (canonical) {
      findings.push({
        severity: 'warning',
        rule: DEFAULT_AGENT_LEGACY_ALIAS,
        where: `app "${appName}".defaultAgent`,
        path: `apps[${appIdx}].defaultAgent`,
        // [#22161] One verdict; what the alias registry is for and why the
        // aliased pin is the weaker one are `os explain` text.
        message:
          `app "${appName}" pins \`defaultAgent\` to "${defaultAgent}", the RETIRED alias of ` +
          `platform agent "${canonical}": it still resolves, but only through the alias registry`,
        hint:
          `Write \`defaultAgent: '${canonical}'\`. The aliases are back-compat resolution, not ` +
          `authoring vocabulary — always author the canonical id (${roster}).`,
      });
      continue;
    }

    findings.push({
      severity: 'warning',
      rule: DEFAULT_AGENT_OUTSIDE_ROSTER,
      where: `app "${appName}".defaultAgent`,
      path: `apps[${appIdx}].defaultAgent`,
      // [#22161] One verdict and one remedy line; how the key resolves, why it
      // is not a schema enum, and how skills reach the platform agents, are
      // `os explain` text.
      message:
        `app "${appName}" pins \`defaultAgent\` to "${defaultAgent}", which is not a platform ` +
        `agent (${roster}), so it silently falls back to the platform default and the pin has no effect`,
      hint:
        `Set \`defaultAgent\` to a platform agent name (${roster}); for a dedicated persona or ` +
        `capability, author skills instead`,
    });
  }

  return findings;
}
