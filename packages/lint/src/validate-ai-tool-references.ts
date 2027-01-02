// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 / issue #3820 R7] `skill.tools[]` reference integrity — the tool
 * branch of the AI reference rules.
 *
 * Under ADR-0109's authoring model the DEFAULT third-party path declares no
 * tool records at all: a skill names either a platform-registered tool or an
 * auto-materialised action tool. A `skill.tools[]` entry therefore resolves
 * against, in order:
 *
 *   1. the stack's own `stack.tools[]` names (the optional refinement layer);
 *   2. `PLATFORM_PROVIDED_TOOL_NAMES` — the curated registry of tools the
 *      cloud AI runtime registers at boot (spec owns the list; the owning
 *      cloud packages carry the conformance tests) — and, only for a skill
 *      offered over MCP (`mcpPrompt` is not `false`), `MCP_DOOR_TOOL_NAMES`:
 *      every tool the MCP door registers (`@objectstack/mcp` carries the
 *      conformance test holding the list equal to `wireBridgeTools`), kept
 *      out of the cloud registry so each of its groups stays the exact set
 *      one cloud package registers. A door name no cloud package registers
 *      (`run_action`, `read_file`, `aggregate_records`, …) is absent from an
 *      in-product turn: a skill whose owner keeps it out of MCP
 *      (`mcpPrompt: false`) runs only there, so naming one in it is still
 *      reported, by a verdict that says the name resolves over MCP only;
 *   3. the materialised action family — one tool per declarative action
 *      (`stack.actions` ∪ every object's `actions`), the mechanism the
 *      built-in `actions_executor` subscribes to with `action_*`. Its name is
 *      spec's `actionToolName`: `action_<object>__<action>` for an
 *      object-bound action, `action_<action>` for a top-level one. The legacy
 *      `action_<action>` spelling of an object-bound action resolves too
 *      (`legacyActionToolName`), because the cloud runtime still resolves it.
 *
 * A trailing-wildcard entry (`action_*`, `foo_*`) is REFUSED, at `error`
 * ({@link AI_SKILL_TOOL_WILDCARD}; #38951 comment 7506563293, ruling 2): an app
 * (package) skill names each tool it grants, so an admin can read from the
 * skill what it lets the assistant do. One by one means an action's qualified
 * `action_<object>__<action>` spelling or a tool record's name, and the fix
 * line lists the names the entry matches today. Platform skills keep the
 * wildcard, and that is decided by WHERE a skill is read, not by a key: the
 * subject of this rule is the `skills` an app or package project authors
 * (`os validate`, `os lint`, `os build` run it over that stack), while a
 * platform skill is registered in code by the cloud AI runtime at boot (the
 * built-in `actions_executor` subscribes with `action_*`) and never passes
 * through here. `SkillSchema.tools` still parses the wildcard for that reason.
 * The legacy unqualified `action_<action>` claim is NOT refused here.
 *
 * A name that resolves can still cost a skill its MCP prompt. The MCP door
 * offers a skill with `instructions` only on a connection that serves every
 * tool its binding names (`skillBindingServed`, `@objectstack/mcp`), and the
 * `ask` product's data tools the door does not register
 * ({@link ASK_TOOLS_THE_MCP_DOOR_LACKS}) are served by no MCP connection. A
 * skill offered over MCP that binds one is therefore withheld from every
 * connection's `prompts/list` without a word at runtime, so this rule says so
 * at authoring time, by a verdict that names the tool. An entry the skill marks
 * in `optionalTools` withholds nothing, so it gets no such verdict; a name that
 * resolves nowhere is reported whether the skill marks it or not.
 *
 * Severity of an unresolved name is **warning** (ADR-0078 advisory-first ratchet), not error,
 * because the universe has a known blind spot: a runtime plugin outside the
 * registry can legitimately register tools no static analysis can see, and
 * the runtime deliberately tolerates unresolved names (skills may be authored
 * before their tools exist — `skill-registry.ts`). What the warning buys: the
 * HotCRM failure — 10 fictional tools across 6 skills, every one shipping
 * through `validate`/`lint` clean and surfacing as a copilot that claims
 * abilities it does not have — now surfaces at authoring time. On that same
 * corpus the resolution ladder above yields exactly 10 findings and 0 false
 * positives (6 references resolve via the registry).
 */

import {
  GET_RECORD_CONTEXT_TOOL_NAME,
  actionToolName,
  legacyActionToolName,
  optionalSkillTools,
  skillBindsRecordContextTool,
} from '@objectstack/spec/ai';
import {
  MCP_DOOR_TOOL_NAMES,
  PLATFORM_PROVIDED_TOOL_NAMES,
  PLATFORM_TOOLS_BY_PACKAGE,
  PLATFORM_TOOL_FAMILY_PREFIXES,
} from '@objectstack/spec/system';

import {
  packageResolutionClosure,
  packageScopedHolderSource,
  resolvePackageScopedHolders,
  type PackageClosureRegistry,
  type PackageScopedResolution,
} from '@objectstack/metadata-core';

import { nearestName, packagesOf, recordsOf, suggestName } from './object-graph.js';

export const AI_SKILL_TOOL_UNRESOLVED = 'ai-skill-tool-unresolved';
/**
 * A trailing-wildcard entry in an app (package) skill's `tools`, refused at
 * `error` (#38951 comment 7506563293, ruling 2). See the header for why the
 * platform's own skills, which keep the wildcard, never reach this rule.
 */
export const AI_SKILL_TOOL_WILDCARD = 'ai-skill-tool-wildcard';
/** [ADR-0160 D8] A skill's `context` names no context pack. */
export const AI_SKILL_CONTEXT_UNKNOWN = 'ai-skill-context-unknown';
/** [ADR-0160 D1 advisory, point 1] A skill reads packs without naming one, on an object with several. */
export const AI_SKILL_CONTEXT_OMITTED = 'ai-skill-context-omitted';

/** A skill's `answersFrom` names an object or a field the stack does not define. */
export const AI_SKILL_ANSWERS_FROM_UNKNOWN = 'ai-skill-answers-from-unknown';

export type AiToolRefSeverity = 'error' | 'warning';

export interface AiToolRefFinding {
  /**
   * `error` for a wildcard in an app skill ({@link AI_SKILL_TOOL_WILDCARD});
   * `warning` for every other verdict — see the header for why those advise.
   */
  severity: AiToolRefSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `skill "revenue_forecasting" · tools`. */
  where: string;
  /** Config path, e.g. `skills[3].tools[1]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * ` Did you mean "a"?`, ` Did you mean "a" or "b"?`, ` Did you mean "a", "b" or "c"?`
 * for the first `shown` of `names`, and ` (+N more)` before the question mark
 * for each candidate left out, so a candidate is never dropped without a word.
 */
function didYouMean(names: readonly string[], shown = names.length): string {
  if (names.length === 0) return '';
  const quoted = names.slice(0, Math.max(1, shown)).map((n) => `"${n}"`);
  const rest = names.length - quoted.length;
  const list = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} or ${quoted[quoted.length - 1]}`;
  return ` Did you mean ${list}${rest > 0 ? ` (+${rest} more)` : ''}?`;
}

/**
 * The near-miss candidates for an unresolved name, in the spelling this rule
 * offers; empty when there is none. {@link unresolvedVerdict} words them.
 */
function suggest(target: string, known: Set<string>, actions: MaterialisedActionTools): readonly string[] {
  // The high-frequency near-miss first: naming the raw ACTION where the
  // materialised TOOL (`action_<name>`) is meant. Edit distance cannot catch
  // it (the prefix alone is 7 edits), and it is exactly the mistake the
  // ADR-0109 default path invites from authors who know their action names.
  // Rule-local knowledge (the tool-family prefixes), not the shared helper's
  // business — it stays here and wraps `nearestName` for everything else.
  // Either way the name OFFERED is spec's `actionToolName`: a legacy
  // `action_<action>` hit is offered as the qualified `action_<object>__<action>`
  // of each object-bound action it aliases (#38951 comment 7372696741, N5).
  for (const prefix of PLATFORM_TOOL_FAMILY_PREFIXES) {
    if (known.has(`${prefix}${target}`)) return actions.qualifiedOf(`${prefix}${target}`);
  }
  const nearest = nearestName(target, known);
  return nearest === undefined ? [] : actions.qualifiedOf(nearest);
}

/**
 * Action types with a headless invocation path. `url`/`modal`/`form` are
 * Studio-only UI types — the runtime never materialises a tool for them
 * because there is nothing to call without the UI collecting input first.
 */
const HEADLESS_ACTION_TYPES = new Set(['script', 'api', 'flow']);

/**
 * [#15444] The one row-level `operation` the spec admits (`ActionSchema.
 * operation`, `z.enum(['update'])` — #14092). Deliberately NOT a member of
 * {@link HEADLESS_ACTION_TYPES}: `operation` is not a type, and adding
 * `'update'` there would be the member spelling the ruling rejected. What
 * learns `operation` is the READER below. Spelled locally rather than imported
 * from `@objectstack/runtime`'s `DECLARATIVE_UPDATE_OPERATION`: this package is
 * authoring-time (`spec`, `formula`, `sdui-parser`) and does not depend on the
 * runtime at all — taking that dependency to reach one string would invert the
 * layering. The coupling that matters is behavioural, and it is pinned: the
 * predicate below must keep answering what the runtime's listing door answers.
 */
const DECLARATIVE_UPDATE_OPERATION = 'update';

/**
 * Would the runtime materialise an `action_<name>` tool for this action?
 *
 * Mirrors the STATIC half of the runtime's `actionSkipReason` (ADR-0011
 * opt-in + the headless-path checks). The runtime additionally checks
 * service wiring (is the automation service up?), which is not knowable at
 * authoring time and is deliberately not modelled here — this predicate is
 * about "did the author wire it", not "is the server configured".
 *
 * Getting this wrong in the permissive direction is worse than having no
 * rule: an author who names `action_foo` for a `type:'modal'` action would
 * be told the reference resolves, and would ship a skill whose instructions
 * promise a capability the agent can never call — the exact failure this
 * rule exists to catch.
 */
function materialisesAsTool(action: AnyRec): boolean {
  const ai = action.ai;
  if (!ai || typeof ai !== 'object') return false;
  const aiRec = ai as AnyRec;
  // ADR-0011 — opt-in, and `description` is the LLM-facing contract the
  // spec requires whenever `exposed` is true.
  if (aiRec.exposed !== true) return false;
  if (!strName(aiRec.description)) return false;

  // [#15444] `operation` before `type`, the precedence the runtime door reads
  // (`isDeclarativeUpdateAction` — #15079, ruling #14092). The declarative
  // single-record field write materialises a tool with NEITHER a `target` nor
  // a `body`: `ActionSchema` refuses both beside `operation: 'update'` because
  // the platform action route performs the write. The `script` arm below
  // therefore answers `false` for it — the exact divergence #15079 closed on
  // the runtime side, which lists it — and this rule would then report a
  // resolvable `action_<name>` reference as fictional, and name the action in
  // the near-miss hint as one that "never materialises".
  if (action.operation === DECLARATIVE_UPDATE_OPERATION) return true;
  const type = strName(action.type);
  if (!type || !HEADLESS_ACTION_TYPES.has(type)) return false;
  // `script` can carry either a named handler or an inline body; `api` and
  // `flow` are dispatched by target.
  if (type === 'script') return Boolean(action.target || action.body);
  return Boolean(action.target);
}

/**
 * Every declared action with the object it is bound to: a top-level action's
 * own `objectName` (absent for a global one), and for an action written on an
 * object its own `objectName`, else that object's name — the registration key
 * the runtime binds it under (`collectBundleActions`, `@objectstack/runtime`).
 *
 * The sibling reader `actionObjectBinding` (`validate-action-body-writes.ts`)
 * also reads the legacy `object` alias first, as `collectBundleActions` does.
 * It is not reused here: it is module-private to that rule, and `ActionSchema`
 * renames `object` to `objectName` at parse, so the two readers differ only on
 * an unparsed stack carrying the alias, where naming a tool from an alias would
 * be the consumer-side tolerance Contract-first refuses.
 */
function eachDeclaredAction(stack: AnyRec, visit: (action: AnyRec, name: string, objectName?: string) => void): void {
  const walk = (actions: unknown, holder?: string) => {
    for (const action of recordsOf(actions)) {
      const name = strName(action.name);
      if (name) visit(action, name, strName(action.objectName) ?? holder);
    }
  };
  walk(stack.actions);
  for (const obj of recordsOf(stack.objects)) walk(obj.actions, strName(obj.name));
}

/**
 * Both names a claim may spell an action's tool with: spec's
 * `actionToolName` (`action_<object>__<action>` when object-bound) and the
 * legacy `action_<action>` the cloud runtime still resolves.
 */
function actionToolNames(name: string, objectName?: string): string[] {
  return [actionToolName({ name, objectName }), legacyActionToolName({ name })];
}

/**
 * The set of tool names resolvable from this stack for EVERY skill: declared
 * tool records ∪ the platform registry ∪ the materialised action family, in
 * both spellings ({@link actionToolNames}). The MCP door's tools join it per
 * skill ({@link offeredOverMcp}).
 */
function collectToolUniverse(stack: AnyRec): Set<string> {
  const universe = new Set<string>(PLATFORM_PROVIDED_TOOL_NAMES);

  for (const tool of recordsOf(stack.tools)) {
    const n = strName(tool.name);
    if (n) universe.add(n);
  }

  eachDeclaredAction(stack, (action, name, objectName) => {
    if (!materialisesAsTool(action)) return;
    for (const tool of actionToolNames(name, objectName)) universe.add(tool);
  });

  return universe;
}

/**
 * The materialised action tools under the spelling this rule OFFERS an author
 * (a near-miss suggestion, the names a refused wildcard stands for): spec's
 * `actionToolName`, so `action_<object>__<action>` for an object-bound action.
 * The legacy `action_<action>` alias still resolves ({@link actionToolNames})
 * and is never offered.
 */
interface MaterialisedActionTools {
  /**
   * The names to offer for a resolvable name an author CLAIMED exactly: the
   * qualified names it is the legacy alias of, else the name itself. A legacy
   * spelling that is also a name of its own (a top-level action's tool, a tool
   * record, a platform tool) is that one tool, and is offered as itself.
   */
  qualifiedOf(name: string): readonly string[];
  /**
   * The names to offer for a resolvable name a WILDCARD reached. The runtime
   * expands a wildcard over every tool its prefix reaches, so a legacy
   * spelling that is also a name of its own stands for both: its own tool and
   * the qualified name of each object-bound action it is the legacy alias of.
   * Any other name answers as {@link qualifiedOf} does.
   */
  reachedBy(name: string): readonly string[];
}

function collectMaterialisedActionTools(stack: AnyRec, declaredNames: ReadonlySet<string>): MaterialisedActionTools {
  const qualifiedNames = new Set<string>();
  const byLegacy = new Map<string, string[]>();
  eachDeclaredAction(stack, (action, name, objectName) => {
    if (!materialisesAsTool(action)) return;
    const tool = actionToolName({ name, objectName });
    qualifiedNames.add(tool);
    const legacy = legacyActionToolName({ name });
    // A legacy spelling that is also a top-level action's own name, a tool
    // record or a platform tool is a name in its own right, not an alias.
    if (legacy === tool) return;
    const qualified = byLegacy.get(legacy) ?? [];
    if (!qualified.includes(tool)) qualified.push(tool);
    byLegacy.set(legacy, qualified);
  });
  // The alias map is kept whole: an exact claim on a name of its own is that
  // one tool, a wildcard that reaches it is also every action it aliases.
  const ownNames = new Set<string>([...qualifiedNames, ...declaredNames]);
  return {
    qualifiedOf: (name) => (ownNames.has(name) ? [name] : (byLegacy.get(name) ?? [name])),
    reachedBy: (name) => {
      const aliased = byLegacy.get(name);
      if (aliased === undefined) return [name];
      return ownNames.has(name) ? [name, ...aliased] : aliased;
    },
  };
}

/**
 * Actions that exist but are NOT AI-exposed, for the near-miss hint, keyed by
 * either tool name a claim may spell them with ({@link actionToolNames}):
 * naming `action_foo` or `action_obj__foo` when `foo` exists but never
 * materialises is a different mistake from naming something fictional, and
 * deserves a different fix.
 */
function collectUnexposedActionTools(stack: AnyRec): Map<string, string> {
  const byTool = new Map<string, string>();
  eachDeclaredAction(stack, (action, name, objectName) => {
    if (materialisesAsTool(action)) return;
    for (const tool of actionToolNames(name, objectName)) byTool.set(tool, name);
  });
  return byTool;
}

/**
 * Can this skill be offered over MCP, where the door's tools are served?
 * `mcpPrompt: false` keeps a skill off every MCP connection whatever its
 * binding (`SkillSchema.mcpPrompt`), so it runs only in the in-product agents,
 * which have none of the door's tools that no cloud AI package registers
 * (`run_action`, `read_file`, …). Seat ruling on the contract review of this
 * rule's MCP widening: `mcpPrompt !== false` is the whole condition (no
 * `instructions` test).
 */
function offeredOverMcp(skill: AnyRec): boolean {
  return skill.mcpPrompt !== false;
}

/**
 * The `ask` product's data tools (`PLATFORM_TOOLS_BY_PACKAGE['service-ai']`)
 * the MCP door does not register: in-product only. A skill offered over MCP
 * whose binding names one is withheld from `prompts/list` on every MCP
 * connection. The `build` product's tools are deliberately not here: a host
 * may serve them over MCP through its authoring family, under
 * `metadata:write`, so a binding naming one is not withheld everywhere.
 */
const ASK_TOOLS_THE_MCP_DOOR_LACKS: ReadonlySet<string> = new Set(
  (PLATFORM_TOOLS_BY_PACKAGE['service-ai'] ?? []).filter((name) => !MCP_DOOR_TOOL_NAMES.includes(name)),
);

/**
 * Would the MCP door project this skill as a prompt, given a connection that
 * served its binding? Only an active skill offered over MCP that carries
 * `instructions` is projected (`projectSkillPrompt`, `@objectstack/mcp`); a
 * skill that is not projected loses nothing to a binding MCP cannot serve.
 */
function projectedOverMcp(skill: AnyRec): boolean {
  if (!offeredOverMcp(skill) || skill.active === false) return false;
  return typeof skill.instructions === 'string' && skill.instructions.trim() !== '';
}

/**
 * [ADR-0150 D3; its `ai_context` addendum, reader 2] What a skill's `context`
 * resolves to, by the one rule (`resolvePackageScopedHolders`,
 * `@objectstack/metadata-core`) the MCP skill prompt resolves it with
 * (`skillPromptRecordContext`, `@objectstack/mcp`), ⛔ never a local copy of it.
 *
 * - **The caller** is the stack's own package (`manifest.id`), or a caller
 *   with no package when the stack names none.
 * - **The holders** of the name: the stack itself when its own `aiContexts`
 *   carry it (its package, or the environment for a stack with no package),
 *   and every other package of the artifact's `packages[]` whose body ships a
 *   pack of that name.
 * - **The closure** is `packageResolutionClosure` (the save door's walk plus
 *   every `sys` package) over the artifact's packages as the registry: the
 *   closure the CLI's per-package pass hands each package's stack
 *   (`packageBodyAsStack`, ADR-0130 D4).
 *
 * So a pack a declared dependency in the artifact ships resolves (step 2), a
 * sibling package outside the closure is refused with the rule's own remedy,
 * and two holders the rule cannot pick between are refused naming both. A
 * dependency the artifact does not carry ships nothing this stack can read:
 * its pack answers `not-found` here, and the finding says so.
 */
function skillContextResolver(
  stack: AnyRec,
  ownPackNames: ReadonlySet<string>,
): (context: string) => PackageScopedResolution<true> {
  const manifest = stack.manifest;
  const ownManifest = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? (manifest as AnyRec) : undefined;
  const ownId = strName(ownManifest?.id) ?? null;
  const byId = new Map<string, { manifest: AnyRec }>();
  if (ownId !== null && ownManifest) byId.set(ownId, { manifest: ownManifest });
  const holdersOf = new Map<string, Set<string>>();
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    const id = strName((body as AnyRec).id);
    if (!id || id === ownId || byId.has(id)) continue;
    byId.set(id, { manifest: body as AnyRec });
    for (const pack of recordsOf((body as AnyRec).aiContexts)) {
      const name = strName(pack.name);
      if (!name) continue;
      const holders = holdersOf.get(name) ?? new Set<string>();
      holders.add(id);
      holdersOf.set(name, holders);
    }
  }
  const registry: PackageClosureRegistry = {
    getPackage: (id) => byId.get(id),
    getAllPackages: () => [...byId.values()],
  };
  const closureOf = (callerPackageId: string) => packageResolutionClosure(registry, callerPackageId);
  return (context) => {
    const holders: Array<readonly [string | null, true]> = [];
    if (ownPackNames.has(context)) holders.push([ownId, true]);
    for (const id of holdersOf.get(context) ?? []) holders.push([id, true]);
    return resolvePackageScopedHolders<true>(
      { type: 'ai_context', name: context, callerPackageId: ownId },
      packageScopedHolderSource(holders),
      closureOf,
    );
  };
}

/**
 * The verdict and fix for a `context` the rule REFUSED: a pack another package
 * of the artifact ships, held only outside the skill's package closure, or held
 * by two holders the rule cannot pick between. One line each (#22161); the
 * rule's own refusal sentence (`packageScopedRefusalMessage`) is the long form.
 *
 * The fix for two holders names the caller the rule judged for. A stack with a
 * package (`ambiguous-in-closure`) is told to keep one pack in reach of it; a
 * stack that names none (`ambiguous-in-environment`) has no package to be in
 * reach of, so its fix names the artifact's packages, which hold the two.
 */
function contextRefusalFinding(
  context: string,
  refusal: Extract<PackageScopedResolution<true>, { status: 'refused' }>,
): { message: string; hint: string } {
  const holders = refusal.candidates
    .map((c) => (c.kind === 'package' ? `"${c.packageId}"` : c.kind === 'environment' ? 'the stack' : c.kind))
    .join(', ');
  const outside = refusal.reason === 'outside-closure';
  const noCallerPackage = refusal.reason === 'ambiguous-in-environment';
  return {
    message:
      `\`context\` pack "${context}" is held ${outside ? 'only outside this package\'s dependency closure' : 'by more than one holder in reach'} ` +
      `(${holders}): the MCP prompt takes no record and ${GET_RECORD_CONTEXT_TOOL_NAME} is refused.`,
    hint: outside
      ? 'Declare a dependency on the package that ships the pack (ADR-0141), or name a pack the stack defines'
      : noCallerPackage
        ? 'Keep one pack of that name across the artifact\'s packages, or name another pack'
        : 'Keep one pack of that name in reach of this package, or name another pack',
  };
}

/**
 * [ADR-0160 D8; D1 "Advisory reports", point 1's third condition] A skill's
 * context-pack reference, judged against the stack's own packs
 * (`stack.aiContexts`). Two verdicts, each a `warning`:
 *
 * - {@link AI_SKILL_CONTEXT_UNKNOWN}: `context` resolves to no pack by the
 *   rule the MCP skill prompt resolves it with ({@link skillContextResolver}:
 *   ADR-0150 D3 over the stack's own packs and those of the artifact's
 *   `packages[]`, in the skill's package closure). Where no holder has it, the
 *   prompt lists no record argument; no other pack is substituted (D8).
 * - {@link AI_SKILL_CONTEXT_OMITTED}: the skill binds `get_record_context`
 *   (by name or a matching wildcard) and declares no `context`, and some object
 *   has more than one pack. The call it makes without `context` on such an
 *   object is refused, listing the candidates (D4); the configuration is
 *   legal, so this is advisory.
 *
 * A stack is one holder here: the pack names it declares are the ones its own
 * skills resolve to first (ADR-0150 D3 step 1). A pack another package of the
 * artifact ships resolves when that package is in the skill's package closure
 * (step 2), and is refused, naming the remedy, when it is not.
 */
export function validateAiSkillContext(stack: AnyRec): AiToolRefFinding[] {
  const findings: AiToolRefFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const packNames = new Set<string>();
  const packsByObject = new Map<string, string[]>();
  for (const pack of recordsOf(stack.aiContexts)) {
    const name = strName(pack.name);
    if (!name) continue;
    packNames.add(name);
    const object = strName(pack.object);
    if (!object) continue;
    const names = packsByObject.get(object) ?? [];
    if (!names.includes(name)) names.push(name);
    packsByObject.set(object, names);
  }
  const severalPacks = [...packsByObject].filter(([, names]) => names.length > 1);

  const skills = recordsOf(stack.skills);
  let resolveContext: ((context: string) => PackageScopedResolution<true>) | undefined;
  for (let si = 0; si < skills.length; si++) {
    const skill = skills[si];
    const skillName = strName(skill.name) ?? `#${si}`;
    const context = strName(skill.context);
    if (context !== undefined) {
      resolveContext ??= skillContextResolver(stack, packNames);
      const resolution = resolveContext(context);
      if (resolution.status === 'resolved') continue;
      findings.push({
        severity: 'warning',
        rule: AI_SKILL_CONTEXT_UNKNOWN,
        where: `skill "${skillName}" · context`,
        path: `skills[${si}].context`,
        ...(resolution.status === 'refused'
          ? contextRefusalFinding(context, resolution)
          : {
              message:
                `\`context\` pack "${context}" is not in this stack's \`aiContexts\`: unless a dependency ships it, ` +
                `the MCP prompt takes no record and ${GET_RECORD_CONTEXT_TOOL_NAME} is refused.` +
                suggestName(context, packNames),
              hint: 'Name a pack the stack defines under `aiContexts` or one a dependency package ships (check the spelling), or remove `context`',
            }),
      });
      continue;
    }
    if (!skillBindsRecordContextTool(skill.tools)) continue;
    // One finding per such object: each names its own packs.
    for (const [object, names] of severalPacks) {
      findings.push({
        severity: 'warning',
        rule: AI_SKILL_CONTEXT_OMITTED,
        where: `skill "${skillName}" · context`,
        path: `skills[${si}]`,
        message:
          `The skill binds ${GET_RECORD_CONTEXT_TOOL_NAME} without \`context\`, and object '${object}' has ` +
          `${names.length} packs (${names.join(', ')}), so its call there without a pack name is refused`,
        hint: 'Set `context` to the pack this skill works from',
      });
    }
  }
  return findings;
}

/**
 * {@link AI_SKILL_ANSWERS_FROM_UNKNOWN}, a `warning`: an `answersFrom` entry
 * names an object the stack does not define, or a field that object does not
 * have. No read can then count for it, so reading the records it meant still
 * sends the turn to the search. An object a dependency package ships is not in
 * the stack, hence a warning.
 */
export function validateAiSkillAnswersFrom(stack: AnyRec): AiToolRefFinding[] {
  const findings: AiToolRefFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  const skills = recordsOf(stack.skills);
  if (!skills.some((s) => Array.isArray(s.answersFrom))) return findings;
  const fieldsOf = new Map<string, Set<string>>();
  for (const object of recordsOf(stack.objects)) {
    const name = strName(object.name);
    if (!name) continue;
    const fields = object.fields;
    fieldsOf.set(name, new Set(
      Array.isArray(fields)
        ? recordsOf(fields).map((f) => strName(f.name)).filter((n): n is string => n !== undefined)
        : fields && typeof fields === 'object' ? Object.keys(fields) : [],
    ));
  }
  skills.forEach((skill, si) => {
    const skillName = strName(skill.name) ?? `#${si}`;
    recordsOf(skill.answersFrom).forEach((entry, ei) => {
      const object = strName(entry.object);
      if (!object) return;
      const where = `skill "${skillName}" · answersFrom`;
      const path = `skills[${si}].answersFrom[${ei}]`;
      const known = fieldsOf.get(object);
      if (!known) {
        findings.push({
          severity: 'warning', rule: AI_SKILL_ANSWERS_FROM_UNKNOWN, where, path: `${path}.object`,
          message: `Object '${object}' is not in this stack, so no read of it counts as reading the answer's text.${suggestName(object, fieldsOf.keys())}`,
          hint: 'Name an object the stack defines (check the spelling), or one a dependency package ships',
        });
        return;
      }
      (Array.isArray(entry.fields) ? entry.fields : []).forEach((field, fi) => {
        if (typeof field !== 'string' || known.has(field)) return;
        findings.push({
          severity: 'warning', rule: AI_SKILL_ANSWERS_FROM_UNKNOWN, where, path: `${path}.fields[${fi}]`,
          message: `Object '${object}' has no field '${field}', so no read can return it.${suggestName(field, known)}`,
          hint: 'Name the field that holds the text',
        });
      });
    });
  });
  return findings;
}

/** The longest verdict line this rule prints (the one-line verdicts of #22161). */
const VERDICT_LINE_BUDGET = 200;

/**
 * [#31531] The verdict for a name that resolves nowhere, with its near-miss
 * candidates when there are any. Under the qualified action spelling every
 * name may run to 64 characters (`AI_TOOL_NAME_MAX_LENGTH`), and a legacy
 * `action_<action>` hit offers one qualified name per object that declares the
 * action, which pushes the full sentence past {@link VERDICT_LINE_BUDGET}.
 * Then the line shows as many candidates as fit, each under the longest
 * wording that still holds them, and `(+N more)` for the rest. Every name
 * shown stays whole, since the author acts on it; the ladder the full
 * sentence names is `os explain ai-skill-tool-unresolved`.
 */
function unresolvedVerdict(ref: string, candidates: readonly string[]): string {
  const wordings = [
    `Tool "${ref}" resolves to no stack, platform or materialised action tool, so the ` +
      'runtime drops it and the agent cannot call it.',
    `Tool "${ref}" resolves to no tool, so the runtime drops it.`,
    `Tool "${ref}" resolves to no tool.`,
  ];
  let line = '';
  for (let shown = candidates.length; shown >= Math.min(1, candidates.length); shown--) {
    for (const wording of wordings) {
      line = wording + didYouMean(candidates, shown);
      if (line.length <= VERDICT_LINE_BUDGET) return line;
    }
  }
  // Only a claim longer than any tool name can be gets here: it stays whole.
  return line;
}

/**
 * [#31531] The verdict for a claim naming an action that exists but never
 * materialises. Under the qualified spelling the claim already carries the
 * action name, so a 64-character claim and its action name push the full
 * sentence past {@link VERDICT_LINE_BUDGET}; only then does the fixed wording
 * shrink, and both names stay whole.
 */
function unexposedVerdict(ref: string, action: string): string {
  const full =
    `Tool "${ref}" names action "${action}", which does not become an AI tool (it needs ` +
    `\`ai.exposed\` and a headless path), so the runtime drops the reference`;
  if (full.length <= VERDICT_LINE_BUDGET) return full;
  return `Tool "${ref}" names action "${action}", which is not an AI tool, so the runtime drops it`;
}

/**
 * [#38951 comment 7506563293, ruling 2] The verdict for a trailing-wildcard
 * entry in an app (package) skill. It names the entry; `where` names the skill.
 */
function wildcardVerdict(ref: string): string {
  return (
    `Tool family "${ref}" is a wildcard, and an app skill names each tool it grants one by one, so an admin ` +
    'can read what the skill lets the assistant do'
  );
}

/**
 * The fix for a refused wildcard: the names it matches today, in the spelling
 * this rule offers (`MaterialisedActionTools`), as many as fit in one line of
 * at most {@link VERDICT_LINE_BUDGET} characters, then how many more; or, when
 * it matches nothing, the two spellings a tool is named by.
 */
function wildcardFix(ref: string, matches: readonly string[]): string {
  if (matches.length === 0) {
    return (
      `Replace "${ref}" with each tool the skill calls: an action's qualified name ` +
      '(`action_<object>__<action>`) or a tool record\'s name'
    );
  }
  const head = `Replace "${ref}" with each tool it stands for: `;
  const shown: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const rest = matches.length - (i + 1);
    const line = head + [...shown, matches[i]].map((m) => `"${m}"`).join(', ') + (rest > 0 ? `, and ${rest} more` : '');
    if (line.length > VERDICT_LINE_BUDGET && shown.length > 0) break;
    shown.push(matches[i]);
  }
  const more = matches.length - shown.length;
  return head + shown.map((m) => `"${m}"`).join(', ') + (more > 0 ? `, and ${more} more` : '');
}

