// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 amendment, "Who enforces what, by milestone", the M2 lint row]
 * The authoring checks on a tool record's `binding` that the parse cannot
 * make, because each needs the TARGET the binding names.
 *
 * `ToolSchema` (`@objectstack/spec/ai`) already refuses, at parse: a record
 * with no `binding` (A4), a record under a reserved name ("The `binding`
 * shape", reserved names), an `input` value that is an object or array
 * constant, a `{ param }` naming a parameter the record does not declare, and
 * a record-level `objectName` the action binding does not carry (point 1).
 * Those are not repeated here. What only a reader of the stack can answer:
 *
 * - {@link AI_TOOL_BINDING_TARGET_UNKNOWN} (`error`): the binding names no
 *   action or flow in the record's reach. An `action` binding without
 *   `objectName` names a top-level action and nothing else (A8): an
 *   object-bound action of that name is not its target, and the fix line names
 *   the `objectName` to write. A top-level action is one declared under an
 *   object-less owner key (none, `'global'` or `'*'`), and owner keys match as
 *   the tool-record door matches them, so a binding the door runs is never
 *   refused here (`bindingNamesOwner`). In a pair (`<app id>.custom`, ADR-0146 D3)
 *   whose base app is not there to read (the artifact does not carry it, or,
 *   at the publish door, the environment has not installed it), the base's
 *   targets cannot be read, so the verdict is a `warning` there.
 * - {@link AI_TOOL_BINDING_TARGET_OUT_OF_REACH} (`error`): the target exists,
 *   in another package of the artifact the record cannot reach. The reach is
 *   the record's own package (A1), and for a record in an app's pair the pair
 *   together with its base app (A9, the relation `isPairOf` answers). A
 *   declared dependency widens nothing, and a platform package (scope `system`
 *   or `cloud`) is never in reach (G-g): not from another package, not from
 *   its own pair, and not from a record the platform package holds itself,
 *   whose own targets are refused here as out of reach.
 * - {@link AI_TOOL_BINDING_NOT_HEADLESS} (`error`): an `action` target with no
 *   headless invocation path. The tool-record door forwards through the action
 *   door's own admission, whose type and invokability checks run (A10), so a
 *   `url` / `modal` / `form` action, an off-origin `api` action, or a `script`
 *   or `flow` action with nothing to run is refused at its every call.
 * - {@link AI_TOOL_BINDING_INPUT_UNSOURCED} (`error`): an input the target
 *   action requires that has no source. A source is an entry of
 *   `binding.input`, or the record's own parameter of the same name, which the
 *   door passes through ("What `input` does not name"), unless a `{ param }`
 *   entry already consumes that parameter: the door (`mapToolRecordInput`)
 *   never passes a mapped parameter a second time under its own name. Without
 *   a source, the door forwards no value and the action's param contract
 *   (ADR-0104 D2) refuses every call.
 * - {@link AI_TOOL_BINDING_INPUT_UNKNOWN} (`error`): a `binding.input` key the
 *   target never takes. On an `action` target the key names no declared param
 *   and no dispatcher built-in (`ACTION_PARAM_BUILTIN_KEYS`), so the action
 *   door's strict param contract (ADR-0104 D2) refuses every call that carries
 *   it, a `{ param }` key whenever the model supplies its value. An action that
 *   declares no `params` and has a handler keeps the D2 pass-through, so only a
 *   near-miss of a built-in (`selectedIds`) is judged there, as the door judges
 *   it; a declarative `operation: 'update'` takes exactly its declared `params`,
 *   none when it declares none. On a `flow` target the key names no variable
 *   the flow declares `isInput`: the engine binds a start param only to such a
 *   variable, so the value is dropped and the run never reads it. A flow that
 *   declares no input takes no key, so every key is judged.
 *   An action bound to no object (a top-level action) takes no record key:
 *   the door refuses `recordId` and `_selectedIds` on it before its param
 *   contract (`objectLessActionRecordKeyFailure`), built-ins or not, so a key
 *   of either that carries a value (anything but a `null` or `''` constant)
 *   is refused there too.
 * - {@link AI_TOOL_BINDING_MCP_UNNARROWED} (`warning`): a record that fixes an
 *   `input` value (a constant, or `{ context: 'current_user' }`), or declares
 *   a policy key, on an action that also declares `ai.exposed`. The record
 *   narrows the in-product tool only: the MCP action tools answer from the
 *   action's own `ai.exposed` and run the action itself (A12), so over MCP
 *   the action runs un-narrowed, and unconfirmed by the record's
 *   `requiresConfirmation`. On an `action` binding that key is the one policy
 *   key the parse lets through (`effect` is refused there, "Policy fields");
 *   it is not reported when the action declares its own
 *   `ai.requiresConfirmation: true`, which the MCP `run_action` door asks too,
 *   so MCP confirms the call either way.
 * - {@link AI_TOOL_EFFECT_READ_FLOW_WRITES} (`warning`): a record that declares
 *   `effect: 'read'` on a flow holding a node of a type in
 *   `FLOW_WRITE_NODE_TYPES` (`validate-flow-node-writes.ts`), the nodes the
 *   lint already walks as record writes, region nodes included. The
 *   tool-record door reads the record's key as the flow's effect ("Policy
 *   fields"): a `read` call of a flow of the record's own package runs without
 *   the asking person's confirmation. A warning, not an error: the writing
 *   node may sit on a branch the call never takes, which only the author
 *   knows.
 *
 * A `connector` binding (and its `rest` `method` and `path` constants) is
 * M3's and is refused at parse today.
 *
 * ## Which stack is the record's package
 *
 * The stack the rule is handed. `os validate`, `os lint` and `os build` run
 * the authoring rules once per package of an artifact (`packageBodyAsStack`,
 * ADR-0130 D4: the package body as the stack, `manifest` its own, `packages[]`
 * the artifact's) and once over the union of the packages, and report the
 * findings of every pass, de-duplicated by `rule`, `where`, `path` and
 * `message` (severity is not in that key). The per-package pass is the one
 * that judges reach. The union pass cannot tell which package holds a record:
 * its `manifest` is the artifact's, and its collections are every package's
 * folded together. So a record a carried package holds is left to that
 * package's pass and the union pass says nothing of it; were it judged here,
 * a pair decided from the artifact's own id could turn the per-package
 * `warning` into an `error` (or the reverse) and the de-duplication would
 * keep the union's severity. The union pass judges only a record no carried
 * package holds, so it can only agree with the per-package pass or say less.
 * A stack is a package's pass when its `manifest` is one of the entries of
 * its own `packages[]` (`packageBodyAsStack` hands the entry's body itself),
 * which an artifact id equal to a package id cannot fake.
 *
 * ## The second door: the publish verdict
 *
 * The ADR's paragraph under its enforcement table gives the same checks a
 * second door: the publish verdict, for a record saved in an environment (an
 * MCP or `/meta` save, and every record of an app's pair, which exists only
 * there). Ruled A′ on objectstack#40552: on a `tool` write alone the host reads
 * the packages' actions, flows and objects (registry and stored rows folded,
 * the batch's own drafts on top) and hands them to this rule as a side input,
 * {@link AiToolRecordDoorReach}. The rule then judges the written record
 * against a stack it composes from that read exactly as `packageBodyAsStack`
 * composes a package's own pass: the record's package as the stack, every
 * other package read as an entry of `packages[]`. One rule, two doors, one
 * verdict. The per-write snapshot (`RuntimeStackContext`) is untouched, and
 * the ruling that keeps `actions` and `tools` out of it still governs `skill`
 * writes (the `validateAiToolReferences` note in `reference-integrity-suite.ts`).
 */

import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import { ACTION_PARAM_BUILTIN_KEYS } from '@objectstack/spec/ui';
import { isPairOf, type AppLookupManifest } from '@objectstack/metadata-core';

import { listNames, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { walkFlowNodes } from './flow-walk.js';
import { FLOW_WRITE_NODE_TYPES } from './validate-flow-node-writes.js';

/** The binding names no action or flow in the record's reach. */
export const AI_TOOL_BINDING_TARGET_UNKNOWN = 'ai-tool-binding-target-unknown';
/** The binding names a target another package of the artifact declares, outside the record's reach. */
export const AI_TOOL_BINDING_TARGET_OUT_OF_REACH = 'ai-tool-binding-target-out-of-reach';
/** The binding names an action with no headless invocation path. */
export const AI_TOOL_BINDING_NOT_HEADLESS = 'ai-tool-binding-not-headless';
/** An input the bound action requires has no source in the record. */
export const AI_TOOL_BINDING_INPUT_UNSOURCED = 'ai-tool-binding-input-unsourced';
/** A `binding.input` key names no param of the bound action, or no input of the bound flow. */
export const AI_TOOL_BINDING_INPUT_UNKNOWN = 'ai-tool-binding-input-unknown';
/** A record fixes an input of an action that is also AI-exposed, so MCP still runs it un-narrowed. */
export const AI_TOOL_BINDING_MCP_UNNARROWED = 'ai-tool-binding-mcp-unnarrowed';
/** A record declares `effect: 'read'` on a flow holding a record-write node. */
export const AI_TOOL_EFFECT_READ_FLOW_WRITES = 'ai-tool-effect-read-flow-writes';

export type AiToolRecordSeverity = 'error' | 'warning';

export interface AiToolRecordFinding {
  severity: AiToolRecordSeverity;
  rule: string;
  /** e.g. `tool "open_case" · binding`. */
  where: string;
  /** e.g. `tools[0].binding.name`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

/**
 * One package's targets as the publish door's host read them: what the package
 * declares that a binding can name. `actions` holds top-level actions and
 * object-bound ones alike (an object-bound one carries its `objectName`);
 * `objects` is read for a field-backed param's inherited `required` only.
 */
export interface AiToolRecordPackageTargets {
  /** The package id. */
  id: string;
  /** The installed manifest, as the pair lookup reads it (`type`, `scope`, `namespace`, `dependencies`). */
  manifest?: Readonly<Record<string, unknown>>;
  actions: readonly unknown[];
  flows: readonly unknown[];
  objects: readonly unknown[];
}

/**
 * The publish door's side input on a `tool` write (see "The second door"):
 * the written record's package, and every package whose targets the host read,
 * that package included. A package installed with nothing to bind (the pair's
 * base app with no actions, say) is listed with empty collections, so it reads
 * as read; a base app missing from the list reads as unreadable, a `warning`.
 */
export interface AiToolRecordDoorReach {
  /** The package the written record belongs to. */
  packageId: string;
  packages: readonly AiToolRecordPackageTargets[];
}

/**
 * The stack the publish door judges a record in: the record's package as the
 * stack (its manifest and its targets), every other package read as an entry
 * of `packages[]` whose body is its manifest with its targets, which is the
 * shape `packageBodyAsStack` hands the CLI's per-package pass.
 */
function doorStack(tools: unknown, door: AiToolRecordDoorReach): AnyRec {
  const bodyOf = (pkg: AiToolRecordPackageTargets): AnyRec => ({
    ...(pkg.manifest ?? {}),
    id: pkg.id,
    actions: [...pkg.actions],
    flows: [...pkg.flows],
    objects: [...pkg.objects],
  });
  const own = door.packages.find((pkg) => pkg.id === door.packageId);
  const ownBody = own ? bodyOf(own) : { id: door.packageId, actions: [], flows: [], objects: [] };
  const others = door.packages.filter((pkg) => pkg.id !== door.packageId).map((pkg) => ({ manifest: bodyOf(pkg) }));
  return {
    manifest: ownBody,
    actions: ownBody.actions,
    flows: ownBody.flows,
    objects: ownBody.objects,
    // The door's own pass is the package's: an entry whose body IS the
    // manifest marks it so ("Which stack is the record's package"). Without
    // it the stack reads as the union pass, which leaves unjudged a record
    // another package holds by name; an installed manifest is the package
    // body as the registry records it, so a code package that ships tool
    // records carries them as `tools` here, and a pair's record named like
    // one its base app ships would go unjudged.
    packages: [{ manifest: ownBody }, ...others],
    tools,
  };
}

function isRec(v: unknown): v is AnyRec {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The manifest scopes of a platform package: G-g opens nothing of one through a record. */
const PLATFORM_PACKAGE_SCOPES: readonly string[] = ['system', 'cloud'];

/** One declared action, with the object it is bound to (absent for a top-level action). */
interface DeclaredAction {
  action: AnyRec;
  name: string;
  objectName?: string;
}

/** What one package declares that a binding can name. */
interface PackageTargets {
  /** The package id, or `undefined` for a stack that names none. */
  id?: string;
  actions: DeclaredAction[];
  /** Each declared flow by name (the first declaration of a name), read for its `isInput` variables. */
  flows: Map<string, AnyRec>;
  /** The stack's own objects, for a field-backed param's inherited `required`. */
  objects: AnyRec[];
}

/**
 * Every action a stack or package body declares: `actions` (an entry's own
 * `objectName` binds it) and each object's `actions` (bound to the object
 * unless the entry names another) — the registration key the runtime binds an
 * action under (`collectBundleActions`, `@objectstack/runtime`), read the way
 * `validate-ai-tool-references.ts` reads it.
 */
export function targetsOf(body: AnyRec, id?: string): PackageTargets {
  const actions: DeclaredAction[] = [];
  const walk = (list: unknown, holder?: string) => {
    for (const action of recordsOf(list)) {
      const name = strName(action.name);
      if (name) actions.push({ action, name, objectName: strName(action.objectName) ?? holder });
    }
  };
  walk(body.actions);
  const objects = recordsOf(body.objects);
  for (const obj of objects) walk(obj.actions, strName(obj.name));
  const flows = new Map<string, AnyRec>();
  for (const flow of recordsOf(body.flows)) {
    const name = strName(flow.name);
    if (name && !flows.has(name)) flows.set(name, flow);
  }
  return { id, actions, flows, objects };
}

/**
 * The record's reach and what lies outside it, read off the stack: the stack's
 * own targets, the targets of every package of the artifact the stack's pair
 * relation reaches (A9), and the rest of the artifact's packages, which a
 * record cannot bind (A1). `baseUnread` is set when the stack is a pair whose
 * base app the artifact does not carry: its targets exist and cannot be read.
 */
interface Reach {
  own: PackageTargets;
  /** Base-app packages a pair record may bind (A9). */
  base: PackageTargets[];
  /** The artifact's other packages, outside the reach. */
  outside: PackageTargets[];
  baseUnread: boolean;
  /** The stack is a platform package (G-g): its own targets are outside every record's reach too. */
  ownPlatform: boolean;
}

function isPlatformPackage(body: AnyRec | undefined): boolean {
  return typeof body?.scope === 'string' && PLATFORM_PACKAGE_SCOPES.includes(body.scope);
}

/**
 * Whether a manifest is a platform package's (`scope` `system` or `cloud`),
 * for a rule outside this module that tells a platform package from a
 * customer one by the same reading: the agent declaration limb of
 * `validate-ai-agent-authoring.ts` (ADR-0164 point 1).
 */
export function isPlatformPackageManifest(manifest: unknown): boolean {
  return isRec(manifest) && isPlatformPackage(manifest);
}

function reachOf(stack: AnyRec): Reach {
  const manifest = isRec(stack.manifest) ? stack.manifest : undefined;
  const ownId = strName(manifest?.id);
  const own = targetsOf(stack, ownId);
  // G-g: a platform package's targets are in no record's reach, its own
  // records' included. The door refuses a platform package's record outright.
  const ownPlatform = isPlatformPackage(manifest);
  const carried = new Map<string, AnyRec>();
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!isRec(body)) continue;
    const id = strName(body.id);
    if (id && id !== ownId && !carried.has(id)) carried.set(id, body);
  }
  const installed = (id: string): AppLookupManifest | undefined =>
    (id === ownId ? manifest : carried.get(id)) as AppLookupManifest | undefined;
  const pair = ownId !== undefined && isCustomizationPackage(ownId);
  const base: PackageTargets[] = [];
  const outside: PackageTargets[] = [];
  for (const [id, body] of carried) {
    const platform = isPlatformPackage(body);
    if (pair && !ownPlatform && !platform && isPairOf(ownId, id, installed)) base.push(targetsOf(body, id));
    else outside.push(targetsOf(body, id));
  }
  const baseId = pair ? customizationBasePackageId(ownId) : null;
  return {
    own,
    base,
    outside,
    baseUnread: pair && !ownPlatform && (baseId === null || !carried.has(baseId)),
    ownPlatform,
  };
}

/**
 * The names of the tool records the artifact's carried packages hold, when
 * the stack is the union pass's (it carries `packages[]` and its `manifest`
 * is none of their bodies); `undefined` for a package's own pass or a stack
 * with no `packages[]`. See "Which stack is the record's package".
 */
export function recordsHeldByCarriedPackages(stack: AnyRec): Set<string> | undefined {
  const entries = packagesOf(stack);
  if (entries.length === 0) return undefined;
  if (entries.some((entry) => entry.manifest === stack.manifest)) return undefined;
  const held = new Set<string>();
  for (const entry of entries) {
    if (!isRec(entry.manifest)) continue;
    for (const record of recordsOf(entry.manifest.tools)) {
      const name = strName(record.name);
      if (name) held.add(name);
    }
  }
  return held;
}

/** A resolved `action` target: the action and the package that declares it. */
interface ResolvedAction {
  target: DeclaredAction;
  pkg: PackageTargets;
  /** Declared by the pair's base app rather than the record's own package. */
  fromBase: boolean;
}

/**
 * The owner key the runtime registers a top-level action under when it names
 * no object (`GLOBAL_ACTION_OBJECT_KEY`, `@objectstack/objectql`), the key
 * `standaloneActionOwnerKey` gives it; spelled here because this package does
 * not depend on objectql.
 */
const GLOBAL_OWNER_KEY = 'global';

/**
 * Does a binding's `objectName` name an action declared under `declared`, as
 * the tool-record door's `forwardAction` (`@objectstack/runtime`) matches its
 * declaration rows? A binding with no `objectName` names any action whose
 * owner key is object-less ({@link isObjectLessOwner}: absent, `'global'` or
 * `'*'`). A binding with one names exactly that owner key, where a top-level
 * action that declares no `objectName` is keyed `'global'`.
 */
function bindingNamesOwner(declared: string | undefined, objectName: string | undefined): boolean {
  if (objectName === undefined) return isObjectLessOwner(declared);
  return (declared ?? GLOBAL_OWNER_KEY) === objectName;
}

/**
 * The actions a binding names, by A8: `objectName` with `name` names the
 * action of that object and name; `name` alone names a top-level action (one
 * declared under an object-less owner key), never an object-bound one that
 * happens to bear the name. Owner keys match as {@link bindingNamesOwner}
 * says, which is how the door resolves them.
 */
export function actionsNamed(pkg: PackageTargets, name: string, objectName?: string): DeclaredAction[] {
  return pkg.actions.filter((a) => a.name === name && bindingNamesOwner(a.objectName, objectName));
}

/**
 * Same-origin `api` target: a path on this origin, the one shape the action
 * door forwards in-process. Spelled as the runtime's `isSameOriginApiTarget`
 * (`@objectstack/runtime`, `action-execution.ts`), which this package does not
 * depend on; its tests hold both verdicts.
 */
function isSameOriginApiTarget(target: unknown): boolean {
  if (typeof target !== 'string' || target.length < 2 || !target.startsWith('/')) return false;
  const second = target.charAt(1);
  return second !== '/' && second !== '\\';
}

/**
 * Does the action door have something to run for this action headlessly? The
 * static half of the runtime's `isHeadlessInvokableAction` and
 * `headlessActionTypeError` (`@objectstack/runtime`), read in their order:
 * `operation: 'update'` first (the platform performs that write), then `type`,
 * which defaults to `script` as the door reads it. Whether the automation
 * service is up for a `flow` action is the deployment's, not the author's.
 */
export function hasHeadlessInvocationPath(action: AnyRec): boolean {
  if (action.operation === 'update') return true;
  const type = strName(action.type) ?? 'script';
  if (type === 'script') return Boolean(action.target || action.body);
  if (type === 'flow') return Boolean(action.target);
  if (type === 'api') return isSameOriginApiTarget(action.target);
  return false;
}

/** Why an action has no headless path, for the verdict. */
function notHeadlessReason(action: AnyRec): string {
  const type = strName(action.type) ?? 'script';
  if (type === 'script') return 'a `script` action with neither a `target` handler nor a `body`';
  if (type === 'flow') return 'a `flow` action with no `target` flow';
  if (type === 'api') return 'an `api` action whose `target` is not a path on this origin, which the browser calls itself';
  return `a \`${type}\` action, which the renderer opens and the server has nothing to run for`;
}

/**
 * The required inputs of an action, as the action door resolves them
 * (`resolveDeclaredActionParams`, `@objectstack/runtime`): each param's `name`
 * (else its `field`), required when the param says so, and a field-backed
 * param that leaves `required` unset inherits the flag of the same-named field
 * on the action's own object, `objectOverride` or not, as the run door reads
 * it (`enforceActionParams` passes no object lookup). A param's
 * `defaultValue` is a dialog prefill the headless door never applies, so it
 * is not a source.
 */
function requiredInputs(target: DeclaredAction, pkg: PackageTargets): string[] {
  const required: string[] = [];
  for (const param of recordsOf(target.action.params)) {
    const fieldName = strName(param.field);
    const name = strName(param.name) ?? fieldName;
    if (!name) continue;
    let isRequired = param.required === true;
    if (param.required === undefined && fieldName) {
      // The run door resolves params with no object lookup, so a param's
      // `objectOverride` is not followed there: the field is the action's own
      // object's same-named field (`boundParamField`, `@objectstack/runtime`).
      const obj = pkg.objects.find((o) => strName(o.name) === target.objectName);
      const field = recordsOf(obj?.fields).find((f) => strName(f.name) === fieldName);
      isRequired = field?.required === true;
    }
    if (isRequired) required.push(name);
  }
  return required;
}

/** The record's own parameter names: `parameters.properties`' keys. */
function declaredParameters(tool: AnyRec): Set<string> {
  const parameters = isRec(tool.parameters) ? tool.parameters : undefined;
  const properties = parameters && isRec(parameters.properties) ? parameters.properties : undefined;
  return new Set(properties ? Object.keys(properties) : []);
}

/**
 * The record's parameters the door passes through under their own name: the
 * declared ones that no `{ param }` entry of `input` consumes. The door
 * (`mapToolRecordInput`, `@objectstack/runtime`) forwards a parameter a
 * `{ param }` entry maps only under that entry's key, never a second time under
 * its own, so a consumed parameter sources no same-named input.
 */
function passThroughParameters(tool: AnyRec, input: AnyRec): Set<string> {
  const consumed = new Set(Object.values(input)
    .filter((value): value is AnyRec => isRec(value) && typeof value.param === 'string')
    .map((value) => value.param as string));
  return new Set([...declaredParameters(tool)].filter((name) => !consumed.has(name)));
}

/** The `input` keys a record FIXES: a scalar constant, or the current-user reference. */
function fixedInputs(input: AnyRec): string[] {
  return Object.entries(input)
    .filter(([, value]) => !(isRec(value) && 'param' in value))
    .map(([key]) => key);
}

/**
 * The policy keys a record on an `action` binding declares that the MCP action
 * tools never read (A12): they run the action by its own declaration. `effect`
 * is refused at parse on an `action` binding ("Policy fields"), so
 * `requiresConfirmation` is the one key that reaches this rule there.
 */
const ACTION_BINDING_POLICY_KEYS: readonly string[] = ['requiresConfirmation'];

/** The policy keys a record declares on an action binding that MCP leaves unapplied to `action`. */
function unappliedPolicyKeys(tool: AnyRec, action: AnyRec): string[] {
  const ai = isRec(action.ai) ? action.ai : {};
  return ACTION_BINDING_POLICY_KEYS.filter((key) => {
    if (tool[key] === undefined) return false;
    // The MCP `run_action` door asks the action's own flag
    // (`actionConfirmationRefusal`, `@objectstack/runtime`), so an action that
    // confirms by itself is confirmed over MCP too: the key narrows nothing more.
    return !(key === 'requiresConfirmation' && ai.requiresConfirmation === true);
  });
}

/** The node types the lint walks as record writes (`validate-flow-node-writes.ts`). */
const WRITE_NODE_TYPES: ReadonlySet<string> = new Set(FLOW_WRITE_NODE_TYPES);

/** The first node of a flow whose type writes records, region nodes included; `undefined` for none. */
function firstWriteNode(flow: AnyRec): { type: string; label: string } | undefined {
  for (const walked of walkFlowNodes(flow, 'flow')) {
    const type = strName(walked.node.type);
    if (type !== undefined && WRITE_NODE_TYPES.has(type)) {
      return { type, label: strName(walked.node.label) ?? strName(walked.node.id) ?? type };
    }
  }
  return undefined;
}

/**
 * The `binding.input` keys an action target takes, as the action door judges
 * the bag (`enforceActionParams`, `@objectstack/runtime`): `accepts` is the
 * declared params' names (each param's `name`, else its `field`) and the
 * dispatcher built-ins; `passThrough` is set for an action that declares no
 * `params` and is not a declarative update, whose handler reads its bag
 * itself (ADR-0104 D2's boundary), where only a one-underscore near-miss of a
 * built-in is refused.
 */
interface AcceptedInputs {
  accepts: ReadonlySet<string>;
  passThrough: boolean;
  /**
   * The action is bound to no object, so the door refuses a call carrying a
   * record key ({@link OBJECT_LESS_RECORD_KEYS}) before its param contract
   * reads the bag, built-in or not, pass-through or not.
   */
  objectLess?: boolean;
  /** The declared names (built-ins aside), listed in the verdict and read for a near-miss hint. */
  known: readonly string[];
  /** What the target calls a key it takes, for the verdict. */
  noun: 'param' | 'input';
}

/**
 * The record keys an action bound to no object never takes: `recordId` (the
 * action door's record key, which the tool-record door forwards beside the
 * params) and `_selectedIds` (a selection, read from the params). The runtime's
 * `objectLessActionRecordKeyFailure` (`@objectstack/runtime`,
 * `action-execution.ts`) refuses a call carrying either, before the param
 * contract and whatever the action declares; `objectName`, the third
 * built-in, it does not judge.
 */
const OBJECT_LESS_RECORD_KEYS: readonly string[] = ['recordId', '_selectedIds'];

/**
 * Is the owner key an action is bound under the key of no object? Spelled as
 * `isObjectLessActionKey` (`@objectstack/objectql`, `action-governance.ts`),
 * which this package does not depend on: absent, the canonical `'global'`
 * key, or `'*'`.
 */
function isObjectLessOwner(objectName: string | undefined): boolean {
  return objectName === undefined || objectName === 'global' || objectName === '*';
}

/**
 * Does a `binding.input` value put a record key on the call, as the door reads
 * one? Absent, `null` and `''` carry none (the door's `carries`); a `{ param }`
 * carries whatever the model supplies, so it is judged as the door judges the
 * calls that supply it, and `{ context: 'current_user' }` always carries an id.
 */
function carriesRecordKey(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

function actionInputKeys(action: AnyRec, objectName?: string): AcceptedInputs {
  const declared: string[] = [];
  for (const param of recordsOf(action.params)) {
    const name = strName(param.name) ?? strName(param.field);
    if (name && !declared.includes(name)) declared.push(name);
  }
  const passThrough = declared.length === 0 && action.operation !== 'update';
  return {
    accepts: new Set([...declared, ...ACTION_PARAM_BUILTIN_KEYS]),
    passThrough,
    objectLess: isObjectLessOwner(objectName),
    known: declared,
    noun: 'param',
  };
}

/**
 * The start inputs of a flow: each variable it declares `isInput`, the one
 * kind the engine binds a start param to (`seedDeclaredVariables`,
 * `@objectstack/service-automation`). A flow declaring none takes no key.
 */
function flowInputKeys(flow: AnyRec): AcceptedInputs {
  const inputs: string[] = [];
  for (const variable of recordsOf(flow.variables)) {
    const name = strName(variable.name);
    if (name && variable.isInput === true && !inputs.includes(name)) inputs.push(name);
  }
  return { accepts: new Set(inputs), passThrough: false, known: inputs, noun: 'input' };
}

/**
 * The `api` decision-output family (`outputs.KEY`) a forwarded `api` action's
 * request folds and the door leaves out of the param contract (#27738), read
 * as the runtime's `foldsApiDecisionOutputs`: an `api` action with no
 * `bodyShape.wrap`, not a declarative update.
 */
function foldsDecisionOutput(action: AnyRec | undefined, key: string): boolean {
  if (!action || action.operation === 'update' || action.type !== 'api') return false;
  const shape = isRec(action.bodyShape) ? action.bodyShape : undefined;
  if (typeof shape?.wrap === 'string' && shape.wrap !== '') return false;
  return key.startsWith('outputs.') && key.length > 'outputs.'.length;
}

/** Is `key` one leading underscore away from a built-in without being one, as the door reads it? */
function builtinNearMiss(key: string): string | undefined {
  if (ACTION_PARAM_BUILTIN_KEYS.includes(key)) return undefined;
  return [`_${key}`, key.replace(/^_/, '')].find((candidate) => ACTION_PARAM_BUILTIN_KEYS.includes(candidate));
}

/**
 * One finding per `binding.input` key that no candidate target takes. Like the
 * checks above it, a key is judged only when every candidate refuses it, so
 * the union pass never says more than a per-package pass.
 */
function unknownInputs(
  where: string,
  at: string,
  input: AnyRec,
  label: string,
  candidates: readonly AcceptedInputs[],
  actions?: readonly AnyRec[],
): AiToolRecordFinding[] {
  const findings: AiToolRecordFinding[] = [];
  for (const key of Object.keys(input)) {
    // The door's record-key check runs before its param contract, so on an
    // object-less action it decides the key whatever the contract would say.
    const recordKeyRefused = (c: AcceptedInputs) =>
      c.objectLess === true && OBJECT_LESS_RECORD_KEYS.includes(key) && carriesRecordKey(input[key]);
    const refusedBy = candidates.filter((c, i) => {
      if (recordKeyRefused(c)) return true;
      if (c.passThrough) return builtinNearMiss(key) !== undefined;
      return !c.accepts.has(key) && !foldsDecisionOutput(actions?.[i], key);
    });
    if (candidates.length === 0 || refusedBy.length < candidates.length) continue;
    const first = refusedBy[0];
    const builtin = builtinNearMiss(key);
    const declares = first.known.length === 0 ? 'it declares none' : `it declares ${listNames(first.known)}`;
    let message: string;
    let hint: string;
    if (recordKeyRefused(first)) {
      message =
        `\`binding.input\` names '${key}', a record key, and ${label} is bound to no object, so it accepts no ` +
        'record: the action door refuses every call that carries it.';
      hint = 'Remove the key, or bind an action declared on the records\' object (`binding.objectName`) to act on records';
    } else if (first.passThrough) {
      message =
        `\`binding.input\` names '${key}', one underscore away from the built-in '${builtin}': ${label} declares ` +
        'no params, and its door refuses that spelling on every call that carries it.';
      hint = `Write \`${builtin}\` (a built-in the dispatcher supplies, never declared on the action), or remove the key`;
    } else if (first.noun === 'input') {
      message =
        `\`binding.input\` names '${key}', which ${label} does not declare as an input (${declares}): the engine ` +
        `binds a start value only to a variable declared \`isInput: true\`, so the value is dropped and the run ` +
        `never reads it.${suggestName(key, first.known)}`;
      hint = 'Use the name of one of the flow\'s inputs (check the spelling), declare the variable with `isInput: true`, or remove the key';
    } else {
      message =
        `\`binding.input\` names '${key}', which ${label} does not declare as a param (${declares}): ` +
        `the action door's param contract refuses every call that carries it.${builtin ? ` Did you mean the built-in "${builtin}"?` : suggestName(key, first.known)}`;
      hint = 'Use the name of one of the action\'s params (check the spelling), declare the param on the action, or remove the key';
    }
    findings.push({ severity: 'error', rule: AI_TOOL_BINDING_INPUT_UNKNOWN, where, path: `${at}.input.${key}`, message, hint });
  }
  return findings;
}

/**
 * Why a pair's base app was not read, in words true at both doors: `os
 * validate` reads the artifact, and the publish door the environment.
 */
const BASE_UNREAD = 'the base app is not there to read (the artifact does not carry it, or the environment has not installed it)';

function targetLabel(name: string, objectName?: string): string {
  return objectName ? `action '${objectName}.${name}'` : `top-level action '${name}'`;
}

/**
 * Validate every tool record's binding against the targets the stack can
 * read. Returns findings (empty = clean).
 */
export function validateAiToolRecords(input: AnyRec, door?: AiToolRecordDoorReach): AiToolRecordFinding[] {
  const findings: AiToolRecordFinding[] = [];
  if (!isRec(input)) return findings;
  const tools = recordsOf(input.tools);
  if (tools.length === 0) return findings;
  // At the publish door the stack is composed from the host's read; the
  // written record keeps its place (`tools[0]` of the per-write snapshot).
  const stack = door !== undefined ? doorStack(input.tools, door) : input;
  const reach = reachOf(stack);
  const inReach = reach.ownPlatform ? [] : [reach.own, ...reach.base];
  const outside = reach.ownPlatform ? [reach.own, ...reach.outside] : reach.outside;
  const heldElsewhere = recordsHeldByCarriedPackages(stack);

  for (let ti = 0; ti < tools.length; ti++) {
    const tool = tools[ti];
    // The platform's own records stand outside the authored-record rules by
    // provenance (A4); a stack refuses the stamp at parse.
    if (tool._provenance === 'platform') continue;
    // The union pass leaves a carried package's record to that package's pass.
    if (heldElsewhere?.has(strName(tool.name) ?? '')) continue;
    const binding = isRec(tool.binding) ? tool.binding : undefined;
    if (!binding) continue;
    const toolName = strName(tool.name) ?? `#${ti}`;
    const where = `tool "${toolName}" · binding`;
    const at = `tools[${ti}].binding`;
    const name = strName(binding.name);
    if (!name) continue;

    if (binding.type === 'flow') {
      const flows = inReach.flatMap((p) => (p.flows.has(name) ? [p.flows.get(name)!] : []));
      if (flows.length > 0) {
        const input = isRec(binding.input) ? binding.input : {};
        findings.push(...unknownInputs(where, at, input, `flow '${name}'`, flows.map(flowInputKeys)));
        // Judged only when every candidate flow writes, as the checks on an
        // action target judge, so the union pass never says more.
        const writers = flows.map(firstWriteNode);
        const writer = writers[0];
        if (tool.effect === 'read' && writer !== undefined && writers.every((w) => w !== undefined)) {
          findings.push(readEffectOnWritingFlow(tool, toolName, `tools[${ti}]`, name, writer, reach.own.flows.has(name)));
        }
        continue;
      }
      const holder = outside.find((p) => p.flows.has(name));
      if (holder) {
        findings.push(outOfReach(where, at, `flow '${name}'`, holder.id, reach));
        continue;
      }
      findings.push({
        severity: reach.baseUnread ? 'warning' : 'error',
        rule: AI_TOOL_BINDING_TARGET_UNKNOWN,
        where,
        path: `${at}.name`,
        message:
          `\`binding\` names flow '${name}', which the record's package does not declare, so the tool can never ` +
          `run it.${suggestName(name, inReach.flatMap((p) => [...p.flows.keys()]))}`,
        hint: reach.baseUnread
          ? `Check the name against the base app's flows (${BASE_UNREAD}, so this is not proven), or bind a flow of this package`
          : 'Bind a flow this package declares (check the spelling), or declare the flow',
      });
      continue;
    }

    if (binding.type !== 'action') continue;
    const objectName = strName(binding.objectName);
    const resolved: ResolvedAction[] = [];
    for (const pkg of inReach) {
      for (const target of actionsNamed(pkg, name, objectName)) resolved.push({ target, pkg, fromBase: pkg !== reach.own });
    }

    if (resolved.length === 0) {
      const holder = outside.find((p) => actionsNamed(p, name, objectName).length > 0);
      if (holder) {
        findings.push(outOfReach(where, at, targetLabel(name, objectName), holder.id, reach));
        continue;
      }
      findings.push(unknownAction(where, at, name, objectName, inReach, reach.baseUnread));
      continue;
    }

    // The checks below judge a target only when every candidate fails them, so
    // the union pass, which holds several packages' targets as its own, never
    // reports what a per-package pass would not.
    if (resolved.every((r) => !hasHeadlessInvocationPath(r.target.action))) {
      const first = resolved[0].target;
      findings.push({
        severity: 'error',
        rule: AI_TOOL_BINDING_NOT_HEADLESS,
        where,
        path: `${at}.name`,
        message:
          `\`binding\` names ${targetLabel(name, objectName)}, ${notHeadlessReason(first.action)}: ` +
          'the action door refuses it on every headless call, so the tool can never run it.',
        hint:
          'Bind an action the server runs (a `script` action with a handler or `body`, a `flow` action with a ' +
          '`target`, a same-origin `api` action, or `operation: \'update\'`), or bind the flow behind it',
      });
      continue;
    }

    const input = isRec(binding.input) ? binding.input : {};
    const parameters = passThroughParameters(tool, input);
    const unsourcedPer = resolved.map((r) =>
      requiredInputs(r.target, r.pkg).filter((key) => !(key in input) && !parameters.has(key)));
    if (unsourcedPer.every((u) => u.length > 0)) {
      const unsourced = unsourcedPer[0];
      findings.push({
        severity: 'error',
        rule: AI_TOOL_BINDING_INPUT_UNSOURCED,
        where,
        path: `${at}.input`,
        message:
          `${targetLabel(name, objectName)} requires ${listNames(unsourced)}, and the record gives ` +
          `${unsourced.length === 1 ? 'it' : 'them'} no source: no \`binding.input\` entry and no parameter of ` +
          'that name the door passes through (a parameter a `{ param }` entry maps is passed only under that ' +
          'entry\'s key), so the action refuses every call for the missing input.',
        hint:
          `Map ${unsourced.length === 1 ? 'it' : 'each'} in \`binding.input\` (a constant, \`{ param: 'NAME' }\` or ` +
          '`{ context: \'current_user\' }`), or declare a parameter of the same name under `parameters.properties` ' +
          'that no `{ param }` entry maps',
      });
    }

    findings.push(...unknownInputs(where, at, input, targetLabel(name, objectName),
      resolved.map((r) => actionInputKeys(r.target.action, r.target.objectName)), resolved.map((r) => r.target.action)));

    const fixed = fixedInputs(input);
    const isExposed = (r: ResolvedAction) => isRec(r.target.action.ai) && (r.target.action.ai as AnyRec).exposed === true;
    const exposed = resolved.find(isExposed);
    if (fixed.length > 0 && exposed) {
      findings.push({
        severity: 'warning',
        rule: AI_TOOL_BINDING_MCP_UNNARROWED,
        where,
        path: `${at}.input`,
        message:
          `The record fixes ${listNames(fixed)} on ${targetLabel(name, objectName)}, which also declares ` +
          '`ai.exposed`: the record narrows the in-product tool only, and the MCP action tools still run the ' +
          'action itself, un-narrowed.',
        hint: exposed.fromBase
          ? 'The base app exposes the action, and only its owner can remove `ai.exposed`: over MCP the action is not narrowed'
          : 'Remove `ai.exposed` from the action to make the record its only AI route, or accept that MCP runs it un-narrowed',
      });
    }

    // A policy key on an exposed action is not applied over MCP either (A12).
    const unconfirmed = resolved
      .filter(isExposed)
      .map((r) => ({ r, keys: unappliedPolicyKeys(tool, r.target.action) }))
      .find((c) => c.keys.length > 0);
    if (unconfirmed) {
      for (const key of unconfirmed.keys) {
        findings.push({
          severity: 'warning',
          rule: AI_TOOL_BINDING_MCP_UNNARROWED,
          where,
          path: `tools[${ti}].${key}`,
          message:
            `The record declares \`${key}\` on ${targetLabel(name, objectName)}, which also declares \`ai.exposed\`: ` +
            'the record\'s confirmation applies to the in-product tool only, and the MCP action tools still run the ' +
            'action itself, which declares no `ai.requiresConfirmation`, so over MCP a call runs unconfirmed.',
          hint: unconfirmed.r.fromBase
            ? 'The base app exposes the action, and only its owner can remove `ai.exposed` or set its ' +
              '`ai.requiresConfirmation: true`: over MCP the action is not confirmed'
            : 'Remove `ai.exposed` from the action to make the record its only AI route, or set the action\'s own ' +
              '`ai.requiresConfirmation: true`, which MCP asks too',
        });
      }
    }
  }
  return findings;
}

/**
 * The {@link AI_TOOL_EFFECT_READ_FLOW_WRITES} advisory. `ownFlow` says the
 * flow is the record's own package's: a `read` call of one runs without the
 * asking person's confirmation unless the record asks for one. A base app's
 * flow, reached from its pair, is confirmed on every call whatever the key
 * says (A9, G-b), so there the key is only misleading.
 */
function readEffectOnWritingFlow(
  tool: AnyRec,
  toolName: string,
  at: string,
  name: string,
  writer: { type: string; label: string },
  ownFlow: boolean,
): AiToolRecordFinding {
  const unconfirmed = ownFlow && tool.requiresConfirmation !== true;
  const consequence = unconfirmed
    ? 'the tool-record door reads the key as the flow\'s effect, so a call of it runs without asking the person ' +
      'to confirm, and can change records.'
    : 'a call is still confirmed here (the record declares `requiresConfirmation: true`, or the flow is the base ' +
      'app\'s, whose calls are always confirmed), but the record says a call changes nothing.';
  return {
    severity: 'warning',
    rule: AI_TOOL_EFFECT_READ_FLOW_WRITES,
    where: `tool "${toolName}" · effect`,
    path: `${at}.effect`,
    message:
      `The record declares \`effect: 'read'\` on flow '${name}', which holds the \`${writer.type}\` node ` +
      `'${writer.label}', a record write: ${consequence}`,
    hint:
      'Declare `effect: \'write\'` so every call waits for the asking person\'s confirmation, or bind a flow that ' +
      'only reads',
  };
}

function outOfReach(
  where: string,
  at: string,
  label: string,
  holderId: string | undefined,
  reach: Reach,
): AiToolRecordFinding {
  const ownId = reach.own.id;
  if (reach.ownPlatform && holderId === ownId) {
    return {
      severity: 'error',
      rule: AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
      where,
      path: `${at}.name`,
      message:
        `\`binding\` names ${label} of package "${ownId ?? '?'}", a platform package (scope \`system\` or ` +
        '`cloud`): no record is given a platform target (G-g), its own package\'s included, and the tool-record ' +
        'door refuses a platform package\'s record at its every call.',
      hint: 'Move the tool record into an app package and bind a target that package declares',
    };
  }
  return {
    severity: 'error',
    rule: AI_TOOL_BINDING_TARGET_OUT_OF_REACH,
    where,
    path: `${at}.name`,
    message:
      `\`binding\` names ${label}, which package "${holderId ?? '?'}" declares, outside the reach of ` +
      `${ownId ? `package "${ownId}"` : 'this stack'}: a record binds only what its own package declares ` +
      '(or, in an app\'s pair, its base app), and a declared dependency widens nothing.',
    hint: `Move the tool record into package "${holderId ?? '?'}", or bind a target this package declares`,
  };
}

function unknownAction(
  where: string,
  at: string,
  name: string,
  objectName: string | undefined,
  inReach: readonly PackageTargets[],
  baseUnread: boolean,
): AiToolRecordFinding {
  const all = inReach.flatMap((p) => p.actions);
  // A8: no inference by uniqueness. Point at the spelling that names the
  // action the author meant, never resolve it.
  const objectsOfName = [...new Set(all.filter((a) => a.name === name && !isObjectLessOwner(a.objectName)).map((a) => a.objectName!))];
  const topLevel = all.some((a) => a.name === name && isObjectLessOwner(a.objectName));
  let hint: string;
  if (objectName === undefined && objectsOfName.length > 0) {
    hint =
      `A binding with no \`objectName\` names a top-level action only. To bind the object-bound action, write ` +
      `${objectsOfName.map((o) => `\`objectName: '${o}'\``).join(' or ')}`;
  } else if (objectName !== undefined && (topLevel || objectsOfName.length > 0)) {
    hint = topLevel
      ? `'${name}' is a top-level action: remove \`binding.objectName\``
      : `'${name}' is declared on ${objectsOfName.map((o) => `'${o}'`).join(', ')}: write that \`objectName\``;
  } else {
    hint = 'Bind an action this package declares (check the spelling), or declare the action';
  }
  const known = all.filter((a) => bindingNamesOwner(a.objectName, objectName)).map((a) => a.name);
  if (baseUnread) hint += `. A base app action is not proven absent: ${BASE_UNREAD}`;
  return {
    severity: baseUnread ? 'warning' : 'error',
    rule: AI_TOOL_BINDING_TARGET_UNKNOWN,
    where,
    path: objectName !== undefined ? `${at}.objectName` : `${at}.name`,
    message:
      `\`binding\` names ${targetLabel(name, objectName)}, which the record's package does not declare, so the ` +
      `tool can never run it.${suggestName(name, known)}`,
    hint,
  };
}
