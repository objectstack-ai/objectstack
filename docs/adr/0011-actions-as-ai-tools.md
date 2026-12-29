# ADR-0011: Actions as AI Tools (Operational Parity)

**Status**: Accepted — implemented (2026-06-04)
**Authors**: HotCRM (objectstack-ai/hotcrm) — surfaced the requirement; design finalised in framework
**Consumers**: `@objectstack/service-ai` (the bridge), `@objectstack/spec` (ui.action, contracts.ai-service), every app that ships actions
**Amended** (2026-11-15, [#33689](https://github.com/objectstack-ai/objectstack/issues/33689)): a dated note under [Confirmation](#confirmation-hitl-approval-queue) records who confirms a declared-gated action on an AI door. The status line above is left as it is.

---

## TL;DR

AI agents call **Tools**. Apps register business operations as **Actions**
(`*.action.ts`) for UI buttons and HTTP endpoints. Without a bridge, giving the
Copilot a capability means writing the logic twice — once as an Action (for
humans), once as a Tool (for the LLM) — and keeping them in sync forever.

Every Action opts in to being an AI Tool by adding a single **`ai:` block** to
its metadata. The runtime exposes opted-in Actions to agents through the
existing tool registry — no Tool duplicates. Result: **operational parity** —
anything an admin can do, the Copilot can do, by calling the *same* Action with
the same permissions, validation, audit, and transaction guarantees.

Exposure is **opt-in, default off**. `ai.exposed: true` is required, and it
forces an explicit, LLM-facing `ai.description`. There is **no heuristic
auto-exposure** and **no description derived from the UI label**.

---

## Context

### What HotCRM tried

HotCRM v1 shipped 6 hand-authored "skills" under `src/skills/`. Each skill is a
`defineSkill({ tools: [...] })` bundle of inline tools. While planning v1.1 the
team asked: *"We're a metadata-driven platform — do we really need bespoke skill
code for each business operation?"*

The breakthrough: **Actions are already the metadata vocabulary for "what the
system can do".** They have a name, a label, a typed parameter schema,
permissions, audit logging, transactions, and an implementation. They're the
same shape a Tool needs, minus a description aimed at an LLM.

### Design evolution (why this ADR was revised)

The first implementation (commit `93c05899d`, the same day as the original
draft) took a shortcut that **inverted** this ADR's intent: a flat `aiExposed`
boolean with **heuristic auto-exposure** (expose anything that "looks safe") and
a tool **description derived from the UI label**. That contradicted two explicit
points of this ADR — opt-in-default-off is a *Goal*, and label-derived
descriptions are a *Non-Goal*.

This revision realigns the code with the original opt-in `ai:` block design and
sharpens the rationale for the **AI-authoring era** (below). Because the platform
had **not yet shipped**, there were no live apps depending on auto-exposure — so
the realignment is a **clean break**: the `aiExposed` field is removed outright,
with no deprecation alias and no compatibility flag.

### Why opt-in matters *more* when the authors are AI

The platform's direction is that **actions are increasingly authored by AI**
(NL → Action; draft-then-review per ADR-0033). That reframes the trade-offs:

* **"Writing a description is a burden" — gone.** An AI author writes a good
  LLM-facing description for free. The friction that once argued for
  auto-derivation evaporates; auto-derivation becomes *pointless*, not merely
  low-quality. So we require an explicit `ai.description` and delete the
  label-derivation default.
* **Opt-in is the governance gate, not a friction tax.** When AI both authors
  *and* invokes actions, the platform's value to an enterprise is that a human
  can govern *which* capabilities the agent fleet may invoke. `ai.exposed`
  default-off is the physical boundary between "an AI drafted an action" and
  "the agent fleet may now run it". A half-finished or unreviewed draft must
  never be silently armed.
* **Schema minimalism is itself governance.** Every extra knob is one more way an
  AI author misconfigures and one more thing a human reviewer must audit. So the
  `ai:` block carries only fields with a real, end-to-end effect.

### What separates a Tool from an Action-Tool

| Source | Lives where | Used for | Example |
| --- | --- | --- | --- |
| **ToolRegistry** (pure tools) | platform / app code | Generic, schema-discoverable operations that aren't business actions | `describe_object`, `query_data` |
| **Action `ai:` block (this ADR)** | app metadata (`*.action.ts`) | App-specific business operations humans also invoke from the UI | `crm_case_triage`, `complete_task` |
| **SkillRegistry** | platform / app code | Bundles of *instructions* + a curated tool subset | `lead_qualification` |

The `label` vs `ai.description` split survives the AI-authoring shift because the
*consumption* audience is still mixed: humans click UI buttons (`label`), agents
call tools (`ai.description`). Only the authoring side became AI.

---

## Goals

* **Zero duplication** — one definition (the Action) drives both the UI button
  and the AI tool.
* **Opt-in exposure, default off** — `ai.exposed: true` is required; this is the
  governance gate.
* **Explicit LLM description** — `ai.description` is required when exposed,
  authored for a model, never derived from `label`.
* **Auto-derived JSON Schema** — tool `parameters` come from the Action's
  `params[]` + referenced field types, refined by `ai.paramHints`.
* **Permission parity** — AI invocation goes through the same permission/RLS/audit
  machinery as human invocation.
* **Confirmation parity** — destructive actions route through the HITL approval
  queue; `ai.requiresConfirmation` lets the author override the default.

## Non-Goals

* Replacing `ToolRegistry`. Pure tools stay first-class.
* Auto-generating an LLM `description` from the label. (Authors — human or AI —
  write it.)
* Inferring "safe / unsafe" automatically. The author opts in and sets the
  confirmation policy.
* Touching `SkillRegistry`.
* Hot-reload of newly-added actions into running sessions (tool definitions are
  resolved per turn — see Open Questions).

---

## Proposed Design

### 1. Action spec extension — `ai:` block

`packages/spec/src/ui/action.zod.ts` gains an optional `ai` field
(`ActionAiSchema`):

```ts
export const ActionAiSchema = z.object({
  /** Expose to AI agents. Default false. Requires `description` when true. */
  exposed: z.boolean().default(false),

  /** LLM-facing description (≥40 chars). Required when exposed. Distinct from `label`. */
  description: z.string().min(40).optional(),

  /** Tool category override. Defaults to 'action' (side-effect). */
  category: ActionAiCategorySchema.optional(),  // mirrors ToolCategorySchema

  /** Per-parameter AI hints (tighter enum / description / examples), keyed by param name. */
  paramHints: z.record(z.string(), z.object({
    description: z.string().optional(),
    enum: z.array(z.union([z.string(), z.number()])).optional(),
    examples: z.array(z.unknown()).optional(),
  })).optional(),

  /** Output JSON Schema — enables downstream chaining; summarised into the description. */
  outputSchema: z.record(z.string(), z.unknown()).optional(),

  /** Override HITL confirmation. Defaults to true for destructive-looking actions. */
  requiresConfirmation: z.boolean().optional(),
});
```

The category enum is **inlined** (not imported from `ai/tool.zod`) to avoid a
`ui → ai` import cycle (`ai/*.form.ts` already imports from `ui/view.zod`).

**Validation rules** (`ActionSchema.refine`):

* `ai.exposed === true` ⇒ `ai.description` required.
* `ai.paramHints` keys must match a declared `params[].name` (or the injected
  `recordId`) — a typo can't silently no-op.

The old flat `aiExposed` boolean is **removed**.

### 2. The bridge — `@objectstack/service-ai/src/tools/action-tools.ts`

The bridge (not a `runtime.ActionRegistry` method, as the first draft sketched)
walks every object's `actions[]` via the metadata service and registers the
opted-in ones into the existing `ToolRegistry`:

* **`actionSkipReason(action, ctx)`** — opt-in gate. Skips unless
  `ai.exposed === true` (and `ai.description` present). Then the structural and
  wiring checks (UI-only types, missing target/body, no apiClient/automation),
  then the destructive-action gate.
* **`actionToToolDefinition(...)`** — builds the `AIToolDefinition`:
  `description` from `ai.description` (+ a compact `Returns: …` line summarising
  `ai.outputSchema`), `parameters` from `params[]` refined by `ai.paramHints`,
  and carries `category` / `outputSchema` / `objectName` / `requiresConfirmation`.
* **`actionRequiresApproval(action)`** — `ai.requiresConfirmation` wins; else the
  heuristic (`confirmText`, `mode:'delete'`, `variant:'danger'`).
* **Lint guardrail** — when an exposed action *looks* destructive yet the author
  set `ai.requiresConfirmation:false`, it registers (the author's call) but the
  bridge emits a `warning` the plugin logs.

`AIToolDefinition` (`packages/spec/src/contracts/ai-service.ts`) was extended with
optional `category`, `outputSchema`, `objectName`, `requiresConfirmation` so this
richer info is carried rather than dropped.

### 3. Agent-runtime integration

No change needed beyond registration: action-tools register into the same
`ToolRegistry` the plugin already feeds into `availableTools`. The agent's tool
resolution sees them as candidates automatically. Pure tools win name
collisions (an app action can never silently override a platform tool — the
registry refuses a duplicate name).

### 4. Invocation flow

```
LLM emits tool_call { name: 'action_complete_task', args: { recordId: '00123' } }
  │
  ▼  if requiresConfirmation && HITL wired:
       handler enqueues a pending action → returns { status: 'pending_approval' }
       operator approves in Studio → the pre-registered bypass dispatcher runs it
     else:
       handler dispatches by type — script → dataEngine.executeAction;
       api → apiClient.request; flow → automation.execute
  │
  ▼  executes inside the same RLS / permission / audit machinery as a human click.
     Result returned to the LLM (shape documented by ai.outputSchema if set).
```

**Invariant**: AI-invoked actions never bypass permissions, validation, hooks, or
audit. The only differences vs a human click are the args came from an LLM and
the invocation is attributed to the chat actor (falling back to a synthetic
`ai_agent` principal).

---

## Permission & Confirmation Model

### Permissions

The bridge runs each action under the chat session's user (or a synthetic
`ai_agent` principal). RLS / FLS / sharing rules apply to every read and write
inside the handler exactly as for a human click. The LLM cannot escalate by
asking; an action the user can't invoke simply isn't offered.

### Confirmation (HITL approval queue)

| Action config | Behavior |
| --- | --- |
| destructive (`confirmText` / `mode:'delete'` / `variant:'danger'`) **and** HITL wired (`enableActionApproval` + `aiService`) | registered; invocation enqueues a pending action and returns `pending_approval` |
| destructive **and** HITL **not** wired | skipped (can't run unattended) |
| `ai.requiresConfirmation: true` on a safe action | treated as destructive (gated) |
| `ai.requiresConfirmation: false` on a destructive action | exposed & direct-run — **author asserts safe** (bridge logs a warning) |
| not destructive | direct-run |

> **Amendment note (2026-11-15, [#33689](https://github.com/objectstack-ai/objectstack/issues/33689) — PR #33725, `1e65a389`): who confirms a declared-gated action on an AI door.**
> Ruled by the account owner on objectstack-ai/cloud#3826 (「3826 照建议（征询版）」, phase 1, card 1 of its
> item-6 chain) and amended on #33689 (「我开始重新接受你说的主流方案，就是推送到客户的手机端」,
> 「比如最简单的我可以先推送到邮件」). The contract is the docblock of
> `packages/spec/src/contracts/ai-service.ts#AI_ACTION_CONFIRMATION_CAPABILITY`; it is the record, and this note
> points at it without restating every case.
>
> - **Why.** On the MCP doors the confirmation of an action declaring `ai.requiresConfirmation: true` was the
>   caller's own `confirm: true`, which nothing could check. Measured on published 18.4.0, an agent sent it itself on
>   an irreversible action in 2 of 6 runs. The gate made forgetting loud; it did not prove a person.
> - **Which calls.** An action whose author declared `ai.requiresConfirmation: true` (the declared flag, not the
>   destructive heuristic of the table above), called through the MCP `run_action` tool, or through `resume_run` for
>   the candidate action it would run, by any caller acting for a person, on an OAuth token or an API key.
> - **How the person is asked, in order, after every admission gate and before anything runs.** (1) **Elicit**: one
>   MCP `elicitation/create` in form mode, when the client advertised `elicitation` at `initialize` and the door can
>   carry the request. (2) **Hand off**, otherwise: the call goes to the host's pending-confirmation service
>   (`packages/spec/src/contracts/ai-service.ts#IActionConfirmationService`, registered under
>   `packages/spec/src/contracts/ai-service.ts#ACTION_CONFIRMATION_SERVICE`) and the caller is answered
>   `status: 'pending_confirmation'` with a pending id. Only the person the call ran as approves or rejects it in the
>   app; an approved action runs as that person with every gate and permission re-checked, and a handed-off
>   `resume_run` resumes its parked run rather than starting one. The approve and reject doors take a person's
>   signed-in session to the app and nothing else. (3) **Refuse** only when the host registers no such service:
>   `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'no_confirmation_service'`.
> - **The caller's `confirm` never counts** on such a call, in any of the three steps.
> - **What an answer proves.** An elicited `accept` proves that the client answered, and an approved hand-off that a
>   signed-in session to the app answered. Neither proves a human; each is as strong as what it takes to give it.
> - **Bounds.** The MCP `delete_record` and `delete_records` gates keep reading `confirm: true` until a decision moves
>   them, and REST `/actions` stays outside the gate for a person.
> - **The in-app assistant door: the same rule, its own channel.** Ruling-ref: Leehom 2026-11-15T11:10:57Z,
>   「B 同一规则，两套流程暂留」 (record `6893484458` on #33689). The core rules bind every AI door, the in-app
>   assistant included: neither the caller's nor the model's own confirmation counts; only the person the call ran
>   as decides; the deciding doors take a signed-in session only; and an approved action runs as that person, with
>   every gate and permission re-checked. The in-app door keeps its own channel, the pending-approval card and inbox
>   this ADR describes in [Invocation flow](#4-invocation-flow) and the table above, and `IAIService`'s pending
>   members stay. Merging the two seams was not ruled. The contract at `1e65a389` names the two MCP tools only; the
>   in-app door's three changes (who decides, which credential may decide, and as whom the approved action runs,
>   today the pre-registered bypass dispatcher) land through #33808, the cloud approve and reject routes are aligned
>   through #33809, and the seam merge is #33806.
> - **When it binds.** The contract ships in `@objectstack/spec/contracts` from the release that carries `1e65a389`.
>   The doors implement it in the next card of the chain. Until that change ships, every door gates on the member as
>   before (`packages/runtime/src/action-execution.ts#actionConfirmationRefusal`), and the addendum's sentence below
>   that a C action is refused "until the call carries `confirm: true`" stays the description of the running code.
> - **Unchanged.** The opt-in and its default-off exposure; the addendum's H, C and E buckets and its rule that a C
>   action's confirmation is never relaxed (what changes is who confirms it, not whether it is asked); and the AI
>   service account's refusal, ADR-0151 D3 rule 3, which its own note of the same date records.

> **Note (2026-12-16): the MCP delete tools and an AI service account.** This is the decision the **Bounds** line above
> waits for, taken by the maintainer for one caller. `delete_record` and `delete_records` refuse an AI service account
> acting for itself (`principalKind: 'agent'`, no `onBehalfOf`) whatever the call carries, `confirm: true` included:
> `428 ACTION_CONFIRMATION_REQUIRED` with `details.reason: 'service_account'`, nothing read or deleted, and no
> `delete_records` preview. It is ADR-0151 D3 rule 3 read for a delete as for an action. Both transports judge it on
> the principal the host admitted (`packages/mcp/src/delete-caller-gate.ts#judgeDeleteCaller`), and a bridge that
> cannot say who the call runs as fails closed for these two tools (`501 NOT_IMPLEMENTED`). Every other caller, a person
> or an agent acting for a person, keeps the `confirm: true` gate as before, and REST `DELETE /api/v1/data/...` stays
> outside it, for the account too.

> **Note (2026-12-17): the two pending-confirmation seams are merged.** This is the ruling the in-app assistant door
> bullet of the 2026-11-15 note above waits for. That bullet records the in-app door keeping "its own channel",
> `IAIService`'s pending members staying, "Merging the two seams was not ruled" and "the seam merge is #33806": the
> record on its date. The maintainer ruled the merge afterwards on #33806 (record `7237978621`, 2026-11-28T10:33Z,
> option A, "merge the in-app pending-action queue into the AI-door confirmation seam now"), and the contract change
> merged as PR #38273 (`b5032910`). The contract is the docblock of
> `packages/spec/src/contracts/ai-service.ts#AI_ACTION_CONFIRMATION_CAPABILITY`, in its parts "The in-app assistant
> door: the same rule, the same channel", "A stored `pending_approval` answer" and "When it binds"; it is the record,
> and this note points at it without restating every case. Every AI door that cannot have the person answer on the
> spot hands the call to one service (`packages/spec/src/contracts/ai-service.ts#IActionConfirmationService`,
> registered under `packages/spec/src/contracts/ai-service.ts#ACTION_CONFIRMATION_SERVICE`) and answers one pending
> literal, `pending_confirmation` with the item's `pendingId`
> (`packages/spec/src/contracts/ai-service.ts#ActionConfirmationPending`); the doors differ only in how the person is
> shown the item. `IAIService` no longer declares the pending-action queue (`proposePendingAction`,
> `approvePendingAction`, `rejectPendingAction` and `listPendingActions` are retired), and the pending-confirmation
> service carries the whole lifecycle. That is the contract from `@objectstack/spec` 19.0.0. The `pending_approval`
> answer of [Invocation flow](#4-invocation-flow) and of the table above is therefore the answer from before the merge:
> the contract retires it, a stored one is read through the same recogniser with its `pendingActionId` taken as the
> `pendingId`, and a host whose in-app door still records on its own queue and answers it runs the FROM half of the
> merge's breaking note until its implementing change ships. The rule that bullet records is unchanged: who decides,
> on which credential, and as whom the approved action runs.

> **Note (2026-12-17): `confirmText` is not a destructive trigger.** The first row of the table above, and the
> `actionRequiresApproval` bullet of section 2 (the bridge), name three destructive triggers: `confirmText`,
> `mode:'delete'` and `variant:'danger'`. The list is now the last two. A declared `ai.requiresConfirmation` decides
> first, either way; with none declared, an action looks destructive on `mode: 'delete'` or `variant: 'danger'` and on
> nothing else (`packages/runtime/src/action-execution.ts#actionLooksDestructive`; the `requiresConfirmation` key of
> `packages/spec/src/ui/action.zod.ts#ActionAiSchema` says the same). `confirmText` is the confirm dialog's copy, and
> its presence does not make an action destructive. The maintainer ruled it on #7828 (record `5265943521`, 2026-08-12,
> Option A): the classifier reads "declared semantics only", and the `confirmText` leg is dropped.

> **Note (2026-12-17): `run_action` and `resume_run` no longer take `confirm`.** This is the change the
> **When it binds** bullet of the 2026-11-15 note above waits for. That bullet reads "Until that change ships, every
> door gates on the member as before", and it keeps the addendum's sentence that a C action is refused "until the call
> carries `confirm: true`" as the description of the running code. The 2026-10-30 addendum below says so in two
> places: the paragraph "How the declarations reach an agent", and its last paragraph, where a C action "is still
> refused `428` until the call is confirmed". All three were the record on their dates; the change has shipped, and as
> descriptions of what the two MCP tools run they are superseded. The doors' change merged as PR #34202 (`60fca0f7`,
> 2026-11-16): `run_action` and `resume_run` stopped reading the member and hand a declared-gated call to the person
> (`packages/runtime/src/action-execution.ts#aiDoorConfirmation`, `#handOffActionConfirmation`). The maintainer then
> retired the member from both tools' input on #34209: record `6909355256`, 2026-11-16T06:38Z, option A, in the
> maintainer's words 「现在退役，随 #34209 一起改」. That merged as PR #34358 (`8c6ddc58`, 2026-11-16). A call that
> carries `confirm`, `true` or `false`, is refused by the tool's closed input on every action, gated or not, before
> anything is resolved or run, and the refusal tells the caller to resend without it
> (`packages/mcp/src/mcp-http-tools.ts#RETIRED_CONFIRMATION_MEMBER`). Rule 5 of the contract
> (`packages/spec/src/contracts/ai-service.ts#AI_ACTION_CONFIRMATION_CAPABILITY`) says the same: the two tools "do not
> accept it at all". Both changes are in `@objectstack/mcp` 18.6.0. What a C action is answered over MCP is therefore
> the "How the person is asked" sequence of the 2026-11-15 note: `428 ACTION_CONFIRMATION_REQUIRED` stays the envelope
> of every refusal under the contract, a hand-off is no refusal, and no step falls back to the member. Outside these
> two tools the member is still read: by the MCP `delete_record` and `delete_records` tools (the 2026-12-16 note
> above), and by a host's own door under the `ai` posture
> (`packages/spec/src/contracts/ai-service.ts#AI_ACTION_CONFIRMATION_MEMBER`). The addendum's buckets, and its rule
> that a C action's confirmation is never relaxed, are unchanged. The rest of the addendum's last paragraph (the `401`
> at the identity route, and the decision on #28178) is not re-read here.

---

## Migration Path

### Phase 1 — framework (this ADR) — **done**

1. `ai` block on `ActionSchema`; `aiExposed` removed (clean break).
2. `AIToolDefinition` extended (`category` / `outputSchema` / `objectName` /
   `requiresConfirmation`).
3. Bridge rewritten to opt-in: `actionSkipReason`, `actionToToolDefinition`,
   `actionRequiresApproval`, paramHints merge, outputSchema summary, lint
   warnings.
4. Studio `action.form` updated (`aiExposed` field → `ai` block).
5. Internal `ai_pending_actions` approve/reject actions: dropped the now-redundant
   `aiExposed:false` (opt-in means human-only by default).
6. Tests: spec `ai` block validation; bridge opt-in gating, paramHints,
   outputSchema, category, requiresConfirmation override, lint warning.

### Phase 2 — first consumer — **done (app-todo testbed)**

The `examples/app-todo` script actions (`complete_task`, `start_task`,
`clone_task`, `mass_complete`, `export_csv`) opt in with `ai.exposed` +
`ai.description`; `delete_completed` opts in but stays destructive (registers
only when HITL approval is wired); the modal actions stay UI-only. The
`test:action` / `test:hitl` demos exercise the path end-to-end.

HotCRM v1.1 follows: convert the 6 hand-authored skills to AI-exposed actions,
keeping a thin sales/service persona instruction bundle.

### Phase 3 — ecosystem

1. Guide: "write an AI-callable action" (5-minute tutorial).
2. Stack Lint: `type:'delete'` actions must make a deliberate `ai.exposed`
   choice.
3. Optional `defineAiAction(...)` sugar (defaults `exposed:true`) — low priority
   since AI authors write the block in full.

---

## Open Questions

1. **Bulk vs single.** Tentative: one tool with an array-accepting `parameters`.
2. **Streaming results.** Out of scope; needs a streaming-tool-return ADR.
3. **Tool name namespacing.** Implemented as a prefix: `action_<name>`.
4. **MCP exposure.** Action-tools live in the same `ToolRegistry`, so the MCP
   server plugin surfaces them transparently. Confirm in MCP work.
5. **Discoverability with 50+ actions.** Mitigations: scope `toolsForAi` by the
   current object, skills as curators, lazy tool resolution. Add as needed.
6. **Versioning.** Tool definitions resolve per turn, so the next turn sees the
   current shape; mid-turn drift is a non-issue.
7. **Audit attribution (tri-state).** Today invocations are attributed to the
   actor (or synthetic `ai_agent`). A richer `source: 'ai-authored' | 'ai-invoked'
   | 'human'` distinction — separating "an AI *wrote* this action" from "an AI
   *called* it" — pairs with the ADR-0033 / NL→Action authoring work.

---

## Decision

Adopt the opt-in `ai:` block. Implementation:

* `@objectstack/spec` — `ActionAiSchema` on `ActionSchema`; `AIToolDefinition`
  extension; `action.form` update.
* `@objectstack/service-ai` — `action-tools.ts` bridge + HITL approval queue
  (already shipped) reading the `ai:` block.

`examples/app-todo` is the first consumer and validation testbed. HotCRM v1.1
ships next.

---

## Addendum (2026-10-30): the platform identity actions an agent may reach

> Status of this addendum: **ruled** (ruling of record `6523087116` on #27900, letter A+), executing
> parameter 2 of ruling `6513869839` on #27681. The maintainer, verbatim:
> 「所以我说评估标准对象的意思，就是允许放开的动作，是不是就应该把申明加上」.
> It changes no rule of this ADR: it records how the platform's own `sys_*` identity actions apply the
> opt-in, and the declarations that follow from it.

The opt-in binds the platform's `sys_*` actions exactly as it binds an app's: an action reaches an
agent only when it declares `ai: { exposed: true, description }`. The named actions on the twelve
identity objects that carried them in `packages/platform-objects/src/identity/` at the 2026-10-30
assessment were assessed once, as one set, into three buckets, and the declarations were written in
the same change as this addendum; the 2026-11-07 amendment below brought in a thirteenth,
`sys_scim_connection_credential`.

| Bucket | Test | What the action declares |
|:--|:--|:--|
| **H** human-only | it mints a credential or a session, changes who owns or who can sign in, or destroys an account or an organization | no `ai` block. ⛔ No `ai.exposed` on one of these without a maintainer ruling that names the action. |
| **C** exposed, confirmed | a destructive or privilege-changing lifecycle act that is reversible or bounded | `ai: { exposed: true, description, requiresConfirmation: true }`. ⛔ The confirmation is never relaxed. |
| **E** exposed | an additive or self-scoped act with no credential and no privilege escalation | `ai: { exposed: true, description }`; confirmation is the author's choice (none is declared today). |

> Amended (2026-10-31, ruling of record `6540309323` on #27900, the maintainer 「其他同意」): both
> `enable_two_factor` actions move from E to H, since each takes the user's password and answers a new
> sign-in factor, and `sys_invitation.copy_invitation_link` is assessed H, since it answers the
> invitation's accept link, a bearer credential. The lists below are the amended record.

> Amended (2026-11-07, #31124 — the two actions #31032 added, shipped in PR #31119, `a794e32c9b`):
> `sys_scim_connection_credential.mint_scim_credential` is assessed H, since it mints a SCIM bearer
> credential and answers it once (triage on #31032, `6692886264`: "Classify mint as not exposed to AI
> tools"), and `sys_scim_connection_credential.revoke_scim_credential` is assessed C (the same triage:
> "Revoke may be classified on its own merits"): it switches one bearer off, as `sys_api_key.revoke_api_key`
> does, bounded to that one connection, and it hands out no credential and widens no access. No door
> restores a revoked credential (the revoke door answers `409` on one already revoked, and the only
> write of `active: true` is the mint), so provisioning resumes only by minting a new one. The lists
> below are the amended record.

> Amended (2026-12-29, card [#45768](https://github.com/objectstack-ai/objectstack/issues/45768) — PR
> [#46548](https://github.com/objectstack-ai/objectstack/pull/46548), merge `37370d5b28`; the maintainer's
> ruling of 2026-12-28, as that PR's `Ruling-ref:` line records it, verbatim:
> 「助手邀请成员、改组织信息前，要不要先请人确认？ 同意。」): bucket E's cell says "confirmation is the
> author's choice (none is declared today)". Six of the nineteen E actions now declare it: `invite_user` on
> each of `sys_user`, `sys_invitation`, `sys_organization` and `sys_member` (one name, which the E list
> counts once for each object), `sys_organization.update_organization` and
> `sys_organization.rename_organization`. Each declares
> `ai: { exposed: true, description, requiresConfirmation: true }`. The bucket leaves that choice to the
> author, and for these six the ruling quoted above made it: taking the flag off one of them would reverse
> that ruling. The six stay in E, no action moves, and the bucket's test and the counts
> (H 24 / C 18 / E 19) are unchanged. A call of one of the six meets the gate a C action meets: the gate
> reads the declared flag and no bucket (`packages/runtime/src/action-execution.ts#aiDoorConfirmation`),
> and it answers as the Notes of 2026-11-15 and 2026-12-17 under
> [Confirmation](#confirmation-hitl-approval-queue) record. Over the MCP `run_action` tool the caller's own
> `confirm` does not count, and a call that carries it is refused, on these six as on every action
> (`packages/mcp/src/mcp-http-tools.ts#RETIRED_CONFIRMATION_MEMBER`). Where the client and the door allow
> it, the person the call runs as is asked in their client: on their accept the call goes on to its
> dispatch, where the checks after confirmation still answer
> (`packages/runtime/src/action-dispatch.ts#runResolvedAction`,
> `packages/runtime/src/action-execution.ts#apiForwardCredentialRefusal`), and any other
> answer is refused `428`. Where they do not, the call is handed to that person and answered
> `status: 'pending_confirmation'`
> (`packages/runtime/src/action-execution.ts#handOffActionConfirmation`); on a host that registers no
> pending-confirmation service it is refused `428` with
> `details.reason: 'no_confirmation_service'` instead. An AI service account acting for itself is refused
> `428` whatever it sends. The addendum's paragraph "How the declarations reach an agent" and its last
> paragraph name only "a C action" at this gate, and have it refused `428` until the call carries
> `confirm: true`, or "is confirmed". The Note of 2026-12-17 marks both superseded on what the two MCP
> tools run, and they stay so. This note adds one thing to them: the gate they name stands before these six
> declarations as it stands before a C action. Where that last paragraph, "Declared is not yet runnable
> for an OAuth-connected agent", speaks of the forward, the `401` and #28178, it is out of step since
> [ADR-0090](./0090-permission-model-v2-concept-convergence.md#amendment-2026-10-31-28367--the-agent-forward-credential-rule-5-ruled)
> D10 rule 5 (2026-10-31), where the forward's credential rule stands. Every other E declaration is
> exposed by plain declaration, as before.

**H — human-only (24):** `sys_user.impersonate_user` · `sys_user.set_user_password` ·
`sys_user.create_user` · `sys_user.delete_my_account` · `sys_user.change_my_password` ·
`sys_user.change_my_email` · `sys_user.disable_two_factor` · `sys_user.generate_backup_codes` ·
`sys_two_factor.disable_two_factor` · `sys_two_factor.regenerate_backup_codes` ·
`sys_api_key.create_api_key` · `sys_api_key.restore_api_key` ·
`sys_oauth_application.create_oauth_application` · `sys_oauth_application.rotate_client_secret` ·
`sys_sso_provider.register_sso_provider` · `sys_sso_provider.register_saml_provider` ·
`sys_sso_provider.verify_domain` · `sys_member.transfer_ownership` · `sys_member.update_member_role` ·
`sys_organization.delete_organization` · `sys_user.enable_two_factor` ·
`sys_two_factor.enable_two_factor` · `sys_invitation.copy_invitation_link` ·
`sys_scim_connection_credential.mint_scim_credential`.

**C — exposed, confirmed (18):** `sys_user.ban_user` · `sys_user.unban_user` · `sys_user.unlock_user` ·
`sys_user.set_user_manager` · `sys_api_key.revoke_api_key` · `sys_session.revoke_session` ·
`sys_session.revoke_my_other_sessions` · `sys_invitation.cancel_invitation` ·
`sys_invitation.reject_invitation` · `sys_member.remove_member` · `sys_team_member.remove_team_member` ·
`sys_team.remove_team` · `sys_oauth_application.disable_oauth_application` ·
`sys_oauth_application.delete_oauth_application` · `sys_sso_provider.delete_sso_provider` ·
`sys_organization.leave_organization` · `sys_account.unlink_account` ·
`sys_scim_connection_credential.revoke_scim_credential`.

**E — exposed (19):** `sys_user.invite_user` · `sys_invitation.invite_user` ·
`sys_organization.invite_user` · `sys_member.invite_user` · `sys_invitation.resend_invitation` ·
`sys_invitation.accept_invitation` · `sys_member.add_member` · `sys_team_member.add_team_member` ·
`sys_team.add_team_member` · `sys_team.create_team` · `sys_team.update_team` ·
`sys_organization.create_organization` · `sys_organization.update_organization` ·
`sys_organization.rename_organization` · `sys_organization.set_active_organization` ·
`sys_oauth_application.enable_oauth_application` · `sys_user.update_my_profile` ·
`sys_user.resend_verification_email` · `sys_sso_provider.request_domain_verification`.

That is 61 assessed actions and 37 `ai` blocks (H 24 / C 18 / E 19); the tree holds two more identity
actions, unassessed (below). The 2026-10-30 assessment covered 58
actions in 38 blocks: the card's bucket headers read H 19 and E 22, its name lists, which the ruling
adopted, held 20 and 21, and the names are the record. `sys_invitation.copy_invitation_link`, added
after that assessment, and the two `enable_two_factor` moves came with the 2026-10-31 amendment; the two
`sys_scim_connection_credential` actions came with the 2026-11-07 amendment.

**Not assessed.** `sys_approval_request`'s 9 actions (`plugin-approvals`) are outside this assessment:
they are unassessed and human-only, with no `ai` block, until a maintainer ruling assesses them. So are
`sys_user.list_platform_admins` (PR #29427, 2026-11-02) and `sys_sso_provider.edit_sso_sign_in_options`
(PR #31448, 2026-11-08), the two identity actions that postdate the assessment and are in no bucket
above: no `ai` block, human-only, until a ruling assesses them.

**No automatic check.** The maintainer struck the pin test the assessment proposed:
「自动检查 有必要吗？每一个元数据应用都有类似的问题，后续都要检查吗」. This table lives only here; a reviewer
of `packages/platform-objects/src/identity/**` reads it. A customer app governs its own actions with
the same key and the platform's defaults: the opt-in, the confirmation default, and the ADR-0126
activation switch.

**How the declarations reach an agent.** Over MCP, a `sys_*` action is listed and run only when the
action itself declares `ai.exposed: true` — ADR-0066 D4's 2026-10-30 note records that mechanism
(`packages/runtime/src/action-execution.ts#systemObjectActionExposureError`). As of this addendum the
37 E and C actions above are the platform `sys_*` actions that declare it. Every gate after admission
still runs: ADR-0066 D4's capability gate, the ADR-0126 §8 activation switch, the
`ai.requiresConfirmation` gate (a C action is refused `428 ACTION_CONFIRMATION_REQUIRED`, nothing run,
until the call carries `confirm: true`; `packages/runtime/src/action-execution.ts#actionConfirmationRefusal`),
and the target's own authorization.

**Declared is not yet runnable for an OAuth-connected agent.** All 37 are `type: 'api'` actions that
forward to an identity route: 36 to the better-auth routes under `/api/v1/auth/`, and
`sys_api_key.revoke_api_key` to the REST data route. Those targets accept a signed-in session, and the
forward of an OAuth-connected agent's call is answered `401` there. Which credentials a forward
target accepts is not decided here; it is the open decision on #28178. Until that lands, an
OAuth-connected agent lists these actions, a C action is still refused `428` until the call is
confirmed, and a call that reaches the identity route is answered `401` there, with nothing changed.
A signed-in session's same call is served.

---

## References

* ADR-0003 — Package as first-class citizen (where actions live)
* ADR-0008 / ADR-0009 — Metadata change log & execution-pinned metadata
* ADR-0010 — Natural-language → Flow authoring (the AI-authoring counterpart)
* ADR-0033 — Draft-gating for AI-written metadata (review-before-publish)
* `packages/spec/src/ui/action.zod.ts` — `ActionSchema` + `ActionAiSchema`
* `packages/spec/src/contracts/ai-service.ts` — `AIToolDefinition`
* `packages/services/service-ai/src/tools/action-tools.ts` — the bridge
  *(Path note, 2026-09: historical and deliberately unlinked — `service-ai` was removed whole under
  ADR-0025 S2, `21d4f8901`, 2026-06-25; the open edition is MCP-only.)*
