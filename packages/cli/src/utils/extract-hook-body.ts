// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Extract a metadata-only `HookBody` from an inline JS function.
 *
 * The CLI's `lowerCallables` pass already has direct access to every
 * `handler: (ctx) => {...}` value the user wrote in their `defineStack({...})`
 * config. After tsx/esbuild has loaded the config, those callables are real
 * runtime functions whose `.toString()` returns the compiled source — that
 * source is exactly what we want to ship as `body.source` so the runtime can
 * re-evaluate it inside the QuickJS sandbox without needing the .mjs side
 * channel.
 *
 * For v1 we apply a deliberately simple **regex allow-list** over the
 * extracted body — full TypeScript AST analysis is deferred to v2. Anything
 * the regex rejects (top-level `import`, `require(` / esbuild's `__require(`,
 * `fetch(`, `process.*`, `globalThis.*`, `eval`, `new Function`, `.sudo(`,
 * `.create(`, `ctx.dispatch.scope`, `ctx.submitted`) makes extraction **throw**.
 *
 * The last four are one family: a member that is REAL on the host context
 * (`ScopedContext`/`ObjectRepository` for the first two, the engine's
 * `HookContext` for the last two) and absent from what the VM hands a body, so
 * the same handler source passes an in-process test and fails the moment the
 * build lowers it into a body. `.create(` and `dispatch.scope` each carry a
 * wrinkle `.sudo(` does not — see their entries in `FORBIDDEN_PATTERNS`.
 *
 * ⚠️ What that throw costs the BUILD depends on the flag, and the two outcomes
 * are not the same one. This header used to claim only the second (#10678):
 *
 *   default `os build`  {@link lowerCallables} catches the throw, records it in
 *                       `bodyExtractionWarnings`, and ships the callable through
 *                       the back-compat `.mjs` bundle instead. No forbidden body
 *                       is ever emitted as `body.source` — but the build exits
 *                       **0**. `compile.ts` prints the recorded warnings, so
 *                       warn-and-bundle is at least not silent; it was silent
 *                       until #10678, which is the whole defect that card names.
 *   `--strict-body`     the same recorded warnings become a hard failure (exit 1)
 *                       with a per-callable diagnostic, and nothing is bundled.
 *   `os lint`           (commit ada3834ad) reads the REFUSAL KIND, not the exit code, and
 *                       gives the two classes different verdicts: an accidental
 *                       scope leak (`free-identifiers`) is a lint `error`, so a
 *                       gate can fail on it; a structural one (`forbidden-token`)
 *                       stays a warning, because bundling is its designed answer.
 *                       `os lint` calls THIS function, so its verdict cannot
 *                       drift from what `os build` would do to the same handler.
 *
 * So the allow-list gates what may become `body.source`; it does not (yet) gate
 * what may build. Closing the L3 `.mjs` path is `--strict-body`'s job today and
 * Phase 3's later — not this list's. Docs `hook-bodies.mdx` describe the same
 * outcomes; when this header and that page disagree, they are both wrong
 * until one of them is measured over a real `os build`.
 *
 * Capability inference: we scan the body for known `ctx.api.*`, `ctx.log.*`,
 * `ctx.crypto.*` access patterns and add the matching capability tokens to
 * `body.capabilities` automatically.
 *
 * ⛔ RETIRED — the `// @capabilities api.read api.write` hook-body directive was
 * removed in @objectstack/cli 17.1 (commit 7940de5e0, ADR-0049 enforce-or-remove). It was
 * read off `String(fn)`, and `loadConfig` runs every config through
 * `bundle-require` -> esbuild, which strips `//` line comments before the
 * handler is ever a runtime function. Measured on all four ordinary authoring
 * shapes (#10678) — `objectstack.config.ts`, `.js`, `.mjs`, and a handler
 * imported from a local module — the directive reached this code from NONE of
 * them: the build shipped the inferred capabilities alone, at exit 0, with no
 * error and no warning, and the mismatch surfaced far from its cause as a
 * sandbox refusal at runtime. Declare the tokens as DATA instead —
 * `body: { language: 'js', source, capabilities: [...] }` on the hook or action
 * — which is measured to survive the build.
 *
 * ⛔ Do not re-add a comment-borne override. A directive every ordinary
 * authoring path strips cannot be typed wrongly-but-visibly, so it can only
 * teach a wrong convention silently; that is why it was retired rather than
 * re-documented. `test/hook-body-build-reach.e2e.test.ts` pins both halves —
 * the directive contributing nothing, and `body.capabilities` surviving — over
 * a real spawned `os build`.
 *
 * Self-containment (#1876): a handler that references a module-scope identifier
 * (helper, import, top-level const) cannot be shipped body-only — the reference
 * would `ReferenceError` at runtime. {@link detectFreeIdentifiers} finds those;
 * extraction throws so the caller falls back to bundling the real closure.
 *
 * Sandbox-missing HOST globals (#14301) arrive through that same gate and for
 * the same reason, once the ambient allowlist stopped conflating "Node has it"
 * with "the sandbox has it". `Intl` was allowlisted next to `JSON`, so a handler
 * calling `Intl.DateTimeFormat` had no free identifier at all: it lowered, every
 * local gate stayed green, and the body threw `ReferenceError` in production —
 * under a hook's default `onError: 'abort'`, refusing every write to the object.
 * Those names are now REPORTED (`FreeIdentifierResult.nodeOnly`) and refused
 * with prose that names the identifier and the remedy, which is NOT the
 * module-scope one: a host global cannot be inlined.
 *
 * The parameter list (#22837). {@link peelToBlockBody} keeps the handler's
 * statements and drops its header, and the runtime runs a hook body as
 * `(async (ctx) => { SOURCE })` (`packages/runtime/src/sandbox/quickjs-runner.ts`,
 * the L2 wrapper): `ctx` is the ONLY name it binds. So a hook handler that named
 * its parameter anything else — `hookCtx`, or a destructuring `({ input })` —
 * lowered at exit 0, counted its own parameters as bound (the free-identifier
 * pass reads the whole function), and threw `ReferenceError` on its first run:
 * `500` over REST where the in-process handler answered `201`. Unlike a member
 * the VM lacks, a parameter NAME can be supplied, so on the hook face the build
 * re-emits the handler's one parameter as the body's first statement,
 * `var <param> = ctx;` ({@link planHookParameterRebind}), and the author's code
 * runs as written. What cannot be re-emitted faithfully — more than one
 * parameter, a default value, a rest parameter, a handler that declares its own
 * `ctx` — is refused, naming the parameter, the way the family below refuses a
 * member. A handler whose parameter already IS `ctx` (or that takes none)
 * lowers byte-identically to before: nothing is emitted for it.
 *
 * The action face (#38800): an action body runs as
 * `(async (input, ctx) => { SOURCE })`, a different binding list, so a target
 * that names its parameters anything else had the same defect — `async (input,
 * c) => { c.log.info('x') }` lowered with `c` unbound and threw at its call.
 * Each renamed parameter is re-emitted onto the binding at its position
 * (`var c = ctx;`, {@link planActionParameterRebind}), and a target already
 * spelled `(input, ctx)` lowers byte-identically to before ({@link LoweringFace}).
 *
 * The body span (#22860). The statements are read off the same TypeScript
 * parse of the handler as the parameter list — the block's own braces, or the
 * arrow's expression — and never by counting braces through the text, which
 * shipped a cut-off or wrong body at build exit 0 for a `}` in a string,
 * template, regex or comment, a statement-level inner arrow, and a `function`
 * handler with a pattern parameter. See {@link peelToBlockBody}. Both faces.
 */

import ts from 'typescript';
import { detectFreeIdentifiers, parseFunction } from './detect-free-identifiers.js';

/**
 * Which sandbox wrapper a lowered callable runs in — the binding list the
 * runtime gives its body (`packages/runtime/src/sandbox/quickjs-runner.ts`):
 *
 *   `hook`    `(async (ctx) => { SOURCE })` — and an in-process hook handler is
 *             called with exactly that one argument (`handler(ctx)`,
 *             objectql's `hook-wrappers.ts`), so the handler's one parameter
 *             IS the context and can be rebound to `ctx` faithfully.
 *   `action`  `(async (input, ctx) => { SOURCE })` — two bindings, documented as
 *             the authoring signature `(input, ctx)`. A renamed parameter is
 *             rebound onto the binding at its POSITION
 *             ({@link planActionParameterRebind}), never onto the hook face's
 *             one `ctx`; the hook-context member refusals do not apply, as they
 *             are measured against the HOOK context.
 *
 * Internal: `extractHookBody` (the published entry) is the `hook` face.
 */
export type LoweringFace = 'hook' | 'action';

/**
 * WHY a refusal carries a machine-readable kind (commit ada3834ad).
 *
 * Every refusal below already KNOWS which rule refused — the rule is what
 * produced the sentence. Until this type existed, that knowledge was flattened
 * into the message string at the `throw` and never recovered: `lowerCallables`
 * caught the error, kept `err.message`, and every consumer downstream had a
 * paragraph of English where it needed a category. So the two refusals that
 * mean OPPOSITE things to an author shared one undifferentiated fate:
 *
 *   `free-identifiers`   the handler names something the lowered body's world
 *                        does not bind, so the deployment shape silently
 *                        changed from metadata to bundled closure — against
 *                        what the author wrote. Two sub-cases, told apart by
 *                        `nodeOnlyIdentifiers`: a module-scope helper/import/
 *                        const, whose remedy is local and mechanical (inline
 *                        the value), and a global the NODE HOST has that the
 *                        sandbox does not (#14301), which cannot be inlined at
 *                        all — that one keeps the check in a string handler ref
 *                        or moves it to a validation rule.
 *   `forbidden-token`    the handler is NOT expressible as a metadata-only body
 *                        at ALL. `fetch`/`require`/`process`/… are capabilities
 *                        the QuickJS sandbox does not have, so writing one IS
 *                        choosing a bundled closure. Falling back to the bundle
 *                        is the designed answer, not a degradation to report as
 *                        an error. A hook handler whose PARAMETER LIST cannot be
 *                        rebound to the sandbox's one `ctx` binding (#22837:
 *                        two parameters, a default, a rest parameter) is refused
 *                        under this kind too — the same "nothing in the VM can
 *                        supply it" verdict, about a binding instead of a member.
 *   `unparseable`        the extractor could not find a body to peel. An
 *                        instrument limit, not an author verdict.
 *
 * ⛔ The kind is NOT a license to change what `os build` accepts. Both classes
 * still fall back to bundling and still exit 0 — see `lowerCallables`, whose
 * catch is deliberately kept. What the kind buys is that a consumer can now
 * treat the accidental class differently from the structural one; `os lint` is
 * the first to do so.
 */
export type HookBodyRefusalKind = 'unparseable' | 'forbidden-token' | 'free-identifiers';

/**
 * A refusal from {@link extractHookBody}, carrying the classification the
 * refusing rule already had.
 *
 * The `message` is deliberately byte-identical to what this function threw
 * before the class existed: `os build`'s warn-and-bundle line, `--strict-body`'s
 * per-callable diagnostic and `content/docs/automation/hook-bodies.mdx` all
 * quote those sentences, and a refusal that reads differently would be a
 * documentation break wearing a refactor's clothes. The class ADDS structure
 * beside the prose; it does not restate it.
 */
export class HookBodyExtractionError extends Error {
  readonly kind: HookBodyRefusalKind;
  readonly originLabel: string;
  /** Names the handler referenced but does not bind — `free-identifiers` only. */
  readonly freeIdentifiers: readonly string[];
  /**
   * The subset of {@link freeIdentifiers} the NODE HOST provides and the QuickJS
   * sandbox does not (#14301) — `Intl` the reported one.
   *
   * Same discipline as `kind` above, one level finer: the refusing rule already
   * knows which half of the free list it is looking at, and a consumer that has
   * to re-derive it from the message prose is back where it was before commit ada3834ad. The
   * two halves have OPPOSITE remedies — a module-scope name is inlined into the
   * handler, a host-only global cannot be inlined at all — so a consumer that
   * prints one remedy for both prints a wrong one half the time.
   */
  readonly nodeOnlyIdentifiers: readonly string[];

  constructor(
    kind: HookBodyRefusalKind,
    originLabel: string,
    message: string,
    freeIdentifiers: readonly string[] = [],
    nodeOnlyIdentifiers: readonly string[] = [],
  ) {
    super(message);
    this.name = 'HookBodyExtractionError';
    this.kind = kind;
    this.originLabel = originLabel;
    this.freeIdentifiers = freeIdentifiers;
    this.nodeOnlyIdentifiers = nodeOnlyIdentifiers;
  }
}

/**
 * A member read off a ROOT identifier — `ctx` itself, or any local name a
 * handler bound (`const c = ctx`, `const d = ctx.dispatch`) — as opposed to a
 * member reached through another member (`ctx.input.<field>`).
 *
 * The `.sudo(` / `.create(` reach (receiver-loose) restated for a member whose
 * NAME is not distinctive. `sudo` names nothing but the host method, so any
 * receiver may be refused; `scope` and `submitted` are also ordinary field
 * names, and a field read through a record image the body DOES receive
 * (`ctx.input.scope`, `ctx.previous.submitted`) is working, lowerable code —
 * refusing it would be the false refusal `.create(` carves `Object` out for.
 * A root receiver is what both an alias and the context itself look like; a
 * record image never is. What it still over-refuses — a root-bound ROW with a
 * field of that name (`const row = ctx.input; row.submitted`), and the same
 * token inside a string literal — is listed at the two entries below.
 */
const ROOT_RECEIVER = String.raw`(?<![\w$]|\.\s*)[A-Za-z_$][\w$]*`;

/** `ctx.dispatch.scope` in any spelling below — gated on the body naming `dispatch` at all. */
const DISPATCH_SCOPE_RX = new RegExp(
  String.raw`^(?=[\s\S]*\bdispatch\b)[\s\S]*?(?:` +
    [
      // `ctx.dispatch.scope`, `ctx?.dispatch?.scope`, a destructured
      // `dispatch.scope`, and an alias of the marker (`d.scope`).
      String.raw`(?:\bdispatch|${ROOT_RECEIVER})\s*\??\.\s*scope\b`,
      // The same receivers, bracket-spelled: `ctx.dispatch['scope']`.
      String.raw`(?:\bdispatch|${ROOT_RECEIVER})\s*(?:\?\.)?\s*\[\s*(['"\x60])scope\1\s*\]`,
      // Destructured: `const { scope } = ctx.dispatch`, `const { dispatch: { scope } } = ctx`.
      String.raw`\{[^{}]*\bscope\b[^{}]*\}\s*=(?![=>])`,
      String.raw`\bdispatch\s*:\s*\{[^{}]*\bscope\b`,
    ].join('|') +
    ')',
);

/** `ctx.submitted` in any spelling below. */
const SUBMITTED_RX = new RegExp(
  [
    // `ctx.submitted`, `ctx?.submitted`, and a context alias (`c.submitted`).
    String.raw`${ROOT_RECEIVER}\s*\??\.\s*submitted\b`,
    // Bracket-spelled: `ctx['submitted']`.
    String.raw`${ROOT_RECEIVER}\s*(?:\?\.)?\s*\[\s*(['"\x60])submitted\1\s*\]`,
    // Destructured: `const { input, submitted } = ctx`.
    String.raw`\{[^{}]*\bsubmitted\b[^{}]*\}\s*=(?![=>])`,
  ].join('|'),
);

/**
 * A top-level HOOK-context member the body face does not carry, in the
 * spellings {@link SUBMITTED_RX} reads, with the destructured limb anchored to
 * a ROOT right-hand side (#22837).
 *
 * The three members this builds for were surfaced by the family's enumeration
 * pin (`test/lowered-body-face-enumeration.test.ts`), which derives the
 * in-process `HookContextSchema` members and the members `buildSandboxContext`
 * marshals from their sources and fails on any member absent from the body that
 * is neither refused here nor recorded there as a deliberate exception.
 *
 * Anchored where `submitted`'s destructured limb is not: `const { ql } = ctx`
 * and the rebind's `var { input, ql } = ctx;` are refused, while a pattern read
 * off a MEMBER (`const { transaction } = ctx.api`, the body's own transaction
 * route) is not — the right-hand side must be a bare root. A root alias of a
 * member (`const api = ctx.api; const { transaction } = api`) is over-refused,
 * the safe direction the entries below already accept.
 *
 * `exemptCalls` is for a member whose NAME the body face legitimately CALLS
 * through another receiver: `api.transaction(fn)` off a root alias of
 * `ctx.api` is the body's transaction route and is not refused; a READ of
 * `.transaction` off a root is.
 */
function hookContextMemberRx(member: string, { exemptCalls = false }: { exemptCalls?: boolean } = {}): RegExp {
  const notCalled = exemptCalls ? String.raw`(?!\s*(?:\?\.\s*)?\()` : '';
  return new RegExp(
    [
      String.raw`${ROOT_RECEIVER}\s*\??\.\s*${member}\b${notCalled}`,
      String.raw`${ROOT_RECEIVER}\s*(?:\?\.)?\s*\[\s*(['"\x60])${member}\1\s*\]${notCalled}`,
      String.raw`\{[^{}]*\b${member}\b[^{}]*\}\s*=\s*[A-Za-z_$][\w$]*(?![\w$]|\s*(?:\?\.|\.|\[))`,
    ].join('|'),
  );
}

/**
 * What a refusal is about. A bundled `handler` function (`./bundle-handlers.ts`)
 * is refused for the same things, found in its syntax tree instead of its text,
 * and reads the same reason by this id ({@link sandboxRefusalReason}).
 */
export type SandboxRefusalId =
  | 'import' | 'require' | 'fetch' | 'process' | 'globalThis' | 'eval' | 'new Function'
  | 'sudo' | 'create' | 'dispatch.scope' | 'submitted' | 'ql' | 'transaction';

const FORBIDDEN_PATTERNS: Array<{ id: SandboxRefusalId; rx: RegExp; reason: string; face?: LoweringFace }> = [
  { id: 'import', rx: /\bimport\s*[\(\*\{]/, reason: 'dynamic `import()` and ES imports are not allowed in hook/action bodies — declare a Connector recipe instead' },
  // Both spellings, one reason (#10678). A TypeScript config is loaded through
  // `bundle-require` -> esbuild, whose ESM interop shim rewrites a CommonJS
  // `require('node:os')` into `__require("node:os")` BEFORE `String(fn)` ever
  // runs. Matching only the source spelling made this reason UNREACHABLE from
  // the real authoring path: the refusal still fired, but through the #1876
  // free-identifier gate, naming `__require` — an identifier the author never
  // typed and cannot act on. Accept behaviour is unchanged either way (the body
  // was already refused); what changes is that the reason now names what was
  // written. `\b(?:__)?` cannot widen to `myrequire(` — no word boundary there.
  { id: 'require', rx: /\b(?:__)?require\s*\(/, reason: '`require()` is not allowed in hook/action bodies (esbuild rewrites it to `__require()` when the config is TypeScript; both spellings are refused)' },
  { id: 'fetch', rx: /\bfetch\s*\(/, reason: '`fetch()` is not allowed in hook/action bodies — declare a Connector recipe instead' },
  { id: 'process', rx: /\bprocess\s*\./, reason: '`process` access is not allowed in hook/action bodies' },
  { id: 'globalThis', rx: /\bglobalThis\s*\./, reason: '`globalThis` access is not allowed in hook/action bodies' },
  { id: 'eval', rx: /\beval\s*\(/, reason: '`eval()` is not allowed in hook/action bodies' },
  { id: 'new Function', rx: /\bnew\s+Function\s*\(/, reason: '`new Function()` is not allowed in hook/action bodies' },
  // [#14010] `sudo()` exists on the HOST `ScopedContext` and is NOT marshalled
  // into the VM, so lowering a handler that calls it turns working in-process
  // code into a `TypeError` that only production sees. Refusing here is what
  // makes the two runtimes agree: the callable is still registered in
  // `functions` and still shipped through the `.mjs` bundle by `lowerCallables`,
  // so the handler keeps running in-process where `sudo()` is real — the build
  // just declines to ALSO emit it as a body that cannot run.
  //
  // Same family as the `crypto.hash` retirement three lines into
  // CAPABILITY_PATTERNS below (#4391): a member advertised ahead of its
  // implementation, where the build-time inference was the amplifier rather
  // than the safety net. The difference is the remedy — `crypto.hash` had no
  // working channel to fall back to, this one does.
  //
  // Receiver-loose, like the `.object(...)` / `.title(...)` capability patterns:
  // a local alias (`const api = ctx.api; api.sudo()`) must not slip through,
  // and over-refusal is the SAFE direction here (the handler is bundled and
  // works; it is only `--strict-body`, which demands a body for every callable,
  // that turns this into a hard failure — correctly, since a body needing
  // elevation genuinely cannot be one).
  {
    id: 'sudo',
    rx: /\.\s*sudo\s*\(/,
    reason:
      '`sudo()` is not reachable from a sandboxed body — the VM\'s `ctx.api` carries only `object()` '
      + 'and `transaction()`, so the call is a TypeError at run time (and under a hook\'s default '
      + '`onError: \'abort\'` that aborts the triggering write). Stamp the value from the record\'s own '
      + 'before-hook (`ctx.input.<field> = ...`), or leave this handler bundled so it runs in-process '
      + 'where `sudo()` exists',
  },
  // [#16249] Same family as `.sudo(` above, one layer over: the host
  // `ObjectRepository` aliases `create(data)` to `insert(data)`, the spec
  // contract `IScopedObjectRepository` declares `insert` and NOT `create`
  // (packages/spec/src/contracts/scoped-context.ts — `create` is listed there
  // as measured and deliberately excluded), and the VM installs no `create`
  // among the `ctx.api.object()` write leaves (`installCtx`,
  // runtime/src/sandbox/quickjs-runner.ts). So a lowered body's `.create()` is
  // `TypeError: not a function` on its FIRST run, and under a hook's default
  // `onError: 'abort'` that aborts the triggering write with a message naming
  // no member — the blind message #14010 measured for `sudo()`.
  //
  // What made this worse than an omission: the extractor ledger
  // (`HOOK_BODY_WRITE_PATTERNS`, packages/lint) ADVERTISED `.create({…})` as
  // legal `api-crud-literal` syntax and graded its payload as a live write, so
  // the one layer that actively told an author how to write it named a spelling
  // that cannot run. That entry is withdrawn in the same change; refusing here
  // is what makes build time say what the contract already said.
  //
  // ⛔ The alternative — installing a `create` leaf in `installCtx` — is
  // rejected on purpose: it would have the SANDBOX ratify a verb the CONTRACT
  // never declared, which is the wrong direction under contract-first.
  //
  // Receiver-loose like `.sudo(` (a local alias `const repo =
  // ctx.api.object('x'); repo.create(…)` must not slip through), with ONE
  // carve-out that `.sudo(` needs no equivalent of: `Object` is a real sandbox
  // global (pinned in `SANDBOX_GLOBALS`), so `Object.create(null)` is working,
  // lowerable code. Refusing it would turn a correct body into a bundled
  // closure — and a hard failure under `--strict-body` — which is a false
  // refusal, not the safe direction. The lookbehind excludes that ONE receiver
  // and nothing else: `myObject.create(` still matches, because `\b` requires a
  // word boundary before `Object`.
  {
    id: 'create',
    rx: /(?<!\bObject\s*)\.\s*create\s*\(/,
    reason:
      '`create()` is not reachable from a sandboxed body — on the VM\'s `ctx.api.object()` a body writes with '
      + '`insert` / `update` / `updateById` / `updateEach` / `delete`, and there is no `create` leaf, so '
      + 'the call is a TypeError at run time (and under a hook\'s default `onError: \'abort\'` that aborts '
      + 'the triggering write). Spell the same payload `.insert({ ... })`, which is the member the sandbox '
      + 'actually has and the only insert verb the spec contract declares; `Object.create()` is unaffected. '
      + 'Alternatively leave this handler bundled so it runs in-process, where the host repository\'s '
      + '`create()` alias exists',
  },
  // [#22810] Same family as `.sudo(` / `.create(`, one surface over: not a
  // member of `ctx.api` but of the context itself. The omission is the DECLARED
  // contract — `HookContextSchema.dispatch` (packages/spec/src/data/hook.zod.ts)
  // says the body face carries `{ mode, index }` "and not `scope`", and
  // `buildSandboxContext` (runtime/src/sandbox/body-runner.ts) copies exactly
  // those two: `scope`'s contract is shared object identity across every
  // dispatch of one write, which a JSON copy into the VM heap cannot keep. So a
  // body writing `ctx.dispatch.scope.<key>` is `TypeError: cannot set property
  // … of undefined` on its first run — measured through `bootStack`'s artifact
  // door as a `SandboxError` with no code, and `500 INTERNAL_ERROR` over REST,
  // where the in-process handler stores the row.
  //
  // ⛔ Marshalling `scope` instead is a second published body contract, not a
  // fix (the spec text: "a body needing it is the signal to raise that
  // question, not to add it silently").
  //
  // Reach, and the one wrinkle: `scope` is an ordinary field name (platform
  // objects declare it), so a bare receiver-loose `.scope` would refuse
  // `ctx.input.scope` — working code. Two narrowings keep the alias reach
  // without that: the body must name `dispatch` somewhere, and the member must
  // hang off `dispatch` or a ROOT identifier (see `ROOT_RECEIVER`). Caught:
  // `ctx.dispatch.scope`, `?.`, brackets, `const d = ctx.dispatch; d.scope`,
  // `const { dispatch } = ctx; dispatch.scope`, `const { scope } =
  // ctx.dispatch`, `const { dispatch: { scope } } = ctx`. Over-refused (the
  // safe direction — the handler is bundled and runs): a dispatch-naming body
  // that also reads `.scope` off a root-bound row, or spells `x.scope` inside a
  // string. Knowingly NOT caught: a computed key (`ctx.dispatch[k]`),
  // `Reflect.get(ctx.dispatch, 'scope')`, and a parenthesised or indexed
  // receiver (`(ctx.dispatch).scope`). A handler that destructures `dispatch`
  // in its PARAMETER list IS caught since #22837: the hook face re-emits that
  // pattern as `var { dispatch: { scope } } = ctx;` ahead of the body, and this
  // scan reads the rebound source.
  {
    id: 'dispatch.scope',
    rx: DISPATCH_SCOPE_RX,
    reason:
      '`ctx.dispatch.scope` is not reachable from a sandboxed body — the VM\'s `ctx.dispatch` carries '
      + 'only `mode` and `index` (`scope` is shared object identity across every dispatch of one write, '
      + 'which a copy into the sandbox cannot keep), so writing through it is a TypeError at run time '
      + '(and under a hook\'s default `onError: \'abort\'` that aborts the triggering write) and a '
      + 'guarded read sees `undefined`. Do the batch-scoped work once, at `ctx.dispatch.index === 0`, '
      + 'or keep cross-dispatch state in the record itself through `ctx.api`; `ctx.dispatch.mode` and '
      + '`ctx.dispatch.index` are unaffected. Alternatively leave this handler bundled so it runs '
      + 'in-process, where the engine\'s shared `scope` exists',
  },
  // [#22810] The sibling: `HookContextSchema.submitted` is "NOT marshalled into
  // the sandboxed `body` face, for the same reason `dispatch.scope` is not",
  // and `buildSandboxContext` assembles the face key by key without it. A
  // lowered body reads `undefined` — measured: `typeof ctx.submitted` is
  // `'object'` in-process on an update and `'undefined'` from the artifact —
  // so a guard written on it evaluates as if nothing were submitted, with no
  // error at all. The silent half of this family, which is why it is refused
  // rather than left to fail at run time.
  //
  // Reach: `ROOT_RECEIVER`, ungated — no `dispatch`-style anchor exists for a
  // top-level context member. `ctx.input.submitted` / `ctx.previous.submitted`
  // (a field of that name, read through a record image) are NOT refused.
  // Over-refused: `.submitted` off a root-bound row (`row.submitted`), a
  // destructured field of that name (`const { submitted } = ctx.input`), and
  // `x.submitted` inside a string. Knowingly NOT caught: computed keys,
  // `Reflect.get`, and a parenthesised receiver. Parameter-list destructuring
  // (`async ({ input, submitted }) => …`) is caught through the rebind, as
  // above.
  {
    id: 'submitted',
    rx: SUBMITTED_RX,
    reason:
      '`ctx.submitted` is not reachable from a sandboxed body — the VM\'s `ctx` is assembled key by key '
      + 'and does not carry the caller\'s submission, so it reads `undefined` there: a guard written on it '
      + 'evaluates as if nothing were submitted, and reaching into it is a TypeError at run time. To '
      + 'derive a value from a read-only field, read the stored row on `ctx.previous`, which is the '
      + 'correct source either way. Alternatively leave this handler bundled so it runs in-process, '
      + 'where `ctx.submitted` carries the caller\'s submission on update',
  },
  // [#22837] The rest of the family, found by deriving it rather than by
  // waiting for the next report: the members `HookContextSchema`
  // (packages/spec/src/data/hook.zod.ts) declares, that objectql's engine sets
  // on every hook-context assembly site, and that `buildSandboxContext`
  // (runtime/src/sandbox/body-runner.ts) does not copy. Hook face only — they
  // are measured against the HOOK context; the action face's lowering is
  // unchanged.
  //
  // `provenance` WAS the silent half of this family, like `submitted`, and is
  // no longer a member of it: since #25905 `buildSandboxContext` carries the
  // declared `HookContextSchema.provenance` across the sandbox boundary (its
  // three members, each a string or absent, frozen in the VM), so a body reads
  // `ctx.provenance?.flowRunId` exactly as an in-process handler does and a
  // handler reading it lowers. The enumeration pin
  // (test/lowered-body-face-enumeration.test.ts) holds that classification.
  // `ql` and `transaction` are live host objects — the engine, a driver
  // transaction handle — that a copy into the VM heap cannot carry, the
  // `.sudo(` shape one level up: real in-process, absent from the body.
  {
    id: 'ql',
    rx: hookContextMemberRx('ql'),
    face: 'hook',
    reason:
      '`ctx.ql` is not reachable from a sandboxed body — the VM\'s `ctx` carries no engine handle (a live '
      + 'engine cannot be copied into the sandbox), so a call through it is a TypeError at run time (and '
      + 'under a hook\'s default `onError: \'abort\'` that aborts the triggering write). Reach other '
      + 'objects through `ctx.api.object(name)`, which is the body\'s data channel. Alternatively leave '
      + 'this handler bundled so it runs in-process, where `ctx.ql` exists',
  },
  {
    id: 'transaction',
    rx: hookContextMemberRx('transaction', { exemptCalls: true }),
    face: 'hook',
    reason:
      '`ctx.transaction` is not reachable from a sandboxed body — the VM\'s `ctx` carries no transaction '
      + 'handle (a live driver handle cannot be copied into the sandbox), so it reads `undefined` there. '
      + 'A body groups its writes with `ctx.api.transaction(fn)`, which is unaffected. Alternatively leave '
      + 'this handler bundled so it runs in-process, where `ctx.transaction` exists',
  },
];

/**
 * The reason of one refusal, for a function that has no in-process form to fall
 * back to: the remedy "leave this handler bundled" is left out, and off a hook
 * what a hook's `onError` makes of the failure.
 */
export function sandboxRefusalReason(id: SandboxRefusalId, face: 'hook' | 'action' | 'job' | 'flow' = 'hook'): string {
  const reason = (FORBIDDEN_PATTERNS.find((p) => p.id === id)?.reason ?? id)
    .replace(/(?:, or|\. Alternatively) leave this handler bundled[\s\S]*$/, '');
  return face === 'hook' ? reason : reason.replace(/ \(and under a hook's default[^)]*\)/, '');
}

/**
 * [#38690] The step from a receiver to its member as the publish rule
 * (`validate-action-body-capabilities`) reads it: `?.` or `.`, whitespace
 * allowed on either side. `ctx.log.info`, `ctx?.log.info`, `ctx.log?.info` and
 * `ctx . log . info` reach the same sandbox gate, so each infers its token.
 */
const MEMBER_STEP = String.raw`\s*\??\.\s*`;

/**
 * [#38690] A `ctx`-anchored member-leaf gate: `RECEIVER.MEMBER.LEAF` through
 * {@link MEMBER_STEP} on both steps. No call is required (`\b` after the leaf,
 * as before): `ctx.log.info?.(…)` and `ctx.log.info (…)` match, and so does a
 * bare read of the leaf, which over-infers a grant the sandbox never checks.
 */
function memberLeafRx(receiver: string, member: string, leaves: string): RegExp {
  return new RegExp(String.raw`${receiver}${MEMBER_STEP}${member}${MEMBER_STEP}(?:${leaves})\b`);
}

/**
 * [#38690] The source with each comment blanked to spaces (offsets and newlines
 * kept), strings and template literals left as they are. The publish rule reads
 * a body with its comments blanked, so `ctx./* … *\/log.info(…)` and a member
 * step broken by a line comment are a gated call to it; the patterns below read
 * this copy as well as the source itself, so a comment between the steps does
 * not hide the call, and a spelling inside a comment still infers what it
 * inferred before. The walk is not the rule's own (`maskBodySource` in
 * `@objectstack/lint`): it keeps strings, and it does not read a regular
 * expression as one, so what stands behind a quote, a backtick or two slashes
 * in one may be misread, and a gated call there with a comment between its steps
 * is missed.
 */
function blankComments(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? source.length : nl;
      blank(i, end);
      i = end;
    } else if (ch === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? source.length : close + 2;
      blank(i, end);
      i = end;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === '\\') j++;
        else if (ch !== '`' && source[j] === '\n') break;
        j++;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

const CAPABILITY_PATTERNS: Array<{ rx: RegExp; cap: 'api.read' | 'api.write' | 'api.transaction' | 'crypto.uuid' | 'log' | 'email.send' | 'activity.append' | 'calendar.read' | 'notification.send' | 'settings.read' }> = [
  // Match `ctx.api.object(...)` directly OR a local alias like
  // `const api = ctx.api;` then `api.object(...)`. We accept any
  // identifier (or chain) ending in `.object(...)` followed by a known
  // read/write method — over-inclusive, and for these tokens harmless: an
  // over-inferred grant is one the body never exercises, and the sandbox
  // checks a grant only at a call. One token is the exception, see the door
  // patterns at the end of this list.
  { rx: /\.object\s*\([^)]+\)\s*\.\s*(?:find|findOne|count|aggregate|get|list)\b/, cap: 'api.read' },
  // [#35143] `updateMany` / `deleteMany` spelled out: `update\b` does not match
  // inside either name, and both are sandbox `api.write` leaves. `updateById`
  // likewise, for the same reason: the id-first single-record write the spec
  // contract declares, installed behind `api.write`.
  { rx: /\.object\s*\([^)]+\)\s*\.\s*(?:insert|updateById|updateEach|updateMany|update|upsert|deleteMany|delete|patch|remove|create)\b/, cap: 'api.write' },
  // A read that holds its records (`lockRows: true` in the query of `find` /
  // `findOne`) makes other writers wait, so the sandbox asks for `api.write`
  // beside `api.read`. The option may be built apart from the call, so the
  // name alone counts, anywhere in the body but spelled `false`. That includes a
  // string: reading quoted keys and missing one would lower a body the sandbox
  // refuses, and the extra grant opens nothing the body does not call.
  { rx: /\blockRows\b(?!['"]?\s*:\s*false\b)/, cap: 'api.write' },
  // [#38653] `ctx.api.transaction(fn)`, the body's one transaction route: the
  // sandbox installs it on `ctx.api` and gates it behind `api.transaction`
  // (`installTxLeaf`, quickjs-runner.ts), so a handler that calls it and is
  // lowered without the token is refused at the call. Read in the shapes the
  // hook-face refusal of `ctx.transaction` above leaves standing as this route:
  //
  // - a call of `.transaction` off any receiver, `?.` allowed on either side
  //   (`ctx.api.transaction(…)`, `api.transaction(…)` off a root alias of
  //   `ctx.api`, `ctx.api?.transaction?.(…)`). Receiver-loose like the
  //   `.object(…)` patterns: `api.transaction` is no door, so an over-inferred
  //   grant opens nothing the body does not call, and `api.write` stays a
  //   separate grant;
  // - the member destructured off its receiver (`const { transaction } =
  //   ctx.api`, nested `const { api: { transaction } } = ctx`), whose bare
  //   `transaction(fn)` call reaches the same gate: the VM's sugar closes over
  //   the context and reads no `this`.
  //
  // A read of a `transaction` FIELD (`ctx.input.transaction`) is no call and
  // infers nothing.
  { rx: /\.\s*transaction\s*(?:\?\.\s*)?\(|\{[^{}]*\btransaction\b[^{}]*\}(?:\s*\})*\s*=(?![=>])/, cap: 'api.transaction' },
  { rx: memberLeafRx('ctx', 'crypto', 'randomUUID'), cap: 'crypto.uuid' },
  // NO `ctx.crypto.hash` pattern: the `crypto.hash` token was removed in spec 17
  // (#4391) because the sandbox never installed the function. Inferring a
  // capability from a call that always threw is what let `os build` bless a
  // dead body — the inference was the amplifier, not the safety net.
  { rx: memberLeafRx('ctx', 'log', 'info|warn|error|debug'), cap: 'log' },
  // [#11293] `ctx.title(field)` — the RELATED-record form, and only that form.
  // `ctx.title()` resolves this record's title (formula included) from the
  // state the hook is already firing on — no read over its own columns, and
  // only its declaration's one hop through a reference otherwise — so it
  // needs no capability and inferring one for it would tax the majority case
  // with a grant it never exercises. The argument form costs exactly one
  // `findOne` through the body's own read channel, which is the same read
  // `ctx.api.object(...).findOne()` would do and gets the same token.
  //
  // `[^)\s]` after the paren is what distinguishes the two: `ctx.title()` and
  // `ctx.title( )` do not match, `ctx.title('account_id')` does, and [#38690]
  // so do the optional call `ctx.title?.('account_id')` and `ctx?.title(…)`,
  // which the publish rule reads as the same call. Receiver-loose
  // like the `.object(...)` patterns above, for the same reason — a local alias
  // (`const t = ctx.title`) must not silently UNDER-infer, since that failure
  // arrives as a sandbox refusal at run time, far from its cause. Over-inferring
  // grants a token the body may not use, which the sandbox simply never checks.
  { rx: /\.\s*title\s*(?:\?\.\s*)?\(\s*[^)\s]/, cap: 'api.read' },
  // The two platform doors: a call to the door is what its token grants.
  //
  // ⛔ An over-inferred `email.send` is NOT harmless on a hook. A hook body may
  // not be granted it (ruling 6843314411 on #32004: a message cannot be taken
  // back if the write that runs the hook rolls back), and the hook's parse
  // refuses a body that carries it, so the build fails on a handler whose
  // source merely spells `ctx.email.send` without calling it: a string, or a
  // branch that never runs (a comment does not count; the lowered source
  // carries none). That failure is the rule working: the remedy is
  // to take the spelling out of the hook handler, and mail on a record change
  // goes through an action, a job or a flow. An action or a job body is
  // granted the token as before.
  // [#38690] Every spelling the publish rule reads counts here too, so
  // `ctx?.email.send(…)` and `ctx.email?.send(…)` on a hook are refused at
  // build like `ctx.email.send(…)`.
  { rx: memberLeafRx('ctx', 'email', 'send'), cap: 'email.send' },
  { rx: memberLeafRx('ctx', 'activity', 'append'), cap: 'activity.append' },
  { rx: memberLeafRx('ctx', 'workCalendar', 'workingDays'), cap: 'calendar.read' },
  { rx: memberLeafRx('ctx', 'notification', 'send'), cap: 'notification.send' },
  { rx: memberLeafRx('ctx', 'settings', 'read'), cap: 'settings.read' },
];

/** The read leaves the `api.read` pattern above names, as one alternation. */
const OBJECT_READ_LEAVES = 'find|findOne|count|aggregate|get|list';

/** The write leaves the `api.write` pattern above names, as one alternation. */
const OBJECT_WRITE_LEAVES = 'insert|updateById|updateEach|updateMany|update|upsert|deleteMany|delete|patch|remove|create';

/** The index of the `)` closing the `(` at `open`, or -1. Counts nesting; strings are not special. */
function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
  }
  return -1;
}

/**
 * [#35143] Whether the body calls one of `leaves` through `.object(...)` in a
 * shape the single-regex `api.read` / `api.write` patterns cannot read — the
 * shapes the publish checks `action-body-write-capability-undeclared` and
 * `action-body-capability-undeclared` / `hook-body-capability-undeclared` read,
 * so a handler `os build` lowers is never refused by the next step of the same
 * build:
 *
 * - an argument holding a call or other parentheses: `ctx.api.object(name()).update(…)`;
 * - `?.` before the leaf: `ctx.api.object('x')?.update(…)`;
 * - a bound handle: `const repo = ctx.api.object('x'); … repo.update(…)`,
 *   [#38777] its receiver chain split by a line break or a line comment as
 *   the rule reads it (`const repo = ctx.api // c` then `.object('x');`).
 *
 * Asked twice, once per token: {@link callsObjectWriteThroughHandle} for the
 * write leaves and {@link callsObjectReadThroughHandle} (#38653) for the read
 * leaves — one walk, so a read and a write through the same handle are read
 * the same way.
 *
 * Receiver-loose like the patterns above, for their reason: an over-inferred
 * grant is one the sandbox never checks, an under-inferred one is a 403 at
 * every call.
 */
function callsObjectLeafThroughHandle(source: string, leaves: string): boolean {
  const chainedLeaf = new RegExp(String.raw`^\s*\??\.\s*(?:${leaves})\b`);
  const handles: string[] = [];
  for (const m of source.matchAll(/\??\.\s*object\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = closingParen(source, open);
    if (close < 0) continue;
    const after = source.slice(close + 1);
    if (chainedLeaf.test(after)) return true;
    // The receiver chain between `=` and `.object` takes the rule's own step:
    // whitespace on either side of a dot, a line break included, and (in the
    // comment-blanked copy this is also asked over) a comment.
    const bound = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?[\w$.?\s]*$/.exec(source.slice(0, m.index ?? 0));
    if (bound && /^\s*(?:;|\n|$)/.test(after)) handles.push(bound[1]);
  }
  return handles.some((name) =>
    new RegExp(String.raw`(?<![\w$.])${name.replace(/\$/g, '\\$')}\s*\??\.\s*(?:${leaves})\s*\(`).test(source),
  );
}

/** [#35143] A write leaf through `.object(...)` in a shape the `api.write` regex cannot read. */
function callsObjectWriteThroughHandle(source: string): boolean {
  return callsObjectLeafThroughHandle(source, OBJECT_WRITE_LEAVES);
}

/**
 * [#38653] The read twin: a read leaf through `.object(...)` in a shape the
 * `api.read` regex cannot read — above all a bound handle,
 * `const rows = ctx.api.object('x'); … rows.find(…)`, which a handler that
 * reads and then writes through one handle spells.
 */
function callsObjectReadThroughHandle(source: string): boolean {
  return callsObjectLeafThroughHandle(source, OBJECT_READ_LEAVES);
}

export interface ExtractedBody {
  /** Pure function-body source (without the surrounding `(ctx) => {...}`). */
  source: string;
  /**
   * Capability tokens INFERRED from the body source (see CAPABILITY_PATTERNS).
   * Inference is the only thing that fills this in: the comment-borne override
   * is retired (see this file's header). An author whose needs differ from what
   * inference derives writes `body.capabilities` on the hook instead.
   */
  capabilities: Array<'api.read' | 'api.write' | 'api.transaction' | 'crypto.uuid' | 'log' | 'email.send' | 'activity.append' | 'calendar.read' | 'notification.send' | 'settings.read'>;
  /** True when source is a single expression (arrow with implicit return). */
  isExpression: boolean;
}

/**
 * Extract the body source from a HOOK handler. Throws on forbidden patterns.
 *
 * The published entry (`@objectstack/cli/hook-body`) and the `hook` face of
 * {@link extractLoweredBody}: what `os build` does to a `hooks[*].handler`, and
 * what `os lint` judges it by.
 */
export function extractHookBody(fn: (...a: unknown[]) => unknown, originLabel: string): ExtractedBody {
  return extractLoweredBody(fn, originLabel, 'hook');
}

/**
 * Extract the body source from a callable lowered for `face`. Throws on
 * forbidden patterns.
 *
 * `lowerCallables` and `os lint` call this with the face of the slot the
 * callable sits in — `hook` for `hooks[*].handler`, `action` for an action's
 * `target` — so both judge a callable by the wrapper its body will really run
 * in. Internal: the published entry is {@link extractHookBody}.
 */
export function extractLoweredBody(
  fn: (...a: unknown[]) => unknown,
  originLabel: string,
  face: LoweringFace,
): ExtractedBody {
  const raw = String(fn);

  // Strip leading function/arrow header and trailing closing brace so the
  // result is a pure block body suitable for `new Function('ctx', body)`.
  // [#22860] Read off the TypeScript parse of the handler, the same node the
  // parameter rebind below reads, never off a scan of the text.
  const parsed = parseFunction(raw);
  const block = parsed ? peelToBlockBody(parsed) : null;
  if (!parsed || !block) {
    throw new HookBodyExtractionError(
      'unparseable',
      originLabel,
      `[hook-body-extract] could not parse the body of ${originLabel}; ` +
        `please rewrite the handler as a single arrow function or named function expression`,
    );
  }

  // [#22837] The hook face binds `ctx` and nothing else, so the handler's own
  // parameter is re-emitted as the body's first statement — or the handler is
  // refused, naming the parameter, when that cannot be done faithfully. Every
  // check below reads the REBOUND source, so a member destructured in the
  // parameter list (`({ input, submitted })`) meets the same refusal as one
  // destructured in the body. [#38800] The action face binds `input` and
  // `ctx`, and re-emits each renamed parameter onto the binding at its
  // position the same way.
  const rebind = face === 'hook'
    ? planHookParameterRebind(parsed, raw, originLabel)
    : planActionParameterRebind(parsed, raw, originLabel);
  const source = rebind.prologue === ''
    ? block.source
    : rebind.prologue + (/^\s/.test(block.source) ? '' : ' ') + block.source;

  // Reject any forbidden token before we ship the source as metadata.
  for (const { rx, reason, face: only } of FORBIDDEN_PATTERNS) {
    if (only !== undefined && only !== face) continue;
    if (rx.test(source)) {
      throw new HookBodyExtractionError(
        'forbidden-token',
        originLabel,
        `[hook-body-extract] ${originLabel}: ${reason}\n` +
          `--- offending body source ---\n${source.slice(0, 400)}${source.length > 400 ? '…' : ''}`,
      );
    }
  }

  // #1876 — a handler that references a MODULE-SCOPE identifier (a helper, an
  // imported binding, a top-level const) is NOT self-contained: shipping it as
  // a metadata-only `body` would throw `ReferenceError` at runtime (the
  // reference ships without its definition). Detect those free identifiers and
  // throw — the caller catches this and keeps the handler in the BUNDLED form,
  // where esbuild carries the real closure along. The whole `fn` source (params
  // included) is analyzed so parameters are correctly in scope — which, on the
  // hook face, is now TRUE of the lowered body too: the rebind above binds them.
  const { free, nodeOnly, unparsed } = detectFreeIdentifiers(raw);
  if (!unparsed && free.length > 0) {
    throw new HookBodyExtractionError(
      'free-identifiers',
      originLabel,
      freeIdentifierRefusal(originLabel, free, nodeOnly),
      free,
      nodeOnly,
    );
  }

  // Infer capabilities from API surface usage, [#38690] over the source and
  // over its comment-blanked copy (see blankComments).
  const inferred = new Set<ExtractedBody['capabilities'][number]>();
  const aliases = bodyMemberAliases(parsed, face, rebind);
  for (const scanned of new Set([source, blankComments(source)])) {
    for (const { rx, cap } of CAPABILITY_PATTERNS) {
      if (rx.test(scanned)) inferred.add(cap);
    }
    // [#35143] [#38653] The `.object(...)` write and read shapes one regex cannot read; see the helper.
    if (callsObjectWriteThroughHandle(scanned)) inferred.add('api.write');
    if (callsObjectReadThroughHandle(scanned)) inferred.add('api.read');
    // [#22837] The ctx-anchored patterns above spell `ctx.`; a rebound body
    // reaches the same members through the handler's own names, [#38690]
    // any body through a local bound to `ctx.MEMBER` or destructured off `ctx`,
    // and [#38733] through a local bound once to the context itself.
    for (const cap of reboundCapabilities(scanned, rebind, aliases)) inferred.add(cap);
  }

  return {
    source,
    capabilities: [...inferred].sort(),
    isExpression: block.isExpression,
  };
}

/**
 * The closed set of host names the sandbox answers with a FIRST-CLASS
 * replacement, so the refusal can name it.
 *
 * Deliberately one entry, not a mechanism. `console` is the host-only name an
 * ordinary handler is most likely to reach for, and "keep it in a string
 * handler ref" is poor advice for a log line when the platform's own answer is
 * one capability away. Every other member of `NODE_ONLY_GLOBALS` has no
 * in-sandbox equivalent to point at, and inventing one per name would be a
 * second, unmeasured contract growing beside the measured set.
 */
const SANDBOX_REPLACEMENTS: Readonly<Record<string, string>> = {
  console: 'For logging specifically the sandbox has `ctx.log` — declare the `log` capability and '
    + 'call `ctx.log.info(...)`.',
};

/**
 * The prose for a `free-identifiers` refusal.
 *
 * ⛔ The module-scope-only sentence is BYTE-IDENTICAL to what this function
 * threw before #14301 — `os build`'s warn-and-bundle line, `--strict-body`'s
 * per-callable diagnostic and `content/docs/automation/hook-bodies.mdx` all
 * quote it, and a refusal that reads differently would be a documentation break
 * wearing a refactor's clothes. The host-only branch is ADDITIONAL prose for a
 * case that could not previously arrive here at all (the names were allowlisted
 * away), so it breaks no quotation.
 *
 * The two branches exist because the remedies are opposite and a wrong remedy
 * is worse than none: "inline the helper" is impossible for `Intl`, and an
 * author (or a code-writing model) who tries it lands on a second broken shape.
 */
function freeIdentifierRefusal(
  originLabel: string,
  free: readonly string[],
  nodeOnly: readonly string[],
): string {
  const head =
    `[hook-body-extract] ${originLabel}: handler references identifier(s) not in scope at runtime: ` +
    `${free.join(', ')}. `;

  if (nodeOnly.length === 0) {
    return (
      head +
      `Module-scope helpers/imports aren't shipped with a metadata-only body, so ` +
      `this handler will be BUNDLED instead (no behavior change). To make it body-only, inline the ` +
      `helper(s) into the handler or move the logic behind \`ctx\` (e.g. \`ctx.api\`).`
    );
  }

  const names = nodeOnly.join(', ');
  const isAre = nodeOnly.length === 1 ? 'is' : 'are';
  const itThem = nodeOnly.length === 1 ? 'it' : 'them';
  const moduleScope = free.filter((n) => !nodeOnly.includes(n));
  const tail =
    moduleScope.length > 0
      ? ` The remaining name(s) — ${moduleScope.join(', ')} — are module-scope helpers/imports: ` +
        `inline them into the handler or move the logic behind \`ctx\` (e.g. \`ctx.api\`).`
      : '';
  const hint = nodeOnly.map((n) => SANDBOX_REPLACEMENTS[n]).filter(Boolean).join(' ');
  // [#28898] The sandbox's `Intl` is partial, so a refused `Intl` name says
  // which part exists: "does not provide Intl" alone is false of the namespace.
  const intlNote = nodeOnly.some((n) => n === 'Intl' || n.startsWith('Intl.'))
    ? ' (of `Intl` it provides `Intl.DateTimeFormat` only)'
    : '';

  return (
    head +
    `${names} ${isAre} not available in the hook sandbox — the QuickJS build the runtime evaluates a ` +
    `lowered body in does not provide ${itThem}${intlNote}, so the body would throw in production ` +
    `while validate, typecheck, test and build all stay green (they run the raw function in Node, ` +
    `where ${itThem} exist${nodeOnly.length === 1 ? 's' : ''}). This handler will be BUNDLED instead ` +
    `(no behavior change). To keep it as metadata, keep the check in a string handler ref — put the ` +
    `function in the top-level \`functions:\` map and write \`handler: 'fn_name'\` — or move it to a ` +
    `validation rule.${hint ? ' ' + hint : ''}` +
    tail
  );
}

/**
 * What a face prepends to a lowered body, and the names the rebound body
 * reaches the context through (#22837; the action face, #38800).
 */
interface ParameterRebind {
  /**
   * `var <param> = ctx;` on the hook face, `var <param> = input; var <param> = ctx;`
   * (each only when renamed) on the action face — or `''` when every parameter
   * already is its wrapper binding, or there is none.
   */
  prologue: string;
  /** Names bound to the WHOLE context: an identifier parameter, an object-rest element. */
  contextRoots: readonly string[];
  /** Names bound to ONE capability-bearing member: `({ log: l })` binds `l` to `ctx.log`. */
  memberLocals: Readonly<Record<'log' | 'crypto' | 'title' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings', readonly string[]>>;
}

const NO_REBIND: ParameterRebind = { prologue: '', contextRoots: [], memberLocals: { log: [], crypto: [], title: [], email: [], activity: [], workCalendar: [], notification: [], settings: [] } };

/**
 * The context members {@link CAPABILITY_PATTERNS} infers a token from. A
 * destructuring parameter that reaches one of them must bind it to a plain
 * name, which {@link reboundCapabilities} can follow; a nested pattern or a
 * computed key under one of them could not be followed, and a body the build
 * under-grants is refused by the sandbox at run time.
 */
const CAPABILITY_BEARING_MEMBERS: ReadonlySet<string> = new Set(['api', 'log', 'crypto', 'title', 'email', 'activity', 'workCalendar', 'notification', 'settings']);

/**
 * A hook-face refusal that names the PARAMETER, in the family's wording: what
 * the sandbox cannot supply, why that fails at run time, the remedy, and the
 * bundled alternative.
 */
function parameterRefusal(originLabel: string, raw: string, reason: string): HookBodyExtractionError {
  return new HookBodyExtractionError(
    'forbidden-token',
    originLabel,
    `[hook-body-extract] ${originLabel}: ${reason}. Alternatively leave this handler bundled so it runs ` +
      `in-process, where it receives the context under whatever parameter it declares\n` +
      `--- offending handler source ---\n${raw.slice(0, 400)}${raw.length > 400 ? '…' : ''}`,
  );
}

/**
 * Plan the hook face's parameter rebind (#22837), or refuse the handler.
 *
 * The runtime runs a hook body as `(async (ctx) => { SOURCE })`, and objectql
 * calls an in-process hook handler as `handler(ctx)` — one argument, the
 * context. So a handler's ONE parameter is the context under the author's
 * name, and re-emitting it as `var <param> = ctx;` ahead of the body runs the
 * author's code as written. The parameter is read off the TypeScript parse of
 * the handler ({@link parseFunction}, the function-node reading that
 * {@link detectFreeIdentifiers} performs, so the free-identifier verdict and
 * this rebind agree on what the parameter binds) — the same node
 * {@link peelToBlockBody} reads the body off (#22860), so the prologue and the
 * statements it precedes come from one reading of the handler.
 *
 * `var`, not `const`: a parameter is a mutable, function-scoped binding. A
 * handler may reassign it (`input = { ...input }` off a `({ input })`), which a
 * `const` would turn into a TypeError the in-process handler never throws, and a
 * body may re-declare it with `var`, which a `let`/`const` would turn into a
 * SyntaxError. `var` is the one spelling with a parameter's semantics.
 *
 * Refused, naming the parameter, is what cannot be re-emitted faithfully: more
 * than one parameter (the second has nothing to bind to), a default value and a
 * rest parameter (neither survives as a plain binding of `ctx`), a pattern that
 * binds the name `ctx` itself, a body that declares `ctx` (or the parameter's
 * own names) with `let` / `const` / `class` / `function` where the prologue
 * would read it, and a destructured capability-bearing member the capability
 * inference cannot follow. A handler whose parameter is `ctx`, or that takes
 * none, gets no prologue: it lowers byte-identically to before.
 */
function planHookParameterRebind(
  fn: ts.FunctionLikeDeclarationBase,
  raw: string,
  originLabel: string,
): ParameterRebind {
  const params = fn.parameters;
  if (params.length === 0) return NO_REBIND;

  if (params.length > 1) {
    throw parameterRefusal(
      originLabel,
      raw,
      `the handler takes ${params.length} parameters (${params.map((p) => `\`${p.getText()}\``).join(', ')}), and a ` +
        `lowered hook body is run with exactly one binding, \`ctx\` — the context, which is also the only ` +
        `argument an in-process hook handler is called with. The build rebinds the first parameter to it; the ` +
        `others have nothing to bind to, so a body naming them throws a ReferenceError at run time. Take the ` +
        `context as the one parameter (under any name, or as a destructuring pattern)`,
    );
  }

  const [param] = params;
  const text = param.getText();
  if (param.dotDotDotToken) {
    throw parameterRefusal(
      originLabel,
      raw,
      `the rest parameter \`${text}\` cannot be rebound to the one binding a lowered hook body is run with, ` +
        `\`ctx\`, so a body naming it throws a ReferenceError at run time. Take the context as the one ` +
        `parameter (under any name, or as a destructuring pattern)`,
    );
  }
  if (param.initializer) {
    throw parameterRefusal(
      originLabel,
      raw,
      `the parameter \`${text}\` carries a default value, which a lowered hook body cannot reproduce: the ` +
        `build re-emits the parameter as a plain binding of \`ctx\`, the one name the sandbox binds. The ` +
        `context is always passed, so drop the default`,
    );
  }

  const name = param.name;
  if (ts.isIdentifier(name) && name.text === 'ctx') return NO_REBIND;

  const bound = bindingNames(name);
  if (bound.includes('ctx')) {
    throw parameterRefusal(
      originLabel,
      raw,
      `the parameter \`${text}\` binds a name \`ctx\`, which is the name a lowered hook body receives the ` +
        `context under, so the build cannot re-emit it as a binding of that context. Rename that binding`,
    );
  }
  const clash = shadowingDeclarations(fn).find((n) => n === 'ctx' || bound.includes(n));
  if (clash !== undefined) {
    throw parameterRefusal(
      originLabel,
      raw,
      `the handler declares \`${clash}\` in its body with \`let\` / \`const\` / \`class\` / \`function\`, and ` +
        `a lowered hook body re-emits the parameter \`${text}\` as \`var ${text} = ctx;\` in that same scope, ` +
        `which that declaration would shadow or collide with. Rename the declaration`,
    );
  }

  const { contextRoots, memberLocals } = contextParameterBindings(param, 'hook', (reason) => parameterRefusal(originLabel, raw, reason));
  return { prologue: `var ${name.getText()} = ctx;`, contextRoots, memberLocals };
}

/**
 * The names a parameter rebound to `ctx` reaches the context through, for the
 * capability inference: an identifier is a context root, and so is an
 * object-rest element; a plain element destructuring a capability-bearing
 * member binds that member. A capability-bearing member taken apart further
 * (a nested pattern) or a computed key could not be followed, so the lowered
 * body would be under-granted, and is refused through `refuse`. `title` is
 * collected on the hook face alone: the host builds `ctx.title` only for hook
 * bodies.
 */
function contextParameterBindings(
  param: ts.ParameterDeclaration,
  face: LoweringFace,
  refuse: (reason: string) => HookBodyExtractionError,
): Pick<ParameterRebind, 'contextRoots' | 'memberLocals'> {
  const name = param.name;
  const text = param.getText();
  const contextRoots: string[] = [];
  const memberLocals: Record<'log' | 'crypto' | 'title' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings', string[]> = { log: [], crypto: [], title: [], email: [], activity: [], workCalendar: [], notification: [], settings: [] };
  if (ts.isIdentifier(name)) {
    contextRoots.push(name.text);
  } else if (ts.isObjectBindingPattern(name)) {
    for (const el of name.elements) {
      if (el.dotDotDotToken) {
        if (ts.isIdentifier(el.name)) contextRoots.push(el.name.text);
        continue;
      }
      const key = el.propertyName
        ? ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName)
          ? el.propertyName.text
          : undefined
        : ts.isIdentifier(el.name)
          ? el.name.text
          : undefined;
      if (key !== undefined && !CAPABILITY_BEARING_MEMBERS.has(key)) continue;
      if (key === undefined || !ts.isIdentifier(el.name)) {
        throw refuse(
          `the parameter \`${text}\` reaches ${key === undefined ? 'a context member through a computed key' : `\`ctx.${key}\` through a nested pattern`}, ` +
            `which the build's capability inference cannot follow, so the lowered body would be refused the ` +
            `capability it uses at run time. Destructure ${key === undefined ? 'the member' : `\`${key}\``} to a plain name ` +
            `(\`{ ${key ?? 'log'} }\`), or read it as \`ctx.${key ?? 'log'}\``,
        );
      }
      if (key === 'api' || (key === 'title' && face !== 'hook')) continue;
      memberLocals[key as 'log' | 'crypto' | 'title' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings'].push(el.name.text);
    }
  }
  return { contextRoots, memberLocals };
}

/** The bindings an action body's wrapper, `(async (input, ctx) => { SOURCE })`, gives it, by parameter position. */
const ACTION_WRAPPER_BINDINGS = ['input', 'ctx'] as const;

/**
 * An action-face refusal that names the PARAMETER: what the wrapper cannot
 * supply and the remedy. Same family and kind as {@link parameterRefusal}.
 */
function actionParameterRefusal(originLabel: string, raw: string, reason: string): HookBodyExtractionError {
  return new HookBodyExtractionError(
    'forbidden-token',
    originLabel,
    `[hook-body-extract] ${originLabel}: ${reason}. Or name the parameters \`(input, ctx)\`, the names the ` +
      `lowered body is run with\n` +
      `--- offending handler source ---\n${raw.slice(0, 400)}${raw.length > 400 ? '…' : ''}`,
  );
}

/**
 * Plan the action face's parameter rebind (#38800), or refuse the target.
 *
 * The runtime runs an action body as `(async (input, ctx) => { SOURCE })`, so
 * `input` (the action's params) and `ctx` (the action context) are the only
 * names it binds, by position. A target that names its parameters otherwise —
 * `async (input, c) => { c.log.info('x') }`, `async (args, ctx) => …`,
 * `async ({ amount }, ctx) => …` — lowered at exit 0 with those names unbound,
 * so the action threw `ReferenceError` at its first call. Each renamed
 * parameter is now re-emitted ahead of the body as a `var` of the binding at
 * its position (`var c = ctx;`, `var { amount } = input;`), for the reason the
 * hook face uses `var` ({@link planHookParameterRebind}), and the author's
 * code runs as written. The rebound second parameter is a context root for
 * the capability inference, as the hook face's one parameter is, so
 * `c.log.info(…)` infers `log` as `ctx.log.info(…)` does.
 *
 * Left exactly as before — no prologue, the same bytes — is a target whose
 * first two parameters are each a plain `input` or `ctx` (a default on one
 * included, which the wrapper never leaves `undefined` to trigger): every name
 * it reads is bound by the wrapper already. That covers `(input, ctx)`, a lone
 * `(ctx)` (it reads the wrapper's `ctx`, the action context, which is what a
 * one-parameter `(ctx)` handler means) and no parameters at all. A parameter
 * past the second is never rebound: the wrapper has nothing for it either way.
 *
 * Refused, naming the parameter, is what cannot be re-emitted faithfully once
 * a prologue is needed: a renamed parameter with a default value or a rest
 * parameter, a parameter that binds `input` or `ctx` other than as the plain
 * name at its own position (`(c, input)`, `(ctx, c)`, a pattern binding either
 * name, which the other position's `var` would clobber or read clobbered), a
 * body that declares a rebound name or a wrapper binding with `let` / `const`
 * / `class` / `function` where the prologue would meet it, and a destructured
 * capability-bearing member the inference cannot follow.
 */
function planActionParameterRebind(
  fn: ts.FunctionLikeDeclarationBase,
  raw: string,
  originLabel: string,
): ParameterRebind {
  const params = fn.parameters;
  const refuse = (reason: string): HookBodyExtractionError => actionParameterRefusal(originLabel, raw, reason);
  const wrapperNamed = (param: ts.ParameterDeclaration): boolean =>
    !param.dotDotDotToken && ts.isIdentifier(param.name) && (ACTION_WRAPPER_BINDINGS as readonly string[]).includes(param.name.text);
  if (params.slice(0, ACTION_WRAPPER_BINDINGS.length).every(wrapperNamed)) return NO_REBIND;

  const prologue: string[] = [];
  const rebound: string[] = [];
  let context: Pick<ParameterRebind, 'contextRoots' | 'memberLocals'> = NO_REBIND;
  params.slice(0, ACTION_WRAPPER_BINDINGS.length).forEach((param, i) => {
    const wrapper = ACTION_WRAPPER_BINDINGS[i];
    const text = param.getText();
    if (!param.dotDotDotToken && ts.isIdentifier(param.name) && param.name.text === wrapper) return;
    if (param.dotDotDotToken) {
      throw refuse(
        `the rest parameter \`${text}\` cannot be rebound to \`${wrapper}\`, the binding a lowered action body is ` +
          `run with at that position, so a body naming it throws a ReferenceError at run time. Take the params and ` +
          `the context as two plain parameters`,
      );
    }
    if (param.initializer) {
      throw refuse(
        `the parameter \`${text}\` carries a default value, which a lowered action body cannot reproduce: the ` +
          `build re-emits the parameter as a plain binding of \`${wrapper}\`, the name the wrapper binds at that ` +
          `position, and the wrapper always passes it. Drop the default`,
      );
    }
    const clash = bindingNames(param.name).find((n) => (ACTION_WRAPPER_BINDINGS as readonly string[]).includes(n));
    if (clash !== undefined) {
      throw refuse(
        `the parameter \`${text}\` binds the name \`${clash}\`, which a lowered action body receives ` +
          `${clash === 'input' ? 'the params' : 'the context'} under, so the build cannot re-emit it as a binding of ` +
          `\`${wrapper}\`. Rename that binding`,
      );
    }
    if (wrapper === 'ctx') context = contextParameterBindings(param, 'action', refuse);
    prologue.push(`var ${param.name.getText()} = ${wrapper};`);
    rebound.push(...bindingNames(param.name));
  });
  if (prologue.length === 0) return NO_REBIND;

  const shadowed = shadowingDeclarations(fn).find(
    (n) => (ACTION_WRAPPER_BINDINGS as readonly string[]).includes(n) || rebound.includes(n),
  );
  if (shadowed !== undefined) {
    throw refuse(
      `the target declares \`${shadowed}\` in its body with \`let\` / \`const\` / \`class\` / \`function\`, and a ` +
        `lowered action body opens with \`${prologue.join(' ')}\` in that same scope, which that declaration ` +
        `would shadow or collide with. Rename the declaration`,
    );
  }
  return { contextRoots: context.contextRoots, memberLocals: context.memberLocals, prologue: prologue.join(' ') };
}

/** Every name a parameter's binding (an identifier or a pattern) introduces. */
function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const out: string[] = [];
  for (const el of name.elements) {
    if (ts.isBindingElement(el)) out.push(...bindingNames(el.name));
  }
  return out;
}

/**
 * [#38801] Every name an assignment target writes: a name itself, and each name
 * inside a destructuring pattern (`[a, { b, c: d }, ...e] = …`), defaults and
 * nesting included. A member expression writes no name.
 */
function assignmentTargetNames(target: ts.Node): string[] {
  if (ts.isIdentifier(target)) return [target.text];
  if (ts.isParenthesizedExpression(target) || ts.isSpreadElement(target) || ts.isSpreadAssignment(target)) {
    return assignmentTargetNames(target.expression);
  }
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) return assignmentTargetNames(target.left);
  if (ts.isArrayLiteralExpression(target)) return target.elements.flatMap(assignmentTargetNames);
  if (ts.isObjectLiteralExpression(target)) {
    return target.properties.flatMap((p) =>
      ts.isShorthandPropertyAssignment(p) ? [p.name.text]
        : ts.isPropertyAssignment(p) || ts.isSpreadAssignment(p) ? assignmentTargetNames(ts.isPropertyAssignment(p) ? p.initializer : p.expression)
          : []);
  }
  return [];
}

/**
 * The names a handler's body declares where the rebind prologue would meet
 * them: `let` / `const` / `class` and `function` declarations among the body's
 * own statements (a `let`/`const` of `ctx` collides with the wrapper's
 * parameter; a `function` declaration of it is hoisted over it), and `function`
 * declarations in nested blocks too (sloppy-mode block functions are hoisted
 * onto a `var` of the same name, which the prologue's binding now is). `var` is
 * deliberately absent: it re-declares the same binding the prologue writes.
 * Nested functions and classes are their own scope and are not entered.
 */
function shadowingDeclarations(fn: ts.FunctionLikeDeclarationBase): string[] {
  const out: string[] = [];
  const body = fn.body;
  if (!body || !ts.isBlock(body)) return out;
  const visitBlockFunctions = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node)) {
      if (node.name) out.push(node.name.text);
      return;
    }
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    ts.forEachChild(node, visitBlockFunctions);
  };
  for (const stmt of body.statements) {
    if (ts.isVariableStatement(stmt) && stmt.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) {
      for (const decl of stmt.declarationList.declarations) out.push(...bindingNames(decl.name));
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      out.push(stmt.name.text);
    } else {
      visitBlockFunctions(stmt);
    }
  }
  return out;
}

/** A name, escaped for use inside a `RegExp` source. */
function escapeRx(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The members a body-local alias can stand for, each to the names bound to it. */
type MemberLocals = Readonly<Record<'log' | 'crypto' | 'title' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings', readonly string[]>>;

const NO_MEMBER_LOCALS: MemberLocals = { log: [], crypto: [], title: [], email: [], activity: [], workCalendar: [], notification: [], settings: [] };

/** What {@link bodyMemberAliases} reads off a handler's body. */
interface BodyAliases {
  /**
   * [#38733] Body-local names bound once to the WHOLE context (`const c = ctx`,
   * or on the hook face `const c = hookCtx` off a renamed parameter). `ctx`
   * itself and the hook face's own parameter names are not listed: the
   * `ctx`-anchored patterns and {@link ParameterRebind.contextRoots} read them.
   */
  roots: readonly string[];
  /** Body-local names bound once to ONE member of a context root. */
  members: MemberLocals;
}

const NO_BODY_ALIASES: BodyAliases = { roots: [], members: NO_MEMBER_LOCALS };

/** The gated leaves of each member-leaf gate, as one alternation, and the token the call needs. */
const MEMBER_LEAVES: Readonly<Record<'log' | 'crypto' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings', { leaves: string; cap: ExtractedBody['capabilities'][number] }>> = {
  log: { leaves: 'info|warn|error|debug', cap: 'log' },
  crypto: { leaves: 'randomUUID', cap: 'crypto.uuid' },
  email: { leaves: 'send', cap: 'email.send' },
  activity: { leaves: 'append', cap: 'activity.append' },
  workCalendar: { leaves: 'workingDays', cap: 'calendar.read' },
  notification: { leaves: 'send', cap: 'notification.send' },
  settings: { leaves: 'read', cap: 'settings.read' },
};

const ALIASABLE_MEMBERS: ReadonlySet<string> = new Set(['log', 'crypto', 'title', 'email', 'activity', 'workCalendar', 'notification', 'settings']);

/**
 * [#38690] The body-local aliases of a capability-bearing member, in exactly
 * the two shapes the publish rule (`validate-action-body-capabilities`,
 * `memberReceivers`) credits as a receiver of `ctx.MEMBER`:
 *
 * - a local bound to the member itself: `const l = ctx.log` (not `ctx?.log`,
 *   not a chain or an expression built on it);
 * - a plain element destructured off `ctx`: `const { log } = ctx`,
 *   `const { log: l } = ctx` (no default, no rest, no nesting).
 *
 * [#38733] `ctx` there stands for any CONTEXT ROOT, a name the body reaches the
 * whole context through:
 *
 * - `ctx`, the one name the sandbox binds;
 * - the handler's own parameter names the build rebinds to `ctx`
 *   ({@link ParameterRebind.contextRoots}: on the hook face `(c) => …`, on the
 *   action face [#38800] the second parameter `(input, c) => …`, and an
 *   object-rest element), when the body neither re-declares nor assigns them;
 * - a local bound once to one of those two: `const c = ctx`, `const c = hookCtx`
 *   (a plain name, not `ctx?.x`, not a chain). One level: a local bound to such
 *   a local is no root.
 *
 * So `(c) => { const l = c.log }`, `(c) => { const { log } = c }` and
 * `(ctx) => { const c = ctx; const l = c.log }` alias `ctx.log` as
 * `const l = ctx.log` does. A root that is assigned again reaches no member
 * through an alias.
 *
 * Either counts only when the name is declared once in the handler and never
 * assigned or stepped again, so it stands for the member wherever it is read.
 * Read off the handler's parse, so a string or a comment declares nothing.
 * [#38801] The publish rule counts the same way (`scanDeclarations`,
 * `patternAssigned`): a declaration is any declarator of a `const` / `let` /
 * `var` list, a name or an object or array pattern at any depth; a `catch`
 * binding is none, being a parameter of its own block like a nested
 * function's parameter. So `(e) => { const { log } = e; try { … } catch (e) {
 * log.error('x') } }` aliases `ctx.log`. Its other side: a read of the catch
 * binding inside its block, `const e = ctx; try {} catch (e) { e.log.info('x')
 * }`, is read through the outer root and over-infers `log`, which the sandbox
 * never checks. A destructuring assignment (`[c] = …`) and a `for … of` /
 * `for … in` head that declares nothing assign each name again, as `c = …`
 * does.
 * `title` is collected on the hook face alone: the host builds `ctx.title`
 * only for hook bodies.
 *
 * Over-inferring here costs what the receiver-loose patterns above cost and no
 * more: the token is inferred only for a CALL of the gated leaf off the alias,
 * which is the call the sandbox gates.
 */
function bodyMemberAliases(fn: ts.FunctionLikeDeclarationBase, face: LoweringFace, rebind: ParameterRebind = NO_REBIND): BodyAliases {
  const body = fn.body;
  if (!body) return NO_BODY_ALIASES;
  const declared = new Map<string, number>();
  const reassigned = new Set<string>();
  const rootCandidates: Array<{ local: string; from: string }> = [];
  const candidates: Array<{ member: string; local: string; from: string }> = [];
  const visit = (node: ts.Node): void => {
    // [#38801] A catch binding is no declaration here: like a nested
    // function's parameter, it is a parameter of its own block.
    if (ts.isVariableDeclaration(node) && !ts.isCatchClause(node.parent)) {
      for (const n of bindingNames(node.name)) declared.set(n, (declared.get(n) ?? 0) + 1);
      const init = node.initializer;
      if (init && ts.isIdentifier(node.name) && ts.isIdentifier(init)) {
        rootCandidates.push({ local: node.name.text, from: init.text });
      } else if (init && ts.isIdentifier(node.name) && ts.isPropertyAccessExpression(init)
        && !init.questionDotToken && ts.isIdentifier(init.expression) && ALIASABLE_MEMBERS.has(init.name.text)) {
        candidates.push({ member: init.name.text, local: node.name.text, from: init.expression.text });
      } else if (init && ts.isIdentifier(init) && ts.isObjectBindingPattern(node.name)) {
        for (const el of node.name.elements) {
          if (el.dotDotDotToken || el.initializer || !ts.isIdentifier(el.name)) continue;
          const key = el.propertyName === undefined ? el.name.text : ts.isIdentifier(el.propertyName) ? el.propertyName.text : undefined;
          if (key !== undefined && ALIASABLE_MEMBERS.has(key)) candidates.push({ member: key, local: el.name.text, from: init.text });
        }
      }
    } else if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      reassigned.add(node.left.text);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && ts.isIdentifier(node.operand)
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      reassigned.add(node.operand.text);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && (ts.isArrayLiteralExpression(node.left) || ts.isObjectLiteralExpression(node.left))) {
      // [#38801] A destructuring assignment assigns each name in its pattern again.
      for (const n of assignmentTargetNames(node.left)) reassigned.add(n);
    } else if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      // [#38801] So does a `for … of` / `for … in` head that declares nothing.
      for (const n of assignmentTargetNames(node.initializer)) reassigned.add(n);
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  const boundOnce = (n: string): boolean => declared.get(n) === 1 && !reassigned.has(n);
  // [#38733] The context roots: `ctx`, the hook face's rebound parameter names
  // the body leaves alone, and a local bound once to one of those.
  const seeds = new Set(['ctx', ...rebind.contextRoots.filter((n) => !declared.has(n) && !reassigned.has(n))]);
  const roots: string[] = [];
  for (const { local, from } of rootCandidates) {
    if (seeds.has(from) && !seeds.has(local) && boundOnce(local)) roots.push(local);
  }
  const isRoot = (n: string): boolean => seeds.has(n) || roots.includes(n);
  const out: Record<'log' | 'crypto' | 'title' | 'email' | 'activity' | 'workCalendar' | 'notification' | 'settings', string[]> = { log: [], crypto: [], title: [], email: [], activity: [], workCalendar: [], notification: [], settings: [] };
  for (const { member, local, from } of candidates) {
    if (member === 'title' && face !== 'hook') continue;
    if (!isRoot(from) || !boundOnce(local)) continue;
    out[member as keyof typeof out].push(local);
  }
  return { roots, members: out };
}

/**
 * The capability tokens a REBOUND body needs through the handler's own names
 * (#22837). {@link CAPABILITY_PATTERNS} spells `ctx.log.` and
 * `ctx.crypto.randomUUID`; after the rebind the same members are reached as
 * `hookCtx.log.info(…)` or, off `({ log })`, as `log.info(…)`, and a token the
 * build does not infer is a sandbox refusal at run time. Each pattern below is
 * its `ctx`-anchored sibling with the receiver renamed and nothing else, so a
 * renamed handler infers exactly what the same handler named `ctx` infers.
 * `api` needs nothing here: the `.object(…)` patterns are receiver-loose, and a
 * receiver-loose `.title(…)` already covers a context root.
 *
 * [#38690] `aliases` are the body-local names {@link bodyMemberAliases} binds
 * to one member; each is read for a call of that member's gated leaf, so a
 * handler that aliases `ctx.log` infers what the same handler calling
 * `ctx.log.info(…)` infers. [#38733] Its `roots` are the locals bound once to
 * the whole context, each read like the handler's own context names above.
 */
function reboundCapabilities(
  source: string,
  rebind: ParameterRebind,
  aliases: BodyAliases = NO_BODY_ALIASES,
): Array<ExtractedBody['capabilities'][number]> {
  const out: Array<ExtractedBody['capabilities'][number]> = [];
  const root = (n: string): string => String.raw`(?<![\w$])${escapeRx(n)}`;
  // [#38690] A body-local alias is read the way the publish rule reads its
  // receivers: a CALL of a gated leaf off it (`?.` allowed on either side), and
  // for `title` a call with an argument. A field read is no call.
  const aliasRoot = (n: string): string => String.raw`(?<![\w$.])${escapeRx(n)}`;
  for (const member of ['log', 'crypto', 'email', 'activity', 'workCalendar', 'notification', 'settings'] as const) {
    const { leaves, cap } = MEMBER_LEAVES[member];
    for (const l of aliases.members[member]) {
      if (new RegExp(String.raw`${aliasRoot(l)}\s*\??\.\s*(?:${leaves})(?![\w$])\s*(?:\?\.\s*)?\(`).test(source)) out.push(cap);
    }
    // [#38733] A local bound once to the whole context reaches the member the
    // way `ctx` does, so its sibling of the `ctx`-anchored pattern is read.
    for (const r of aliases.roots) {
      if (memberLeafRx(aliasRoot(r), member, leaves).test(source)) out.push(cap);
    }
  }
  for (const l of aliases.members.title) {
    if (new RegExp(String.raw`${aliasRoot(l)}\s*(?:\?\.\s*)?\(\s*[^)\s]`).test(source)) out.push('api.read');
  }
  // [#38690] Each step through MEMBER_STEP, like the ctx-anchored patterns.
  for (const r of rebind.contextRoots) {
    for (const member of ['log', 'crypto', 'email', 'activity', 'workCalendar', 'notification', 'settings'] as const) {
      const { leaves, cap } = MEMBER_LEAVES[member];
      if (memberLeafRx(root(r), member, leaves).test(source)) out.push(cap);
    }
  }
  for (const member of ['log', 'crypto', 'email', 'activity', 'workCalendar', 'notification', 'settings'] as const) {
    const { leaves, cap } = MEMBER_LEAVES[member];
    for (const l of rebind.memberLocals[member]) {
      if (new RegExp(String.raw`${root(l)}${MEMBER_STEP}(?:${leaves})\b`).test(source)) out.push(cap);
    }
  }
  for (const l of rebind.memberLocals.title) {
    if (new RegExp(String.raw`${root(l)}\s*(?:\?\.\s*)?\(\s*[^)\s]`).test(source)) out.push('api.read');
  }
  return out;
}

interface PeeledBody {
  source: string;
  isExpression: boolean;
}

/**
 * The handler's body as source text: the statements between its block's own
 * braces, or, for an implicit-return arrow, its expression wrapped as
 * `return (…);`.
 *
 * Read off the handler's function node — {@link parseFunction}, the parse the
 * parameter rebind and {@link detectFreeIdentifiers} read — never off a scan
 * of the text (#22860). The scan this replaces counted `{`/`}` and `(`/`)` with
 * no idea of what a string, a template, a regex or a comment is, and took the
 * first parenthesised `=>` anywhere as the handler's header. So ordinary code
 * shipped a body that is not the handler's, at build exit 0:
 *
 *   - a `}` in a string, a template, a regex or a comment closed the body
 *     early — `ctx.input.note = 'a}b'` shipped as `ctx.input.note = 'a`, a
 *     SyntaxError on the body's first run;
 *   - a statement-level inner arrow (`const f = (a) => a + '!'`) in a
 *     `function` handler was read as the handler, and the body built around
 *     it — a SyntaxError;
 *   - a `function` handler whose parameter is a pattern (`function ({ input })
 *     { … }`) shipped the PATTERN as its body — after the rebind,
 *     `var { input } = ctx; input`, which runs, throws nothing and does none
 *     of the handler's work;
 *   - a `{` in a string left the scan unbalanced, so the handler was refused as
 *     unparseable and bundled.
 *
 * The parser knows each of those tokens, so the class closes rather than the
 * members. On every shape the scan read correctly the text is the same bytes:
 * a block's inner text is everything between its braces, comments and layout
 * included, and an expression is taken from the end of `=>` with its leading
 * whitespace trimmed, as the scan took it.
 *
 * Returns `null` when the node has no body, or a block whose braces the parse
 * had to invent (`String(fn)` of a real function never yields one) — the
 * caller refuses that as `unparseable`.
 */
function peelToBlockBody(fn: ts.FunctionLikeDeclarationBase): PeeledBody | null {
  const body = fn.body;
  if (!body) return null;
  const sf = body.getSourceFile();
  const text = sf.text;
  if (ts.isBlock(body)) {
    const open = body.getStart(sf);
    if (text[open] !== '{' || text[body.end - 1] !== '}') return null;
    return { source: text.slice(open + 1, body.end - 1), isExpression: false };
  }
  // Implicit-return arrow — wrap as `return (...);`. `body.pos` is the end of
  // the `=>` token, so leading comments survive the way the scan kept them.
  return { source: `return (${text.slice(body.pos, body.end).trimStart()});`, isExpression: true };
}