/**
 * Validate every `skill.tools[]` reference in a stack, and each skill's
 * context-pack reference ({@link validateAiSkillContext}). Returns findings
 * (empty = clean).
 */
export function validateAiToolReferences(stack: AnyRec): AiToolRefFinding[] {
  const findings: AiToolRefFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const shared = collectToolUniverse(stack);
  const withMcpDoorTools = new Set<string>([...shared, ...MCP_DOOR_TOOL_NAMES]);
  const unexposedActions = collectUnexposedActionTools(stack);
  const declaredNames = new Set<string>([...PLATFORM_PROVIDED_TOOL_NAMES, ...MCP_DOOR_TOOL_NAMES]);
  for (const tool of recordsOf(stack.tools)) {
    const n = strName(tool.name);
    if (n) declaredNames.add(n);
  }
  const actionTools = collectMaterialisedActionTools(stack, declaredNames);

  const skills = recordsOf(stack.skills);
  for (let si = 0; si < skills.length; si++) {
    const skill = skills[si];
    const skillName = strName(skill.name) ?? `#${si}`;
    const refs = Array.isArray(skill.tools) ? skill.tools : [];
    const overMcp = offeredOverMcp(skill);
    const universe = overMcp ? withMcpDoorTools : shared;
    const projected = projectedOverMcp(skill);
    const optional = optionalSkillTools(skill);

    for (let ti = 0; ti < refs.length; ti++) {
      const ref = strName(refs[ti]);
      if (!ref) continue;
      if (ref.endsWith('*')) {
        // Refused before it is resolved: whatever it matches, the skill does
        // not say which tools it grants. Each match is offered in the spelling
        // this rule offers, so a legacy `action_<action>` alias stands for the
        // qualified name of every object-bound action it aliases: the runtime
        // expands `action_convert_*` over those actions' tools too. A match
        // that is also a name of its own (`action_close` beside
        // `crm_case.close`) stands for both (`reachedBy`).
        const prefix = ref.slice(0, -1);
        const matches = [
          ...new Set([...universe].filter((name) => name.startsWith(prefix)).flatMap((name) => actionTools.reachedBy(name))),
        ].sort();
        findings.push({
          severity: 'error',
          rule: AI_SKILL_TOOL_WILDCARD,
          where: `skill "${skillName}" · tools`,
          path: `skills[${si}].tools[${ti}]`,
          message: wildcardVerdict(ref),
          hint: wildcardFix(ref, matches),
        });
        continue;
      }
      if (universe.has(ref)) {
        // A name the in-product agents serve and no MCP connection does: the
        // skill resolves, and is withheld from every MCP `prompts/list`,
        // unless it marks the tool as one it can do without.
        if (projected && !optional.has(ref) && ASK_TOOLS_THE_MCP_DOOR_LACKS.has(ref)) {
          findings.push({
            severity: 'warning',
            rule: AI_SKILL_TOOL_UNRESOLVED,
            where: `skill "${skillName}" · tools`,
            path: `skills[${si}].tools[${ti}]`,
            message:
              `Tool "${ref}" is served by the in-product agents but by no MCP connection, so MCP withholds ` +
              'this skill from `prompts/list` and its instructions never reach an MCP client',
            hint:
              'Set `mcpPrompt: false` if the skill is for the in-product agents only, add ' +
              `"${ref}" to \`optionalTools\` if it can do without it, or bind a tool the MCP door serves`,
          });
        }
        continue;
      }

      // A name the MCP door serves, on a skill its owner keeps out of MCP: it
      // would resolve for the same skill offered there, so the verdict says
      // that instead of calling the name fictional.
      const mcpOnly = !overMcp && withMcpDoorTools.has(ref);
      // The distinct, high-frequency case: the action EXISTS but never
      // materialises. "Fictional name" and "real action that isn't exposed"
      // need different fixes, so they get different messages.
      const unexposed = unexposedActions.get(ref);

      findings.push({
        severity: 'warning',
        rule: AI_SKILL_TOOL_UNRESOLVED,
        where: `skill "${skillName}" · tools`,
        path: `skills[${si}].tools[${ti}]`,
        // [#22161] One verdict sentence per arm, opening on the tool (`where`
        // names the skill); the resolution ladder, when an action materialises
        // as a tool and why it only warns are `os explain ai-skill-tool-unresolved`.
        message: mcpOnly
          ? `Tool "${ref}" resolves only for a skill offered over MCP, and ` +
            `this skill sets \`mcpPrompt: false\`, so the in-product agents it runs in have no such tool`
          : unexposed
            ? unexposedVerdict(ref, unexposed)
            : unresolvedVerdict(ref, suggest(ref, universe, actionTools)),
        // [#22161] One remedy line per arm. That a UI-only action stays
        // human-driven by design, the ADR-0109 default path, the family
        // prefixes the runtime materialises (written out there and held to
        // `PLATFORM_TOOL_FAMILY_PREFIXES` by this rule's test) and the
        // runtime-plugin exception are `os explain ai-skill-tool-unresolved`.
        // [#31531] The back-it line does not repeat the claim, which the
        // verdict already names: under the qualified spelling a 64-character
        // claim is a normal input, and echoing it ran the line past 200.
        hint: mcpOnly
          ? `Drop \`mcpPrompt: false\` if the skill is written for MCP clients, or remove "${ref}" and ` +
            `the instructions that mention it`
          : unexposed
            ? `Opt "${unexposed}" in with \`ai: { exposed: true, description: '…' }\` and a headless type, or ` +
              `drop the reference and have the instructions recommend the UI action`
            : 'Back it with an opted-in action (`ai.exposed: true`) or a registered platform tool, or ' +
              'remove it and the instructions that mention it',
      });
    }
  }

  findings.push(...validateAiSkillContext(stack));
  findings.push(...validateAiSkillAnswersFrom(stack));
  return findings;
}
