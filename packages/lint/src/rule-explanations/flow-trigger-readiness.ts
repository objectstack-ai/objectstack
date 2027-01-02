// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Flow trigger readiness (the never-fire family) ──────────────────────────
// `validate-flow-trigger-readiness.ts`: five ids whose verdict is settled by a
// contract this repository ships, so no installed package can make the flow
// fire. The engine's routing chain, the record-trigger grammar, the
// time-relative partition and the publish-gate reach are shared, so each is
// written ONCE below and referenced by every entry that needs it. The rule
// file shares its verdict clause the same way (`NEVER_FIRES`).

/** How the engine picks a flow's trigger — the routing chain every flow id reads. */
const FLOW_TRIGGER_ROUTING =
  'The automation engine picks a flow\'s trigger from its start node in one fixed chain ' +
  '(`resolveTriggerBinding`): a `triggerType` starting with \'record-\' routes to the record-change ' +
  'trigger (an array-form `triggerType` holding such a token is routed there too, to be refused); a ' +
  '`config.timeRelative` that is an object routes to the time-relative sweep; a `config.schedule` or ' +
  '`type: \'schedule\'` to the schedule trigger; `type: \'api\'` or `triggerType: \'api\'` to the inbound ' +
  'api trigger. Every test in the chain is a literal string or `typeof` check with no registry lookup, so ' +
  'no installed package can teach the engine a new token, and a flow that matches none of them is a ' +
  'manual flow.';

/** The record trigger's closed token grammar — the two triggerType ids. */
const RECORD_TRIGGER_GRAMMAR =
  'The record-change trigger maps a token to ObjectQL hook events only on the grammar ' +
  'record-{before,after}-{create,insert,update,delete,write}: `insert` is a synonym for `create`, and ' +
  '`write` fires on create OR update in one flow. Any other token maps to no hook event, and there is no ' +
  '"any change" token.';

/** The routing predicate that splits the two time-relative ids. */
const TIME_RELATIVE_PARTITION =
  'The engine routes a flow to the time-relative sweep only when `config.timeRelative` is present and ' +
  '`typeof` says \'object\' (arrays and dates included). The two time-relative ids partition the key\'s ' +
  'values along that predicate, so exactly one of them can fire on a descriptor: ' +
  '`flow-time-relative-descriptor-invalid` for a routed value the descriptor schema refuses, ' +
  '`flow-time-relative-descriptor-unroutable` for a value the engine never routes.';

/** Where the never-fire family gates, and what the runtime door judges — every flow error id. */
const FLOW_GATE_REACH =
  'The finding is an error, so it fails `os validate` and `os build`, and the runtime publish gate ' +
  'refuses an active flow write that carries it. That gate judges only the flow being written, against ' +
  'the findings the stored stack already had, so a dead flow already stored never blocks another flow\'s ' +
  'save; what is refused is the dead flow\'s own publish.';

