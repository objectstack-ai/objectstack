// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Object-name references (`validate-object-references.ts`) ────────────────

/** The sites judged — both object-reference ids. */
const OBJECT_REFERENCE_SITES =
  'Judged: the object names no other rule resolves, each a plain string the schema ships as ' +
  'written: a `lookup`, `master_detail` or `user` field\'s `reference`; a view container\'s own ' +
  '`object`; an action param\'s `reference` and `objectOverride`; a dashboard global filter\'s ' +
  '`optionsFrom.object`; a dataset\'s base `object`; a nav entry\'s `requiresObject`, with ' +
  'the `objectName` of an entry that carries one; and the object a seed dataset (`data[].object`), a ' +
  'flow `get_record` / `create_record` / `update_record` / `delete_record` / object-form `screen` node ' +
  '(`config.objectName`) or a standalone action (`objectName`) is bound to, and the one an action\'s ' +
  '`resultDialog` or `preflight` value opens a record of (`recordLink.object`, on a field or a table ' +
  'column), where an object the stack extends (`objectExtensions`) also resolves. At the publish door only, ' +
  'a `lookup`, `master_detail` or `summary` field of the `object` written, or one an `object_extension` adds, whose ' +
  'target must exist in the deployment (`field-target-outside-closure` says which packages it may come from): a build ' +
  'does not carry every package a field reaches. Interpolated names (`${…}`) resolve at render ' +
  'time and are skipped.';

/** The resolution ladder — both object-reference ids. Held to `PLATFORM_OBJECT_PREFIXES` by the rule's test. */
const OBJECT_REFERENCE_LADDER =
  'Each name climbs one ladder: it resolves when this stack, or a package in the same artifact ' +
  '(`packages[]`, ADR-0130 D4), defines it, or when it is a known platform object ' +
  '(`PLATFORM_PROVIDED_OBJECT_NAMES` in `@objectstack/spec/system`, the objects the platform\'s ' +
  'packages, official plugins and cloud runtime register). An unresolved name with no platform ' +
  'prefix is `object-reference-unknown`, an error. An unresolved name WITH a platform prefix ' +
  '(`sys_`, `cloud_`, `ai_`) is `object-reference-unregistered-platform`: no package we know of ' +
  'registers it, but a third-party package still might, so a warning is the honest ceiling.';

/** What a miss costs, per site — both object-reference ids. Held to the rule's sites by its test. */
const OBJECT_REFERENCE_MISS_COST =
  'What a miss costs, per site. A relationship field: the record picker has no object to query, ' +
  '`$expand` has nothing to resolve, and the form renders a relationship control that can never ' +
  'resolve a value. A view container: the runtime indexes a container\'s views by this key ' +
  '(`getViewsByObject()` / `GET /meta/view?object=`), so none of its views appears for any object. An ' +
  'action param\'s `reference`: the picker degrades to a raw record-id text input. Its ' +
  '`objectOverride`: the param inherits its type and options from a field on that object, so it is ' +
  'left untyped. A dashboard filter\'s options source: the dropdown renders an always-empty filter. A ' +
  'dataset\'s base object: a dataset is the FROM of every report and dashboard widget bound to it ' +
  '(ADR-0021), so every one of them queries nothing. A nav entry\'s `requiresObject`: the entry is ' +
  'hidden unless the object is registered, so a typo hides it for good, and it suppresses the nav ' +
  'cross-reference check that would have caught the target; the gated `objectName` is exempt from ' +
  'the build-time check, so it is verified only here. A seed dataset: the seed load finds no object ' +
  'and loads none of its records. A flow node: when no installed package defines the object either, ' +
  'the step asks the engine for an object that is not there and fails the run every time it executes. ' +
  'A standalone action: it registers against no object, so no list or record page carries it. ' +
  'An action answer\'s `recordLink`: the value draws as plain text for every reader, as it does for one who may not open ' +
  'the record.';

