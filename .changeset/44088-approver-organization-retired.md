---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/plugin-approvals': minor
'@objectstack/service-automation': patch
'@object-ui/app-shell': patch
---

feat(spec,approvals,lint)!: an approver's `organization` is retired: a save or a build refuses it, and a stored flow that carries it still runs

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Ruling-ref: 8274625330
Skills-docs: none — no published skill names the key

<!-- adr-0087: registered approval-approver-organization-retired -->

**BREAKING** `organization` on an approver of an `approval` node, in `approvers` or `fallbackApprovers`, looked the approver up in another organization of the same group. That worked under the `group` tenancy posture, which no deployment can request any more, and in a stack that runs without a tenancy service. Under `single` and `isolated` the step fails when it looks up an approver that carries the key. The key is now also refused, with a sentence that says what to change, by `defineStack`, `os validate`, `os build`, and the save and the publish of a flow. It is never dropped automatically, and `os migrate meta` lists it as a decision to take.

FROM `{ type: 'position', value: 'cfo', organization: '$root' }` TO `{ type: 'position', value: 'cfo' }`: delete the key, and check that `type` and `value` name somebody of the organization the request belongs to. To have one company's request approved by somebody at the group, keep the companies as business units of one organization and name the group's position.

- **A flow that is already stored or installed keeps running.** It loads with one finding for each such approver, in the startup log and on the flow's registration. Only the step that carries the key fails, when it looks up that approver, as before, and it now says what to change. The next save of the flow is refused until the key is gone.
- A request that is open at the upgrade keeps the approvers it was opened with, and can be decided.
- Removed from `@objectstack/spec/automation`: `APPROVER_ORG_SYMBOLS`, `ApproverOrgSymbol` and `approverTypeIsOrgScoped`. Each described this key only and has no replacement. `APPROVER_ORG_SCOPED` stays for now, and nothing reads it. Added: `APPROVER_ORGANIZATION_RETIRED`, the sentence above, and `APPROVER_ORGANIZATION_RULE_ID`, its rule in `AT_REST_TOLERATED_RULES`. The `ruleId` of a flow registration's `atRestFindings` can now be that rule.
- Removed from `@objectstack/lint`: the rule `approval-approver-cross-org-unsupported` and its constant `APPROVAL_APPROVER_CROSS_ORG_UNSUPPORTED`. The flow contract refuses the key on every approver type.
- Studio's approvers table shows Organization only on an approver that still has it, so that it can be cleared. Editing another column keeps it, and the save is refused until it is gone.

The retirement kit: the `retiredKey()` tombstone, its entry in step 19 of the migration registry and the semantic entry `approval-approver-organization-retired`. There is no mechanical conversion.