export const FLOW_NODE_UNREACHABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-node-unreachable',
  covers: 'why an unreached node never runs and what reaches it',
  paragraphs: [
    'A flow run starts at the start node and follows edges: the engine executes a node, then the edges ' +
      'out of it. A top-level node no edge path from the start node leads to is never executed, while the ' +
      'flow still parses, registers and reports itself as configured, so nothing tells the author the step ' +
      'is dead.',
    'A run starts at the FIRST start node, so a second start node is reported too, with a different cure: ' +
      'delete the extra start node rather than wiring an edge into it, and wire what followed it from a ' +
      'node that runs.',
    'Every edge type counts as a path: default, conditional, fault and back. A `boundary_event` node is ' +
      'reached by attachment to its host node rather than by an edge, so it and the nodes only it leads to ' +
      'are not judged. Nodes inside a region body (`loop`, `parallel`, `try_catch` and the rest) are not ' +
      'judged here either: a region is a single-entry acyclic graph, which the region validator already ' +
      'holds, so every node in it is reached. A flow with an edge whose endpoint names no node is not ' +
      'judged: the flow parse refuses that edge first. A flow with no start node is not judged here either: ' +
      'the parse accepts it, and `flow-start-node-missing` names it.',
    'The rule lives in lint rather than in the flow parse because the metadata save door parses every ' +
      'save, drafts included: a designer that deletes a node and leaves its successor unwired must still ' +
      'be able to save the draft. The draft stores with the finding in its diagnostics, and publish ' +
      'refuses it.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_START_NODE_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-start-node-missing',
  covers: 'why a flow with no start node never runs and what to add',
  paragraphs: [
    'A flow run begins at the flow\'s first `start` node and follows edges from there; nothing else ' +
      'schedules a top-level node. A flow whose top-level `nodes` hold no node of type `start` can ' +
      'therefore never run: every trigger and every explicit run would be refused with ' +
      '`FLOW_NO_START_NODE`, and the automation engine refuses to register the flow at all, so the stored ' +
      'row reads `registration: refused`.',
    'The cure is one node: add a node with `type: \'start\'` to the top-level `nodes` and an edge from it ' +
      'to the first step. A record-change or schedule flow declares its trigger in that node\'s `config`.',
    'Only a flow with no start node is reported. A flow with more than one registers and runs from the ' +
      'first, and `flow-node-unreachable` names each extra start node. Region bodies (`loop`, `parallel`, ' +
      '`try_catch` and the rest) are entered at their single entry node, not at a start node, so they are ' +
      'not judged.',
    'The rule lives in lint rather than in the flow parse because the metadata save door parses every ' +
      'save, drafts included: a designer draft may hold no start node mid-edit and must still save. The ' +
      'draft stores with the finding in its diagnostics, and a live save and a publish refuse it.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_AFTER_SAVE_INLINE_RETRY_EXPLANATION: RuleExplanation = {
  rule: 'flow-after-save-inline-retry',
  covers: 'why an after-save flow may not retry an inline callout',
  paragraphs: [
    'A flow whose start node runs it after a record change (`record-after-create`, `-update`, `-delete`, ' +
      '`-insert` or `-write`) runs inside the save: the record-change trigger waits for the run before the ' +
      'save answers. An `http` or `connector_action` node calls an outside system inline, so when that system ' +
      'is down and the node is retried, the user\'s save waits through every attempt and every backoff delay ' +
      '(a three-retry ladder held one save for 8.8 seconds). The automation engine refuses to register such a ' +
      'flow, so the stored row reads `registration: refused`.',
    'Two things retry a node inline: a `try_catch` whose `retry.maxRetries` is 1 or more re-runs its `try` ' +
      'region, at any depth, and `errorHandling.strategy: \'retry\'` re-runs the whole flow. The `catch` ' +
      'region of a `try_catch` is not retried by that node.',
    'The cure for `http` is `durable: true`. Where a messaging HTTP outbox is wired, the request is queued ' +
      'there and retried in the background with its own backoff and dead-letter, so the save does not wait. ' +
      'Where none is wired, a run on the save path sends it once in the background, unretried, and does not ' +
      'wait for it either; a failure is logged and the request is lost.',
    'A `connector_action` has no background path. Remove the retry around it, or run the flow on demand or ' +
      'on a schedule instead of after the save. An `http` node with `durable: true` fits only a call that ' +
      'needs no credential, because a credential must not go in an `http` node\'s url or headers.',
    'Not judged: a before-trigger flow, a scheduled, API or manual flow, and an inline call nothing retries. ' +
      'A `subflow` / `map` node\'s callee is another flow, which may register later, so this rule does not ' +
      'read it; the automation engine declines to arm a flow whose callee retries an inline call ' +
      '(`unboundCause: retried_callout_in_subflow`).',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_TIME_RELATIVE_DESCRIPTOR_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-descriptor-invalid',
  covers: 'why a refused timeRelative descriptor never binds',
  paragraphs: [
    TIME_RELATIVE_PARTITION,
    'The time-relative trigger safeParses the descriptor against `TimeRelativeTriggerSchema` ' +
      '(`@objectstack/spec/automation`) when it binds, and a descriptor the schema refuses is not bound: ' +
      'the sweep is never installed, so the flow declares a time-relative trigger and then never runs. ' +
      'Before this rule the only trace was one warn in the server log at bind time — a channel an ' +
      'authoring loop never reads.',
    'The rule asks that same schema; it restates none of the descriptor\'s contract. The verdict quotes ' +
      'the schema\'s own words for ONE issue — an unrecognized key first, since its rename usually ' +
      'explains the others (a misspelled `field` is also the missing `dateField`) — and counts the rest; ' +
      'the bind-time warn prints the whole list. Each issue is quoted to its verdict: the key or value ' +
      'that is wrong, and the schema\'s rename when it has one.',
    'Two keys the schema answers with a prescription rather than a rename, because each is real one ' +
      'layer out: `schedule` is a sibling of `timeRelative` on the START node\'s `config`, not a key ' +
      'inside it (omitting it means daily at 08:00 UTC), and `runAs` is a FLOW-level key: a sweep has no ' +
      'trigger user, so declare `runAs: \'system\'` beside `nodes` and `edges`.',
    'A descriptor that satisfies `TimeRelativeTriggerSchema` binds, because it is the same schema the ' +
      'trigger safeParses at bind time; an unrecognized key names the declared key it was probably meant to ' +
      'be. The descriptor\'s keys are listed in content/docs/references/automation/time-relative-trigger.mdx.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_TIME_RELATIVE_DESCRIPTOR_UNROUTABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-descriptor-unroutable',
  covers: 'why a non-object timeRelative is never routed',
  paragraphs: [
    TIME_RELATIVE_PARTITION,
    'A `config.timeRelative` that is a string, a number, a boolean or a function — `\'daily\'` is the ' +
      'usual one, a cadence written into the descriptor slot — is never routed to the sweep, so the ' +
      'descriptor schema never sees it and the sweep is never installed. A node\'s `config` is an open ' +
      'slot, so the scalar parses everywhere, and nothing at any layer says a word: not the schema, not ' +
      'the engine, not even the one bind-time warn a descriptor that IS an object gets when it is refused.',
    FLOW_TRIGGER_ROUTING,
    'What follows depends on the rest of the start node, so the verdict names it. When the node also ' +
      'declares a trigger the engine does route — a record-change token, a `config.schedule` cadence, the ' +
      'api trigger — the flow fires on THAT trigger\'s terms (once per firing, with no record on the ' +
      'context) instead of once per matching record, and the descriptor is silently dropped. When nothing ' +
      'else declares a trigger the flow binds to nothing and never fires.',
    'A descriptor is an object: `{ object, dateField, and exactly one of withinDays | offsetDays }`, plus ' +
      'an optional `filter` and `maxRecords`. HOW OFTEN the sweep runs is the sibling key ' +
      '`config.schedule` on the same start node, which means daily at 08:00 UTC when omitted, so it is ' +
      'usually left out. The descriptor is `TimeRelativeTriggerSchema`, documented in ' +
      'content/docs/references/automation/time-relative-trigger.mdx.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_TIME_RELATIVE_OBJECT_MISMATCH_EXPLANATION: RuleExplanation = {
  rule: 'flow-time-relative-object-mismatch',
  covers: 'why a time-relative start may not name a second object',
  paragraphs: [
    'A time-relative run binds the object its descriptor sweeps, `config.timeRelative.object`, and ' +
      'nothing else. The engine\'s binding resolver reads that key first, and the time-relative trigger ' +
      'finds the rows of that object whose date field falls in the window, then launches one run per row ' +
      'with the row as `record` and that object as the run\'s object, which is also the object a declared ' +
      '`expand` is read from. No part of the run reads the start node\'s `config.objectName`.',
    'The checks do read it. When the start names an `objectName`, the flow\'s conditions are typed ' +
      'against that object\'s fields, at `os validate`, at the runtime publish gate and in the engine\'s ' +
      'registration pass, so a start naming another object than the one it sweeps is checked against ' +
      'records its runs never hold. Measured both ways: a condition reading a field only the named object ' +
      'declares passes every check and fails every run (`No such key` for `record.FIELD`, `Unknown ' +
      'variable` for a bare name), while a correct read of a field of the swept object is refused as an ' +
      'unknown field on the named object.',
    'Remove `config.objectName`, or set it to the swept object. Either way nothing the run does changes, ' +
      'and the conditions are checked against the record each run holds: a field the swept object does not ' +
      'declare is refused, and a type mismatch fails the publish, as on a record-triggered flow.',
    'Not reported: a start whose `objectName` equals `timeRelative.object` or that names none; a start ' +
      'whose `triggerType` routes the flow to the record-change trigger (a `record-` token, or an array ' +
      'holding one), because that trigger binds `objectName` and the descriptor is never swept; and a ' +
      'descriptor whose `object` is not a string, which `flow-time-relative-descriptor-invalid` refuses.',
    'The finding is an error, because the start node alone settles it and nothing installed changes which ' +
      'object the run binds: it fails `os validate` and `os build`, and the runtime publish gate refuses an ' +
      'active flow write that carries it. That gate judges only the flow being written, against the ' +
      'findings the stored stack already had, so a stored flow that names two objects keeps being served ' +
      'and never blocks another flow\'s save; what is refused is its own publish, until its start names ' +
      'one object.',
  ],
};

export const FLOW_TRIGGER_UNROUTABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unroutable',
  covers: 'why a record_change flow with no record token never fires',
  paragraphs: [
    FLOW_TRIGGER_ROUTING,
    'A flow that declares `type: \'record_change\'` has stated its intent, so a start node whose ' +
      '`triggerType` is off that chain (`onCreate`, `on_update`, an empty string) or absent altogether is ' +
      'a defect, not a manual flow: the engine routes it to no trigger, the flow is demoted to a manual ' +
      'one, and it never fires. A plugin cannot rescue it — triggers are registered by the RESOLVED type, ' +
      'and this flow never resolves one.',
    'Nothing names it at run time. The unbound-flow audit resolves the same binding and skips the flow ' +
      'as "manual — nothing to bind", so neither the boot warning nor the startup summary lists it; the ' +
      'only trace is the banner\'s flow count being one higher than its bound count.',
    RECORD_TRIGGER_GRAMMAR,
    'Not reported: a `record_change` flow that ALSO declares something the engine routes ' +
      '(`config.schedule`, `triggerType: \'api\'`) — it binds and fires, on the wrong trigger\'s terms, ' +
      'which is a different defect. A flow that really is launched by hand or from a screen declares ' +
      '`type: \'autolaunched\'` or `\'screen\'`, which have no trigger to be missing.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_TRIGGER_UNKNOWN_EVENT_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unknown-event',
  covers: 'which record trigger tokens fire',
  paragraphs: [
    RECORD_TRIGGER_GRAMMAR,
    'A token that starts with \'record-\' but is off that grammar — a typo (`record-after-updated`), a ' +
      'phase-less noun (`record-change`), a bad phase (`record-during-update`) — is still routed to the ' +
      'record-change trigger, which maps it to no hook event: the flow binds and never fires, with one ' +
      'bind-time warn in the server log as the only trace.',
    'An array-form `triggerType` (`[\'record-after-create\', \'record-after-delete\']`) is a multi-event ' +
      'shape the engine does not support: a start node takes one trigger event, so the flow binds to ' +
      'nothing and never fires. For "created or updated" use `record-after-write`; any other combination ' +
      'is one flow per event. Multi-event arrays are deferred until two independent projects need a ' +
      'combination other than created-or-updated.',
    FLOW_GATE_REACH,
  ],
};

export const FLOW_API_TRIGGER_SECRET_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'flow-api-trigger-secret-missing',
  covers: 'why an inbound api flow needs a secret',
  paragraphs: [
    'An inbound api hook is armed only with a per-flow secret that every post is HMAC-verified against ' +
      '(ADR-0041): the `x-objectstack-signature` header carries `t=<unix seconds>,v1=<hex>`, where the hex ' +
      'is the HMAC-SHA256 of `<t>.<raw body>` under the secret, and the door refuses a `t` more than 300 ' +
      'seconds from its own clock, so a captured post stops verifying. A usable secret is a string that is ' +
      'not blank after trimming, on the start node\'s `config.secret`; absent, blank and non-string are one ' +
      'verdict.',
    'A flow that ships in a package names its secret instead of carrying it: `config.secretRef` holds the ' +
      'name the deployment fills (an environment variable of that name in the open tier, or the entry the ' +
      'host\'s credential resolver serves), never in the platform\'s `OS_` namespace and never beside a ' +
      'literal `secret`. The engine reads the name at every post, so the value never appears in the ' +
      'definition or the repository; a post that arrives while the name resolves to nothing is answered ' +
      '503, never verified against nothing.',
    'The automation engine refuses to register a flow bound to the api trigger without one — a ' +
      'hardcoded check in `registerFlow`, before any trigger is consulted and whatever the flow\'s ' +
      '`status` — and the trigger refuses to arm it, so the flow never receives a post. The `/automation` ' +
      'write doors answer 400, and a boot skips the flow with a warning.',
    'Which flows bind the api trigger is the engine\'s answer, not a reading of `type`: the chain ranks a ' +
      'record token, a time-relative descriptor and a schedule ahead of `api`, so a `type: \'api\'` flow ' +
      'whose start node also carries one of those is bound to THAT trigger and needs no secret. The ' +
      'verdict names which declaration binds the flow; the secret\'s value is never printed, only its type.',
    'At the runtime publish gate a signed flow\'s ordinary edit arrives without its secret, because the ' +
      'read path withholds it; the gate passes the positions the stored secret will be restored to, and ' +
      'the rule reads those as present. A secretless api flow is refused there.',
    'A flow that is only ever started explicitly and never receives inbound posts is `type: ' +
      '\'autolaunched\'`, with no `triggerType: \'api\'` on its start node: that flow binds no api trigger ' +
      'and needs no secret.',
  ],
};

export const FLOW_API_TRIGGER_SIGNATURE_UNUSABLE_EXPLANATION: RuleExplanation = {
  rule: 'flow-api-trigger-signature-unusable',
  covers: 'why a hook with a broken sender signature admits nothing',
  paragraphs: [
    'An inbound api hook may declare how a third-party sender signs its posts, in its start node\'s ' +
      '`config.signature`: the header the sender writes its digest in, `hmac-sha256`, `hex` or `base64`, and ' +
      'what is signed, the raw body (`signs: \'body\'`, as DocuSign Connect signs it) or `<t>.<raw body>` ' +
      '(`signs: \'timestamp.body\'`, a Stripe-style `t=…,v1=…` header). The key is the one ' +
      '`config.secretRef` names, never a literal. A declared scheme REPLACES the `x-objectstack-signature` ' +
      'check for its hook: the hook has that one verifier and never reads the platform header.',
    'The finding means the declaration is present and the spec refuses it: an unknown algorithm or ' +
      'encoding, a reserved header name, a timestamped scheme without its elements, no `config.secretRef`, ' +
      'or a literal `config.secret` beside it. The verdict names the key the spec refuses at; the flow ' +
      'parse prints the refusal itself in full.',
    'A broken declaration never falls back to `x-objectstack-signature` and is never admitted unsigned. The ' +
      'automation engine\'s flow parse refuses the flow at registration, and a trigger handed it anyway ' +
      'refuses every post to its hook with the one `401 INVALID_SIGNATURE` every unverified post gets, so ' +
      'the flow never receives a post. Fix the declaration, or remove `config.signature` to verify ' +
      '`x-objectstack-signature` under the hook\'s secret.',
    'A usable declaration is ready: the hook verifies the sender\'s header under the named key, a ' +
      'timestamped scheme inside the same 300-second window `x-objectstack-signature` has, a body-only ' +
      'scheme with no replay window because the sender signs no time.',
    FLOW_GATE_REACH,
  ],
};

// `flow-trigger-unknown-object` lives in the same rule file but is not one of
// the five: its verdict depends on packages a build cannot see, so it warns —
// except under a package closure the runtime publish gate states, where the
// snapshot is that closure and the id refuses.

export const FLOW_TRIGGER_UNKNOWN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'flow-trigger-unknown-object',
  covers: 'why an unknown trigger object warns, and when it refuses',
  paragraphs: [
    'A record-triggered flow binds an ObjectQL hook filtered to the exact name in its start node\'s ' +
      '`config.objectName`, and a time-relative sweep queries the exact name in `config.timeRelative.object`. ' +
      'Names match exactly — `app_candidate`, not `candidate` — so when no object answers to that name the ' +
      'flow never fires, or the sweep matches nothing, and the runtime says nothing about it.',
    'The rule asks whether this stack defines the object, counting the objects of the packages its ' +
      'manifest declares in `dependencies` when the artifact carries them. One it does not define may be ' +
      'declared by another installed package, which a build of this stack cannot see, so the finding is a ' +
      'warning and can be ignored when such a package declares the object; a `sys_` name is a platform object and is ' +
      'not judged. Of the findings that say a flow never fires, it is the only one that stays advisory: ' +
      'the others are settled by contracts this repository ships. At the runtime publish gate a write that ' +
      'names no package gets it as a save advisory, judged against the live object registry.',
    'A write into a package is judged against that package\'s closure instead: its own objects, the objects ' +
      'of the packages its manifest declares in `dependencies`, and platform objects. An object outside it ' +
      'is one the package never declared it may reference, and nothing it installs puts the object in ' +
      'reach until its manifest declares the dependency, so there the finding is an error and the publish ' +
      'is refused, the verdict the dataset and view doors give the same reference. An object of the flow\'s own ' +
      'package that is still a draft is refused too, and the message says so: publish the object before the ' +
      'flow, or together with it. For any other object, declare a dependency on ' +
      'the package that defines the object, or trigger the flow on an object inside the closure. A `sys_` ' +
      'name is not judged there either, a draft save is not gated, and a stored flow is judged at its next ' +
      'publish.',
  ],
};

// `flow-input-unknown-object` (#29442) shares the rule file, the hedge and the
// closure split with `flow-trigger-unknown-object` above; what differs is the
// position it reads and what a wrong name costs.

export const FLOW_INPUT_UNKNOWN_OBJECT_EXPLANATION: RuleExplanation = {
  rule: 'flow-input-unknown-object',
  covers: 'why an unknown start-input object warns, and when it refuses',
  paragraphs: [
    'A flow input may declare that its value is the id of a record of a named object, with `objectName` on ' +
      'the variable. The start doors load such an input from exactly that name in the caller\'s own ' +
      'scope before the run exists, so a name no object answers to refuses every start that supplies ' +
      'the input. Names match exactly — `app_candidate`, not `candidate`. Every door that starts the flow ' +
      'by name enforces the declaration.',
    'The rule asks whether this stack defines the object, counting the objects of the packages its ' +
      'manifest declares in `dependencies` when the artifact carries them. One it does not define may be ' +
      'declared by another installed package, which a build of this stack cannot see, so the finding is a ' +
      'warning and can be ignored when such a package declares the object; a `sys_` name is a platform ' +
      'object and is not judged. A start that omits the input is not affected, so this is not a verdict that the flow ' +
      'never runs.',
    'A write into a package is judged against that package\'s closure instead: its own objects, the objects ' +
      'of the packages its manifest declares in `dependencies`, and platform objects. An object outside it ' +
      'is one the package never declared it may reference, so there the finding is an error and the publish ' +
      'is refused, the verdict `flow-trigger-unknown-object` gives a trigger object. An object of the flow\'s own ' +
      'package that is still a draft is refused too, and the message says so: publish the object before the ' +
      'flow, or together with it. For any other object, declare a dependency on ' +
      'the package that defines the object, or name an object inside the closure. A `sys_` name is not ' +
      'judged there either.',
  ],
};