export const OBJECT_REFERENCE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'object-reference-unknown',
  covers: 'how an object name resolves, and what a miss costs',
  paragraphs: [
    // The sites are held to the rule by its test, each fired.
    OBJECT_REFERENCE_SITES,
    OBJECT_REFERENCE_LADDER,
    'An error: a stack\'s own objects are namespace-prefixed and present, so an unprefixed name that ' +
      'resolves nowhere has no legitimate elsewhere. Nothing reports the miss at run time.',
    // [#35143] The flow-node split, as `flow-trigger-unknown-object` draws it.
    'One site is split by what the run can see. A flow node\'s `config.objectName` is a warning on ' +
      '`os validate`, `os build` and `os lint`: a package the stack declares in `dependencies` may define ' +
      'the object, and a build cannot see that package\'s objects, so the step may well run. At the ' +
      'runtime save door it is an error: a write into a package is judged against that package\'s ' +
      'closure, and a write that names no package against every object the deployment serves, so a ' +
      'name outside either exists nowhere the run can reach. A stack that defines no object at all is ' +
      'not judged at the seed, flow-node, action and action-answer `recordLink` sites, nor is a door write when the host hands ' +
      'over no objects.',
    OBJECT_REFERENCE_MISS_COST,
    'To fix it, point the reference at an object this stack or its artifact defines, or at a platform ' +
      'object by its full name (the platform user object is `sys_user`, not `user`). The verdict names ' +
      'the nearest defined object when one is close; a view container written with an object\'s short ' +
      'name in a namespaced package is told the prefixed spelling. A `lookup` or `master_detail` whose ' +
      'target another app package defines (a child list on that package\'s object) resolves on ' +
      '`os validate`, `os build` and `os lint` only when the two packages are built as one artifact, ' +
      '`composeStacks(stacks, { manifest: \'preserve\' })`; a `dependencies` entry does not resolve it there.',
    // [#27827] The closure case, so the explanation does not contradict the
    // fix line the save door prints under one (ADR-0141 D1).
    'A dataset written into a package at the runtime save door is judged against that package\'s ' +
      'closure instead of one stack: the package\'s own objects, the objects of the packages its ' +
      'manifest declares in `dependencies`, platform objects, and tenant-authored objects that carry ' +
      'no package. A base object outside it, whether it belongs to a package the manifest never ' +
      'declared or exists nowhere at all, is refused with the fix the flow and view doors print for ' +
      'the same closure: declare a dependency on the package that defines the object in the ' +
      '`dependencies` of the written package\'s manifest, or point the dataset at an object inside the ' +
      'closure. An object of the written package itself that is still a draft is refused too, and the message says so: ' +
      'publish the object before the item that names it, or together with it. ' +
      'A write that names no package, and `os validate`, `os build` and `os lint`, state no ' +
      'closure and print the fix above.',
  ],
};

export const FIELD_TARGET_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'field-target-outside-closure',
  covers: 'which objects a lookup or a roll-up may point at',
  paragraphs: [
    'Judged when an `object` or an `object_extension` goes live in a package: a live save, the publish of one item or ' +
      'of a package, a restore, and an install that writes through the save door. The `reference` of a `lookup` or ' +
      '`master_detail` field, and the `summaryOperations.object` of a `summary` field, must name one of the package\'s ' +
      'own objects, an object of a package its manifest declares in `dependencies` (transitively), a platform object, or ' +
      'an object saved at run time that carries no package. An object of any other installed package is refused ' +
      '(`422`), because the package could then be installed where that object does not exist. It is the verdict a list ' +
      'view, a page, a flow trigger and a dataset get for the same reference. A customization package ' +
      '(`<base>.custom`) reaches what its app reaches.',
    'Not judged: a field that is already live with the same target, so its object can still be changed; a draft save; ' +
      'a copy of a package and a move into one, which carry each field as it is; an object the same install writes; a ' +
      'write that names no package; and the organization customization package, whose manifest the platform keeps ' +
      'fixed, so it can declare no dependency. A target that exists nowhere is `object-reference-unknown`.',
    '`os validate`, `os build` and `os lint` never report it: a build does not carry the objects of a dependency, so ' +
      'they judge an object\'s own `lookup` and `master_detail` by `object-reference-unknown`.',
    'To fix it, add the package the message names to the `dependencies` of the written package\'s manifest, or point ' +
      'the field at an object inside the closure. Where that package already depends on this one, the field belongs in ' +
      'that package instead.',
  ],
};

export const OBJECT_REFERENCE_UNREGISTERED_PLATFORM_EXPLANATION: RuleExplanation = {
  rule: 'object-reference-unregistered-platform',
  covers: 'how an object name resolves, and why this rung only warns',
  paragraphs: [
    // The sites are held to the rule by its test, each fired.
    OBJECT_REFERENCE_SITES,
    // The prefixes are held to `PLATFORM_OBJECT_PREFIXES` by the rule's test.
    OBJECT_REFERENCE_LADDER,
    'If nothing provides the name at run time, the reference resolves to nothing and fails ' +
      'silently, at a cost each site spells out below. A guess by prefix alone cannot tell `sys_user` ' +
      '(real) from `sys_approval_process` (removed when approval became a flow node, ADR-0019), which is ' +
      'why the ladder reads the registry.',
    OBJECT_REFERENCE_MISS_COST,
    'So check the spelling against the object the providing package registers (the approval request ' +
      'object is `sys_approval_request`); if a third-party package genuinely provides the name, the ' +
      'warning is expected.',
  ],
};
