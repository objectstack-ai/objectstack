// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #7576 — the MEASUREMENT behind `validateSecurityPosture`'s runtime-surface
// wiring, kept executable so the registry entry's shape cannot rot into prose.
//
// The registry entry used to say the ADR-0094 `object` authoring gate
// "enforces the same OWD posture rules", so putting this block on the runtime
// publish surface "would double-report one refusal in two vocabularies". That
// was a claim about coverage rather than a reading of the gate: the gate reads
// exactly `sharingModel` and `externalSharingModel`, which is ONE of the
// thirteen rule ids the block carried. #7576 corrected the reason (measured,
// not inherited); the #7891 programme then moved the block in three measured
// slices, and this file records each crossing:
//
//  - #8307: the ADR-0091 seed pair crossed (`runtimeTypes: ['seed']`), with
//    the isolation proof that the differential cancels sibling-collection
//    findings.
//  - #8308: blocker A repaired at the producer — `METADATA_CREATE_SEEDS.object`
//    now authors `sharingModel: 'private'`, so the platform's own minimal
//    create body passes the gate #8310 registers (pinned below, consumed from
//    the seed registry rather than re-spelled).
//  - #8309: the snapshot repair — `RuntimeStackContext` carries
//    `permissions`/`books` in BOTH differential passes and `TYPE_TO_STACK_KEY`
//    maps both types, killing the measured phantom findings (38-vs-4,
//    PR #7886) that made crossing `permission`/`book` unshippable.
//  - #8310 slice 1 (PR #8546): `runtimeTypes` gains `permission` + `book`,
//    and `security-role-word` is split into its own CLI-only entry
//    (`validateSecurityRoleWord`) so it stays behind WHOLE rather than cross
//    for a strict subset of the six collections it judges — the #7220
//    discipline: one rule id sits on ONE side of the wall. `object` measured
//    DIRTY on that tree (objectql 83 tests / 13 files, all
//    `security-owd-unset`; rest 12 / 3) and was escalated, not forced.
//  - #8310 slice 2 (this state): `object` crosses under the maintainer
//    ruling (2026-08-13, 「接受你的全部建议」): an authored OWD is REQUIRED
//    at the runtime object door — an OWD-less object publish is refused with
//    the 422 lint envelope (`security-owd-unset`); absence is not a
//    decision. The red suite files were repaired honestly (fixtures author
//    their posture), `meta-object-owd-gate.test.ts` re-pins the door ORDER
//    (this 422 table answers first; the ADR-0094-seam 403 R1 door answers
//    for what passes lint), and the same ruling retired the plugin gate's
//    R2 `owd_external_wider` arm as this door's duplicate.
//  - #19370 (this state): `security-role-word` crosses too, and also WHOLE —
//    `position` / `app` join `TYPE_TO_STACK_KEY`, and the entry declares the
//    write type of all six collections the rule judges. The maintainer ruling
//    (batch #203 item 3, letter B, 「203 同意」) REFUSED the other way out of
//    that state: retiring `allowRuntimeCreate` on the two types would close
//    Studio's own app designer, a shipped tenant capability, so the rules are
//    made real on every door instead (`docs/NORTH-STAR.md` 〈Priority〉 4,
//    "declared … honoured at runtime"; ADR-0010). The snapshot did NOT grow to carry
//    `positions` / `apps`: this rule resolves no references across
//    collections, so mapping the two write types was the whole unblock.
//
// ## What each case is evidence FOR
//
//  1. `the mirror still matches the real gate (flow)` — non-vacuity for
//     `wouldGateAdd` (builder-vs-gate parity on a wired type).
//  2. The crossing pins: `seed`/`permission`/`book`/`object` all reach the
//     `validateSecurityPosture` block at the REAL gate; `position`/`app` reach
//     the vocabulary freeze and map to their stack keys (#19370 — the pin
//     INVERTED there, it used to record that they reached no rule at all).
//  3. `security-role-word` crosses WHOLE: its entry is `CLI_AND_RUNTIME`
//     declaring the write type of every collection it judges, it carries no
//     `surfaceReason` (that field says why a rule does NOT cross), the door
//     now DOES refuse a `role_manager`-named permission set for it, and the
//     CLI still refuses exactly what it refused before the split (both
//     entries run on all three commands; the union of their findings is the
//     pre-split set). #7220's one-id-one-side discipline is what the case
//     measures in both directions — only the side moved.
//  3b. #19370's behavioural acceptance: one refusal case per collection the
//     crossing newly reaches (`position`, `app`), each with a LIT CONTROL
//     proving a clean write passes and the rule RAN; the same for the three
//     types already at the door; and the decision NOT to carry
//     `positions`/`apps` as context collections, pinned so a future seat has
//     to edit it deliberately.
//  4. The `object` crossing, at the real gate: an OWD-less object publish IS
//     refused (`security-owd-unset` — the ruled strictness), the platform's
//     own create seed is clean (#8308's repair), a clean write is not blamed
//     for the context's pre-existing defects, and the system-object boundary
//     of the retired R2 arm is pinned as deliberate.
//  5. The #8309 agreement pins, upgraded to the REAL gate now that
//     `permission`/`book` are declared: the write agrees with the
//     whole-stack verdict against the full context, and the pre-#8309
//     phantom is kept executable as the in-tree reverse verification
//     (objects-only context still invents it — deleting the snapshot
//     enrichment turns the agreement half red in the predicted direction:
//     MORE findings than whole-stack).
//  6. The seed-pair cases (#8307), unchanged.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, it, expect } from 'vitest';

import { getMetadataCreateSeed, DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';

import { AUTHORING_RULES } from './authoring-rules.js';
import {
  buildRuntimeWriteSnapshots,
  runRuntimeAuthoringRules,
  runtimeAuthoringRulesFor,
  runtimeGatedTypes,
  stackKeyForType,
  type RuntimeStackContext,
} from './runtime-gate.js';
import {
  SECURITY_BOOK_AUDIENCE_UNKNOWN_SET,
  SECURITY_DELEGATION_MISSING_REASON,
  SECURITY_GRANT_EXPIRED_AT_AUTHORING,
  SECURITY_MASTER_DETAIL_UNGRANTED,
  SECURITY_OWD_UNSET,
  SECURITY_PRIVATE_NO_READABLE_OWNER,
  SECURITY_ROLE_WORD,
  validateSecurityPosture,
  validateSecurityRoleWord,
  type SecurityFinding,
} from './validate-security-posture.js';
import { withPlainReads } from './subject-reads.test-util.js';

type AnyRec = Record<string, unknown>;

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The stack-level collections `validateSecurityRoleWord` judges, read off the
 * RULE'S OWN SOURCE rather than restated from its registry declaration.
 *
 * [#19370] Why this exists at all. The whole-means-whole case below used to
 * loop over a literal identical to the `runtimeTypes` literal it was checking,
 * while its comment claimed it asked "the six collections the rule reads". It
 * did not: nothing in this file read the rule's collection set, so a
 * collection ADDED to the rule with no declaration beside it was a SILENCE,
 * and the comment promised a guarantee the test did not provide. The removal
 * direction was always caught (a declared type with no rule behind it reddens
 * elsewhere); this closes the other one.
 *
 * Five keys, not six: the "six collections" the prose counts are objects,
 * fields, actions, permission sets, positions and apps (plus books) — fields
 * and actions are judged INSIDE `stack.objects` and are not stack keys of
 * their own. What a write type can be declared for is a stack key, so that is
 * the granularity this derives.
 *
 * [#31998] A sixth key, `objectExtensions`, which the rule reaches through the
 * shared fold (`objectExtensionsByTarget(stack)`) rather than a `stack.X`
 * read: the fold call is counted as the key it reads, so the derivation sees
 * the collection the way the rule reaches it.
 *
 * Source-scanned rather than probed, for `authoring-rule-wiring.test.ts`'s
 * reason one file over: vitest inlines imports through its transform, so a spy
 * cannot prove which collections a pure function reached for. The path is
 * seeded from `import.meta.url` and stays inside this package.
 */
function stackKeysJudgedByRoleWord(): string[] {
  const source = readFileSync(join(HERE, 'validate-security-posture.ts'), 'utf8');
  const start = source.indexOf('export function validateSecurityRoleWord');
  expect(start, 'validateSecurityRoleWord left its module \u2014 re-point this derivation').toBeGreaterThan(-1);
  const end = source.indexOf('\n}\n', start);
  expect(end, "the rule's body must terminate at column 0 \u2014 re-point this derivation").toBeGreaterThan(start);
  const body = withPlainReads(source.slice(start, end));
  const direct = [...body.matchAll(/\bstack\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
  const viaFold = /\bobjectExtensionsByTarget\(stack\)/.test(body) ? ['objectExtensions'] : [];
  return [...new Set([...direct, ...viaFold])].sort();
}

const ENTRY = AUTHORING_RULES.find((r) => r.name === 'validateSecurityPosture')!;
const ROLE_ENTRY = AUTHORING_RULES.find((r) => r.name === 'validateSecurityRoleWord')!;

/** Same identity `runtime-gate.ts` set-differences its two passes on. */
const fingerprint = (f: SecurityFinding) => `${f.rule}\u0000${f.where}\u0000${f.path}\u0000${f.message}`;

/**
 * What the runtime publish gate WOULD attribute to one write of `type`,
 * against `context` as the live universe — this block's verdict only.
 *
 * [#8309] Drives `buildRuntimeWriteSnapshots`, the gate's OWN baseline/
 * candidate construction, rather than a hand-kept mirror of it. Since #8310
 * declared `object`/`permission`/`book`, most cases ask the REAL
 * `runRuntimeAuthoringRules` instead; this helper remains for builder parity
 * pins and for measuring this block's verdict in isolation from any other
 * rule that may later declare the same types.
 */
function wouldGateAdd(type: string, item: AnyRec, context: RuntimeStackContext = {}): SecurityFinding[] {
  const snapshots = buildRuntimeWriteSnapshots({ type, item, context });
  expect(snapshots, `no snapshot for type '${type}' — is its TYPE_TO_STACK_KEY entry gone?`).not.toBeNull();
  const before = new Set(validateSecurityPosture(snapshots!.baseline).map(fingerprint));
  return validateSecurityPosture(snapshots!.candidate).filter((f) => !before.has(fingerprint(f)));
}

/**
 * Two permission sets that between them grant the detail, plus a book gated on
 * one of them — the ordinary shape, and the miniature of PR #7886's 38-vs-4
 * measurement: any per-write snapshot that drops a sibling collection makes
 * one of the three cross-collection rules invent a finding here.
 */
const TWO_SET_STACK = {
  objects: [
    { name: 'shop_invoice', label: 'Invoice', sharingModel: 'private', fields: { title: { type: 'text', label: 'T' } } },
    {
      name: 'shop_invoice_line',
      label: 'Invoice Line',
      sharingModel: 'controlled_by_parent',
      fields: { invoice: { type: 'master_detail', label: 'Invoice', reference: 'shop_invoice', required: true } },
    },
  ],
  permissions: [
    { name: 'shop_billing', label: 'Billing', objects: { shop_invoice: { allowRead: true, readScope: 'org' } } },
    {
      name: 'shop_clerk',
      label: 'Clerk',
      objects: {
        shop_invoice: { allowRead: true, readScope: 'org' },
        shop_invoice_line: { allowRead: true, allowCreate: true },
      },
    },
  ],
  books: [
    { name: 'billing_guide', label: 'Billing Guide', audience: { permissionSet: 'shop_billing' } },
  ],
};

/** {@link TWO_SET_STACK} as the gate's live-universe context. */
const TWO_SET_CONTEXT: RuntimeStackContext = {
  objects: TWO_SET_STACK.objects,
  permissions: TWO_SET_STACK.permissions,
  books: TWO_SET_STACK.books,
};

describe('validateSecurityPosture at the runtime publish surface (#7576 → #8307 → #8309 → #8310)', () => {
  it('the mirror still matches the real gate (flow)', () => {
    // Non-vacuity for `wouldGateAdd`, and the drift guard the whole file rests
    // on: `flow` IS wired, so the real gate has a verdict to compare against.
    // A snapshot change in `runtime-gate.ts` that this mirror did not follow
    // shows up here rather than as a silently wrong measurement below.
    const brokenFlow = {
      name: 'leave_approval',
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'approve', type: 'approval', config: { approvers: [{ type: 'expression', value: 'record.owner ==' }] } },
      ],
    };
    const objects = [{ name: 'leave_request', fields: { owner: { type: 'text' } } }];
    const real = runRuntimeAuthoringRules({ type: 'flow', item: brokenFlow, context: { objects } });
    expect(real.errors.length, 'the gate must find something, or the comparison is vacuous').toBeGreaterThan(0);
    expect(stackKeyForType('flow')).toBe('flows');
  });

  it('[#8310] seed / permission / book / object all cross — the completed flip, on the whole 14-rule entry', () => {
    // The registration the #7891 programme was for: the
    // `validateSecurityPosture` entry (14 rule ids — `security-role-word` is
    // its own entry now, see below) declares all four mapped types.
    // ⚠️ The count was written as 12 and had already drifted: it missed
    // `security-cbp-ambiguous-relation` (#14747). Re-measured by counting the
    // distinct `rule:` constants this function emits — 13 before
    // `security-fls-unknown-field` (#16108), 14 with it. The number is prose,
    // not an assertion; the pins below are what hold.
    // `permission`/`book` measured ZERO refusals when they crossed (PR
    // #8546); `object` crosses under the #8310 maintainer ruling with the
    // red suites repaired honestly (fixtures author their `sharingModel`).
    expect(ENTRY.surfaces).toEqual(['cli', 'runtime-publish']);
    expect(ENTRY.runtimeTypes).toEqual(['seed', 'permission', 'book', 'object']);
    for (const type of ['seed', 'permission', 'book', 'object']) {
      expect(
        runtimeAuthoringRulesFor(type).map((r) => r.name),
        `'${type}' writes must reach this block at the door`,
      ).toContain('validateSecurityPosture');
      expect(runtimeGatedTypes()).toContain(type);
    }
  });

  it('[#8310] an OWD-less object publish is REFUSED at the real gate — absence is not a decision', () => {
    // The object crossing pin, same shape as the permission/book pins: the
    // maintainer-ruled strictness itself. An object write with no authored
    // `sharingModel` is refused by `security-owd-unset` at the REAL runtime
    // gate — the body `METADATA_CREATE_SEEDS.object` carried before #8308.
    const real = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'new_object', label: 'New Object', fields: {} },
    });
    expect(real.errors.map((f) => f.rule)).toEqual([SECURITY_OWD_UNSET]);
    expect(real.errors[0].severity).toBe('error');
    // [#10064] The wire path keys the collection entry by NAME, not by the
    // gate's private snapshot index (which would have read `objects[0]` here
    // only because the context is empty — with 400 stored objects it would
    // have been `objects[400]`, an index no caller can resolve).
    expect(real.errors[0].path).toBe('objects.new_object.sharingModel');
    expect(real.rulesRun).toContain('validateSecurityPosture');

    // And the same write with the OWD authored is clean — the refusal is
    // about the missing decision, not about object writes as such.
    const clean = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'new_object', label: 'New Object', sharingModel: 'private', fields: {} },
    });
    expect(clean.errors).toEqual([]);
    expect(clean.advisories).toEqual([]);
  });

  it('[ADR-0117 D1] a private object without a readable owner is REFUSED at the real gate; its neighbours are clean', () => {
    const publish = (over: Record<string, unknown>) =>
      runRuntimeAuthoringRules({ type: 'object', item: { name: 'new_object', label: 'New Object', fields: {}, ...over } });
    for (const refused of [
      { ownership: 'business_unit' }, { ownership: 'org' }, { ownership: 'none' }, { managedBy: 'synced' }, { systemFields: false },
    ]) {
      const real = publish({ sharingModel: 'private', ...refused });
      expect(real.errors.map((f) => [f.rule, f.severity, f.path]), JSON.stringify(refused)).toEqual([
        [SECURITY_PRIVATE_NO_READABLE_OWNER, 'error', 'objects.new_object.sharingModel'],
      ]);
    }
    for (const clean of [
      { sharingModel: 'public_read', ownership: 'business_unit' },
      { sharingModel: 'public_read_write', ownership: 'business_unit' },
      { sharingModel: 'private', ownership: 'user' },
      { sharingModel: 'public_read', ownership: 'org' },
      { sharingModel: 'public_read_write', ownership: 'none' },
    ]) {
      const verdict = publish(clean);
      expect(verdict.errors, JSON.stringify(clean)).toEqual([]);
      expect(verdict.rulesRun).toContain('validateSecurityPosture');
    }
  });

  it('[ADR-0117 D1] a save of another object is not charged with a stored object in that shape', () => {
    const stored = { name: 'crm_asset', label: 'Asset', sharingModel: 'private', ownership: 'business_unit', fields: {} };
    const real = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'new_object', label: 'New Object', sharingModel: 'private', fields: {} },
      context: { objects: [stored] },
    });
    expect(real.errors).toEqual([]);
  });

  it('[#8310] the R2-retirement boundary: a SYSTEM object with unset OWD is not refused at this door', () => {
    // The one active-path shape the retired plugin-gate R2 refused that this
    // door does not: a system object (`isSystem` / `sys_*`) with no authored
    // `sharingModel` (R2 refused it beside an explicit external side; that key
    // is itself retired since #23268). Deliberate, not a gap:
    // `security-owd-unset` exempts system objects because their runtime
    // default is PUBLIC (`effectiveSharingModel`, plugin-sharing) — R2's
    // hardcoded private baseline misread that default, so its refusal here
    // was a false positive, which is exactly why the #8310 ruling could
    // retire it as duplicate. A deliberate edit to THIS pin is required to
    // change that boundary.
    const real = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'sys_probe', label: 'Probe', fields: {} },
    });
    expect(real.errors).toEqual([]);
    expect(real.rulesRun).toContain('validateSecurityPosture');
  });

  it("[#8310 → #19370] position / app reach the door — role-word's residue, cleared", () => {
    // ⭐ INVERTED, deliberately, under the #19370 ruling (batch #203 item 3,
    // letter B — maintainer 「203 同意」). What stood here pinned the residue
    // itself: "position / app still reach no rule". The ruling REFUSED the
    // other way out of that state — retiring `allowRuntimeCreate` on the two
    // types would close Studio's own app designer, a shipped tenant
    // capability — and ruled the rules real on every door instead
    // (`docs/NORTH-STAR.md` 〈Priority〉 4, "declared … honoured at runtime"; ADR-0010).
    //
    // So the premise the old pin rested on is gone, not relaxed: the only rule
    // that judges these two collections is `security-role-word`, and it now
    // declares both write types. What this pins in its place is the same shape
    // read the other way round — each type dispatches to exactly that rule,
    // and each maps to a stack key. The mapping half is not decoration: the
    // gate builds NO snapshot for an unmapped type, so a declaration without
    // one finds the rule and refuses nothing, which is the #4449
    // wired-onto-nothing shape wearing this pin's clothes.
    // #28663 — `app` writes also reach the visibility-predicate family (a nav
    // entry's `visible` that does not parse), ahead of this rule in registry
    // order; `position` reaches this rule alone. #35143 — and the advisory
    // `validateAppNavigationPresent` after it.
    const expected: Record<string, string[]> = {
      position: ['validateSecurityRoleWord'],
      app: [
        'validateVisibilityPredicates',
        'validatePredicatePathRefs',
        'validateSecurityRoleWord',
        'validateAppNavigationPresent',
      ],
    };
    for (const type of ['position', 'app']) {
      expect(
        runtimeAuthoringRulesFor(type).map((r) => r.name),
        `'${type}' writes must reach the vocabulary freeze at the door`,
      ).toEqual(expected[type]);
      expect(runtimeGatedTypes()).toContain(type);
    }
    expect(stackKeyForType('position')).toBe('positions');
    expect(stackKeyForType('app')).toBe('apps');
  });

  it('[#8310 → #19370] `security-role-word` crosses WHOLE — one rule id, one side of the wall (#7220)', () => {
    // ⭐ INVERTED, deliberately, under the #19370 ruling. This case pinned
    // CLI-only for exactly the reason the ruling removes: the rule judges six
    // collections (objects, fields, actions, permission sets, positions, apps
    // — plus books), `positions`/`apps` were unmapped, and BOTH types are
    // runtime-creatable — so wiring it for the declared types alone would have
    // built a door refusing a permission set named `role_manager` while a
    // position named `sales_role` walked through.
    //
    // #7220's discipline is unchanged and is what this still measures: ONE
    // rule id, ONE side of the wall. Only the side moved. The entry declares a
    // write type for every stack collection the rule judges, so the subset
    // door the old pin existed to prevent cannot be reached from here in
    // EITHER direction — a NARROWING of `runtimeTypes` fails the dispatch loop
    // below, and a collection ADDED to the rule without a declaration fails
    // the derivation above it (#19370: that second direction used to be a
    // silence this comment claimed it covered).
    expect(ROLE_ENTRY, 'the split entry must exist — role-word may not ride the crossed entry').toBeDefined();
    expect(ROLE_ENTRY.surfaces).toEqual(['cli', 'runtime-publish']);
    expect(ROLE_ENTRY.runtimeTypes).toEqual(['object', 'permission', 'book', 'position', 'app', 'object_extension']);
    // `surfaceReason` is the field for a rule that does NOT cross ("why the
    // runtime gate does not run it"), so a crossed entry carries none — the
    // shape every other `CLI_AND_RUNTIME` entry in the registry has. The old
    // pin asserted its text matched /positions\/apps/; keeping a rewritten
    // reason would have been a stale answer to a question no longer asked.
    expect(ROLE_ENTRY.surfaceReason).toBeUndefined();
    // Whole means whole, from the other side: every collection the rule judges
    // has its write type at the door. ⭐ This is asked against the collections
    // the rule's own SOURCE reads — not against the literal above, which would
    // only compare that literal with itself.
    const judged = stackKeysJudgedByRoleWord();
    // The blindness floor first: a scan that stops matching measures zero and
    // must land HERE, red, rather than making every cross-check below vacuous.
    // ⛔ This list is a statement about the RULE, so a collection genuinely
    // added to or removed from it is a deliberate edit to this line — and to
    // `runtimeTypes`, which is exactly the pairing the next assertion enforces.
    expect(judged).toEqual(['apps', 'books', 'objectExtensions', 'objects', 'permissions', 'positions']);

    // The invariant, with the two sides read from different places: the keys
    // the rule judges, and the keys the registry declaration reaches through
    // `TYPE_TO_STACK_KEY`. A collection added to the rule with no write type
    // declared for it now fails here, naming the collection.
    const declaredStackKeys = (ROLE_ENTRY.runtimeTypes ?? []).map((t) => stackKeyForType(t));
    expect(
      judged.filter((key) => !declaredStackKeys.includes(key)),
      'collection(s) the rule judges that NO declared runtimeType reaches — the #7220 split, ' +
        'in the direction a literal-vs-literal loop could never see',
    ).toEqual([]);

    // And the dispatch really happens for each declared type (the removal
    // direction, which was always covered).
    for (const type of ROLE_ENTRY.runtimeTypes ?? []) {
      expect(
        runtimeAuthoringRulesFor(type).map((r) => r.name),
        `role-word must run for '${type}' writes — anything less is the #7220 split`,
      ).toContain('validateSecurityRoleWord');
      expect(runtimeGatedTypes()).toContain(type);
    }
    // The premise that made the split load-bearing, and that now makes the
    // crossing load-bearing: position/app writes are REAL at this door
    // (`allowRuntimeCreate: true`). The ruling declined to retire that —
    // Studio's app designer is a shipped tenant capability — so the door is
    // where the vocabulary has to be met.
    for (const type of ['position', 'app']) {
      const entry = DEFAULT_METADATA_TYPE_REGISTRY.find((e) => e.type === type);
      expect(entry?.allowRuntimeCreate, `'${type}' is runtime-creatable`).toBe(true);
    }

    // The door side, measured on a type that was ALREADY wired for the other
    // entry: a permission-set write named `role_manager` (nothing else about
    // it trips) was waved through here before #19370 and is refused now. This
    // is the refusal-set change the changeset declares, at the real gate.
    const real = runRuntimeAuthoringRules({
      type: 'permission',
      item: { name: 'role_manager', label: 'Manager', objects: {} },
    });
    expect(real.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(real.errors[0].severity).toBe('error');
    expect(real.rulesRun).toContain('validateSecurityPosture');
    expect(real.rulesRun).toContain('validateSecurityRoleWord');

    // The CLI side, unchanged by the split: both entries run on all three
    // commands, and their findings UNION to exactly what the one function
    // produced before — same rule id, same shape, nothing lost.
    expect(ROLE_ENTRY.commands).toEqual(ENTRY.commands);
    const roleWordy = {
      objects: [{ name: 'sales_role', label: 'Sales Role', sharingModel: 'private', fields: {} }],
      permissions: [{ name: 'role_manager', label: 'Manager', objects: {} }],
    };
    const fromPosture = validateSecurityPosture(roleWordy).map((f) => f.rule);
    const fromRoleWord = validateSecurityRoleWord(roleWordy).map((f) => f.rule);
    expect(fromPosture, 'the crossed entry must no longer carry the vocabulary freeze').not.toContain(SECURITY_ROLE_WORD);
    expect(fromRoleWord).toEqual([SECURITY_ROLE_WORD, SECURITY_ROLE_WORD]); // the object AND the set
    expect(validateSecurityRoleWord(roleWordy).every((f) => f.severity === 'error')).toBe(true);
  });

  // ── #19370: the crossing measured as BEHAVIOUR, not as a `surfaces` field ──
  //
  // The ruling's own acceptance sentence: "Not measured and still owed …
  // whether the rule FIRES on a real write". One refusal case per collection
  // the crossing newly reaches, each through `runRuntimeAuthoringRules` — the
  // gate `evaluateRuntimeAuthoringGate` calls, never a mirror of it — and each
  // paired with a lit control, because a door that refuses everything and a
  // door that works are the same test without one.

  it('[#19370] a POSITION write carrying the reserved word is REFUSED at the real gate', () => {
    // The shape the old pin named as the one that walked through: a position
    // called `sales_role`, minted by Studio / REST `/meta` / an MCP author.
    const refused = runRuntimeAuthoringRules({
      type: 'position',
      item: { name: 'sales_role', label: 'Sales' },
    });
    expect(refused.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(refused.errors[0].severity).toBe('error');
    expect(refused.errors[0].path).toBe('positions[0].name');
    expect(refused.errors[0].where).toBe('position "sales_role"');
    // #4463 D3's 422 envelope: a refusal the author cannot act on is not a
    // gate. The fix-it names the vocabulary ADR-0090 D3 freezes.
    expect(refused.errors[0].message).toContain('reserved word "role"');
    expect(refused.rulesRun).toContain('validateSecurityRoleWord');

    // The LABEL half of the same rule, at the same door — a clean identifier
    // does not buy a role-worded heading through.
    const labelled = runRuntimeAuthoringRules({
      type: 'position',
      item: { name: 'field_ops', label: 'Sales Role' },
    });
    expect(labelled.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(labelled.errors[0].path).toBe('positions[0].label');

    // ⭐ The lit control. Without it this case is indistinguishable from a
    // door that refuses every position write. `rulesRun` is asserted too, so
    // "clean" and "nothing ran" stay distinguishable — the #4449 shape would
    // pass the two lines above it and fail this one.
    const clean = runRuntimeAuthoringRules({
      type: 'position',
      item: { name: 'field_ops', label: 'Field Operations' },
    });
    expect(clean.errors).toEqual([]);
    expect(clean.advisories).toEqual([]);
    expect(clean.rulesRun).toEqual(['validateSecurityRoleWord']);
  });

  it('[#19370] an APP write carrying the reserved word is REFUSED at the real gate', () => {
    // The second collection, and the one the ruling refused to close the other
    // way: `app` stays `allowRuntimeCreate: true` because retiring it would
    // shut Studio's own app designer, so the vocabulary is met at the door.
    const refused = runRuntimeAuthoringRules({
      type: 'app',
      item: { name: 'role_hub', label: 'Hub' },
    });
    expect(refused.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(refused.errors[0].severity).toBe('error');
    expect(refused.errors[0].path).toBe('apps[0].name');
    expect(refused.errors[0].where).toBe('app "role_hub"');
    expect(refused.rulesRun).toContain('validateSecurityRoleWord');

    const labelled = runRuntimeAuthoringRules({
      type: 'app',
      item: { name: 'ops_hub', label: 'Role Hub' },
    });
    expect(labelled.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(labelled.errors[0].path).toBe('apps[0].label');

    // ⭐ The lit control, same job as the position one above.
    // #35143 — the control carries a navigation entry, or it would draw the
    // `app-navigation-empty` advisory.
    const clean = runRuntimeAuthoringRules({
      type: 'app',
      item: {
        name: 'ops_hub',
        label: 'Operations Hub',
        navigation: [{ id: 'nav_home', type: 'url', label: 'Home', url: 'https://example.com' }],
      },
    });
    expect(clean.errors).toEqual([]);
    expect(clean.advisories).toEqual([]);
    // #28663 — the visibility-predicate family runs on an app write too.
    expect(clean.rulesRun).toEqual([
      'validateVisibilityPredicates',
      'validatePredicatePathRefs',
      'validateSecurityRoleWord',
      'validateAppNavigationPresent',
    ]);
  });

  it('[#19370] the two types already at the door gain the freeze too, with their controls', () => {
    // `object`, `permission` and `book` were already gated by
    // `validateSecurityPosture`; what changes for them is that the vocabulary
    // freeze now runs there as well. Refusal + lit control for each, so a
    // narrowing of `runtimeTypes` cannot pass as "nothing to see".
    const cases = [
      { type: 'object', bad: { name: 'sales_role', label: 'Sales', sharingModel: 'private', fields: {} },
        good: { name: 'sales_team', label: 'Sales Team', sharingModel: 'private', fields: {} },
        path: 'objects.sales_role.name' },
      { type: 'permission', bad: { name: 'role_manager', label: 'Manager', objects: {} },
        good: { name: 'billing_manager', label: 'Manager', objects: {} },
        path: 'permissions.role_manager.name' },
      { type: 'book', bad: { name: 'role_guide', label: 'Guide' },
        good: { name: 'billing_guide', label: 'Guide' },
        path: 'books.role_guide.name' },
    ] as const;

    for (const c of cases) {
      const refused = runRuntimeAuthoringRules({ type: c.type, item: c.bad });
      expect(
        refused.errors.map((f) => f.rule),
        `a ${c.type} write named for the reserved word must be refused`,
      ).toContain(SECURITY_ROLE_WORD);
      // [#10064] These three ARE context collections, so the wire path
      // name-keys the finding: an index into the gate's private snapshot is
      // an offset no caller can resolve. `positions`/`apps` are not context
      // collections, which is why their paths above stay positional — a
      // write's own collection holds exactly one member, its own item.
      expect(refused.errors.find((f) => f.rule === SECURITY_ROLE_WORD)!.path).toBe(c.path);
      expect(refused.rulesRun).toContain('validateSecurityRoleWord');

      const clean = runRuntimeAuthoringRules({ type: c.type, item: c.good });
      expect(clean.errors, `${c.type}: the lit control must pass`).toEqual([]);
      expect(clean.rulesRun).toContain('validateSecurityRoleWord');
    }
  });

  it('[#31998] an OBJECT_EXTENSION write carrying the reserved word is REFUSED at the real gate', () => {
    // The door the CLI fix would otherwise split from: Studio's add-field on a
    // `.custom` pair and the `/meta` doors publish an `object_extension` item
    // (`allowRuntimeCreate: true`), and before this crossing no rule ran on it.
    const entry = DEFAULT_METADATA_TYPE_REGISTRY.find((e) => e.type === 'object_extension');
    expect(entry?.allowRuntimeCreate, "'object_extension' is runtime-creatable").toBe(true);
    expect(stackKeyForType('object_extension')).toBe('objectExtensions');
    // [#33217] The validation-rule artifact checks (regex, JSON schema) cross on it too.
    expect(runtimeAuthoringRulesFor('object_extension').map((r) => r.name))
      .toEqual(['validateStackExpressions', 'validateTransferCascades', 'validateDatasetRecordModeMeasures', 'validateReferenceIntegrity', 'validateSummaryReadableColumns', 'lintFieldReferenceShapes', 'lintOptionColors', 'lintDuplicateFieldLabels', 'validateSecurityRoleWord', 'validateRuleCompilability', 'validateRuleSchemaFormats', 'validateValidationRuleOptionLabels']);

    const roleSelect = { type: 'select', label: 'Group Function', options: [{ value: 'l1', label: 'Tier 1' }] };
    const refused = runRuntimeAuthoringRules({
      type: 'object_extension',
      item: { extend: 'sd_agent', fields: { role: roleSelect } },
      context: { objects: [{ name: 'sd_agent', label: 'Agent', sharingModel: 'private', fields: { tier: { type: 'text' } } }] },
    });
    expect(refused.errors.map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);
    expect(refused.errors[0].severity).toBe('error');
    // Not a context collection, and an extension carries no `name`: the
    // written item is the sole member of its collection, so the path stays
    // positional and names it.
    expect(refused.errors[0].path).toBe('objectExtensions[0].fields.role.name');
    expect(refused.errors[0].where).toBe('field "sd_agent.role"');
    expect(refused.rulesRun).toEqual(['validateStackExpressions', 'validateTransferCascades', 'validateDatasetRecordModeMeasures', 'validateReferenceIntegrity', 'validateSummaryReadableColumns', 'lintFieldReferenceShapes', 'lintOptionColors', 'lintDuplicateFieldLabels', 'validateSecurityRoleWord', 'validateRuleCompilability', 'validateRuleSchemaFormats', 'validateValidationRuleOptionLabels']);

    // The two labels the entry serves, at the same door.
    const labelled = runRuntimeAuthoringRules({
      type: 'object_extension',
      item: { extend: 'sd_agent', label: 'Agent Roles', fieldPatches: { tier: { label: 'Role Tier' } } },
    });
    expect(labelled.errors.map((f) => f.path)).toEqual([
      'objectExtensions[0].label',
      'objectExtensions[0].fieldPatches.tier.label',
    ]);

    // ⭐ The lit control: a door that refuses every extension write would pass
    // everything above.
    const clean = runRuntimeAuthoringRules({
      type: 'object_extension',
      item: { extend: 'sd_agent', label: 'Agent', fields: { group_function: { ...roleSelect } } },
    });
    expect(clean.errors).toEqual([]);
    expect(clean.advisories).toEqual([]);
    expect(clean.rulesRun).toEqual(['validateStackExpressions', 'validateTransferCascades', 'validateDatasetRecordModeMeasures', 'validateReferenceIntegrity', 'validateSummaryReadableColumns', 'lintFieldReferenceShapes', 'lintOptionColors', 'lintDuplicateFieldLabels', 'validateSecurityRoleWord', 'validateRuleCompilability', 'validateRuleSchemaFormats', 'validateValidationRuleOptionLabels']);

    // Not a context row: the baseline carries no `objectExtensions`, and the
    // candidate holds exactly the written item.
    const snapshots = buildRuntimeWriteSnapshots({ type: 'object_extension', item: { extend: 'sd_agent' } })!;
    expect(snapshots.baseline).not.toHaveProperty('objectExtensions');
    expect(snapshots.candidate.objectExtensions).toEqual([{ extend: 'sd_agent' }]);
  });

  it('[#19370] `positions` / `apps` are written-into keys, not context collections', () => {
    // The half of the road note that was NOT taken, pinned so it is a decision
    // rather than an omission. The rule crossed by MAPPING the two types; it
    // did not need them carried in `RuntimeStackContext`, because it resolves
    // no references — it judges each identifier and label on its own, so the
    // universe a position write needs is the written position.
    //
    // Consequences, both asserted: the baseline carries no `positions` key at
    // all (adding one would cost the publish door an indexed `sys_metadata`
    // read per write for a collection whose findings cancel in the
    // differential anyway), and the candidate holds exactly the written item,
    // which is what makes `positions[0]` unambiguous above.
    const snapshots = buildRuntimeWriteSnapshots({ type: 'position', item: { name: 'sales_role' } })!;
    expect(snapshots, 'the mapping must yield a snapshot — without one the gate refuses nothing').not.toBeNull();
    expect(snapshots.baseline).not.toHaveProperty('positions');
    expect(snapshots.candidate.positions).toEqual([{ name: 'sales_role' }]);

    const appSnapshots = buildRuntimeWriteSnapshots({ type: 'app', item: { name: 'role_hub' } })!;
    expect(appSnapshots.baseline).not.toHaveProperty('apps');
    expect(appSnapshots.candidate.apps).toEqual([{ name: 'role_hub' }]);
  });

  it('[#8309] the stack-key wiring the flip stands on', () => {
    // Landed AHEAD of the registration (#8309), the same order `seed` arrived
    // in (#7576 → #8307) — which is what kept #8310 a registry data edit.
    expect(stackKeyForType('permission')).toBe('permissions');
    expect(stackKeyForType('book')).toBe('books');
    expect(stackKeyForType('object')).toBe('objects');
    expect(stackKeyForType('seed')).toBe('data');
  });

  it('the builder mirror agrees with the real gate on the object refusal — parity, not duplication', () => {
    // `wouldGateAdd` (the gate's OWN snapshot builder, this block in
    // isolation) and the real gate must attribute the same finding to the
    // same OWD-less write, now that `object` is declared and both are
    // askable.
    const added = wouldGateAdd('object', { name: 'new_object', label: 'New Object', fields: {} });
    expect(added.map((f) => f.rule)).toEqual([SECURITY_OWD_UNSET]);
    const real = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'new_object', label: 'New Object', fields: {} },
    });
    expect(real.errors.map((f) => f.rule)).toEqual(added.map((f) => f.rule));
  });

  it('[#8308] the REAL create seed is clean at the real gate — blocker A repaired, still holding', () => {
    // The platform's own minimal create body AUTHORS its OWD
    // (`sharingModel: 'private'` — the measured runtime default, ADR-0090 D1 /
    // `effectiveSharingModel` in plugin-sharing), so the gate this card
    // registered for `object` refuses nothing on the platform's own create
    // path — the fallout that was 26 refusals across 8 suite files before
    // #8308 is measured ZERO. Consumed from the seed registry, not
    // re-spelled, so a seed regression re-opens THIS pin rather than passing
    // silently.
    const seed = getMetadataCreateSeed('object') as AnyRec;
    expect(seed.sharingModel).toBe('private');
    const real = runRuntimeAuthoringRules({ type: 'object', item: seed });
    expect(real.errors).toEqual([]);
    expect(real.rulesRun).toContain('validateSecurityPosture');
  });

  it('a clean object write is not blamed for the context\'s pre-existing defects', () => {
    // The differential's D4 promise, now live at the real gate: a clean
    // object write against a universe that ALREADY carries an OWD-less
    // object must not inherit that finding — it fires identically in both
    // passes and cancels. Without this, one legacy row would block every
    // future publish.
    const legacyContext = [{ name: 'legacy_thing', label: 'Legacy', fields: {} }]; // no sharingModel
    const real = runRuntimeAuthoringRules({
      type: 'object',
      item: { name: 'new_object', label: 'New Object', sharingModel: 'private', fields: {} },
      context: { objects: legacyContext },
    });
    expect(real.errors).toEqual([]);
    expect(real.advisories).toEqual([]);
  });

  it('[#8309→#8310] a permission-set write AGREES with the whole-stack verdict at the real gate', () => {
    // Whole stack: `shop_clerk` grants the detail and the book's audience
    // resolves, so the three cross-collection rules find nothing.
    expect(
      validateSecurityPosture(TWO_SET_STACK).filter((f) => f.rule === SECURITY_MASTER_DETAIL_UNGRANTED),
    ).toEqual([]);

    // The pre-#8309 defect, kept executable as the in-tree reverse
    // verification (predicted direction: MORE findings than whole-stack, not
    // fewer): a context carrying objects only — exactly what the gate used to
    // build — cannot see `shop_clerk`, so the detail reads as ungranted by
    // anyone. This is PR #7886's 38-vs-4 mechanism in miniature; deleting the
    // snapshot enrichment makes the agreement pins below fail INTO this shape.
    // Now measured through the REAL gate (the type is declared), where the
    // warning-tier phantom surfaces as a non-blocking advisory.
    const phantoms = runRuntimeAuthoringRules({
      type: 'permission',
      item: TWO_SET_STACK.permissions[0],
      context: { objects: TWO_SET_STACK.objects },
    });
    expect(phantoms.advisories.map((f) => f.rule)).toEqual([SECURITY_MASTER_DETAIL_UNGRANTED]);
    expect(phantoms.advisories[0].severity).toBe('warning');
    expect(phantoms.advisories[0].where).toBe('object "shop_invoice_line"');
    expect(phantoms.errors).toEqual([]);

    // #8309's acceptance, upgraded to #8310's production path: the same write
    // against the FULL context — the snapshot the gate now builds — adds
    // nothing, agreeing with the whole-stack run. Both directions: the set
    // that does not grant the detail, and the one that does.
    for (const item of TWO_SET_STACK.permissions) {
      const real = runRuntimeAuthoringRules({ type: 'permission', item, context: TWO_SET_CONTEXT });
      expect(real.errors).toEqual([]);
      expect(real.advisories).toEqual([]);
      expect(real.rulesRun).toContain('validateSecurityPosture');
    }
  });

  it('[#8309→#8310] a permission-set UPDATE replaces its stored self — no duplicate-name double set', () => {
    // Replace-not-erase at the real gate: re-publishing `shop_clerk` unchanged
    // must judge a universe with ONE `shop_clerk`, not two, and attribute
    // nothing to the write.
    const real = runRuntimeAuthoringRules({
      type: 'permission',
      item: { ...TWO_SET_STACK.permissions[1] },
      context: TWO_SET_CONTEXT,
    });
    expect(real.errors).toEqual([]);
    expect(real.advisories).toEqual([]);
  });

  it('[#8309→#8310] a book write resolves its audience against the live permission sets', () => {
    // The third cross-collection rule, at the real gate. Against the full
    // context the audience resolves and the write is clean — agreeing with
    // the whole-stack run.
    const book = { name: 'clerk_handbook', label: 'Clerk Handbook', audience: { permissionSet: 'shop_clerk' } };
    const clean = runRuntimeAuthoringRules({ type: 'book', item: book, context: TWO_SET_CONTEXT });
    expect(clean.errors).toEqual([]);
    expect(clean.advisories).toEqual([]);

    // A genuinely dangling audience is still caught — enrichment kills the
    // phantom, not the rule. Warning-tier, so it advises rather than refuses
    // (#4463 P1: only `error` findings block).
    const dangling = { name: 'ghost_guide', label: 'Ghost Guide', audience: { permissionSet: 'no_such_set' } };
    const caught = runRuntimeAuthoringRules({ type: 'book', item: dangling, context: TWO_SET_CONTEXT });
    expect(caught.advisories.map((f) => f.rule)).toEqual([SECURITY_BOOK_AUDIENCE_UNKNOWN_SET]);
    expect(caught.advisories[0].severity).toBe('warning');
    expect(caught.errors).toEqual([]);

    // And the pre-#8309 shape for books, kept as the reverse-verification
    // twin: with no `permissions` in the context every `{ permissionSet }`
    // audience read as unknown, so a CLEAN book write drew the same warning.
    const phantoms = runRuntimeAuthoringRules({
      type: 'book',
      item: book,
      context: { objects: TWO_SET_STACK.objects },
    });
    expect(phantoms.advisories.map((f) => f.rule)).toEqual([SECURITY_BOOK_AUDIENCE_UNKNOWN_SET]);
  });

  it('[#8307] the ADR-0091 seed pair is REFUSED at the real runtime gate, on the corrected `data` stack key', () => {
    // The correction itself: the metadata TYPE is `seed`, the stack KEY is
    // `data`. `seeds` was the spelling before #7576, and the block reads
    // `stack.data` — so the gate would have judged an empty collection.
    expect(stackKeyForType('seed')).toBe('data');

    const expiredGrant = {
      object: 'sys_user_position',
      records: [{ user_id: 'u1', position: 'field_ops', valid_until: '2020-01-01T00:00:00Z' }],
    };
    const real = runRuntimeAuthoringRules({ type: 'seed', item: expiredGrant });
    expect(real.errors.map((f) => f.rule)).toEqual([SECURITY_GRANT_EXPIRED_AT_AUTHORING]);
    expect(real.errors[0].severity).toBe('error');
    expect(real.rulesRun).toContain('validateSecurityPosture');
    // The mirror this file used before the crossing must still agree with the
    // real gate now that both are askable.
    expect(wouldGateAdd('seed', expiredGrant).map((f) => f.rule)).toEqual(
      real.errors.map((f) => f.rule),
    );

    const undocumentedDelegation = {
      // sys_user_position — the ONLY table the D3 rule covers since #9730
      // retired `delegated_from` from sys_user_permission_set.
      object: 'sys_user_position',
      records: [{ user_id: 'u1', position: 'billing_approver', delegated_from: 'u2' }],
    };
    const delegatedReal = runRuntimeAuthoringRules({ type: 'seed', item: undocumentedDelegation });
    expect(delegatedReal.errors.map((f) => f.rule)).toEqual([SECURITY_DELEGATION_MISSING_REASON]);
    expect(delegatedReal.errors[0].severity).toBe('error');

    // [#9730] The retired half, pinned at the same real gate: a
    // sys_user_permission_set seed carrying the retired `delegated_from` key
    // draws NO D3 finding — the column does not exist on that table any more,
    // and the lint no longer implies it does. (The stale key itself is refused
    // downstream by the engine's schema preflight as an undeclared field.)
    const retiredKeyOnPermissionSet = {
      object: 'sys_user_permission_set',
      records: [{ user_id: 'u1', permission_set: 'billing', delegated_from: 'u2' }],
    };
    const retiredReal = runRuntimeAuthoringRules({ type: 'seed', item: retiredKeyOnPermissionSet });
    expect(retiredReal.errors).toEqual([]);
    expect(retiredReal.advisories).toEqual([]);

    // The pre-#7576 spelling, shown to be the inert state it was: the seed
    // lands on a key no rule reads, and the gate reports a clean write.
    const onTheOldKey = validateSecurityPosture({ objects: [], seeds: [expiredGrant] });
    expect(onTheOldKey, 'a seed on `seeds` reaches no rule — that was the defect').toEqual([]);
  });

  it('[#8307] a clean seed write is REALLY clean at the real gate — the trip-free floor', () => {
    // The positive control for the crossing: an authored grant/delegation row
    // that satisfies both ADR-0091 checks earns zero errors and zero
    // advisories at the real door — the crossing refuses defects, not seed
    // writes as such.
    const cleanGrant = {
      object: 'sys_user_position',
      records: [{ user_id: 'u1', position: 'field_ops', valid_until: '2099-01-01T00:00:00Z' }],
    };
    const cleanDelegation = {
      // sys_user_position: the one table delegation rows live on since #9730.
      object: 'sys_user_position',
      records: [{ user_id: 'u1', position: 'field_ops', delegated_from: 'u2', valid_until: '2099-01-01T00:00:00Z', reason: 'vacation stand-in' }],
    };
    for (const item of [cleanGrant, cleanDelegation]) {
      const real = runRuntimeAuthoringRules({ type: 'seed', item });
      expect(real.errors).toEqual([]);
      expect(real.advisories).toEqual([]);
    }
  });

  it('[#8307] a seed write leaks NO finding from the other rule ids this ONE entry also carries', () => {
    // The claim the registry comment makes: declaring several types on the
    // WHOLE entry (not a per-rule-id split) is safe because the gate's
    // baseline/candidate differential holds every sibling collection
    // identical across both passes for a `seed` write — so any finding this
    // function derives from `stack.objects` fires (if at all) IDENTICALLY in
    // both passes and cancels in the diff. Proven against a context object
    // that WOULD trip `security-owd-unset` over the whole stack (and the
    // vocabulary freeze in its own function) if the isolation failed.
    const trippyContext = [
      { name: 'sales_role', label: 'Sales Role', fields: {} }, // no sharingModel + reserved word
    ];
    const cleanGrant = {
      object: 'sys_user_position',
      records: [{ user_id: 'u1', position: 'field_ops', valid_until: '2099-01-01T00:00:00Z' }],
    };
    // Sanity: the context alone really would trip both rule sources over the
    // whole stack, or this test would be vacuous. (`security-role-word` lives
    // in its own function since #8310 — same file, same rule id.)
    expect(validateSecurityPosture({ objects: trippyContext }).map((f) => f.rule)).toEqual([SECURITY_OWD_UNSET]);
    expect(validateSecurityRoleWord({ objects: trippyContext }).map((f) => f.rule)).toEqual([SECURITY_ROLE_WORD]);

    const real = runRuntimeAuthoringRules({ type: 'seed', item: cleanGrant, context: { objects: trippyContext } });
    expect(real.errors, 'the pre-existing object-body defects must NOT be attributed to this seed write').toEqual([]);
    expect(real.advisories).toEqual([]);
  });

  it('the rules that judge one document stay self-contained across types', () => {
    // The measured division the programme rests on: the object-body rules and
    // the two seed rules are self-contained, and the three cross-collection
    // rules judge against a snapshot the gate now carries. A seed write
    // reaches no permission-set rule and vice versa.
    expect(wouldGateAdd('seed', { object: 'crm_account', records: [{ name: 'a' }] })).toEqual([]);
    expect(
      wouldGateAdd('object', {
        name: 'shop_line',
        label: 'Line',
        sharingModel: 'controlled_by_parent',
        fields: { note: { type: 'text', label: 'N' } },
      }).map((f) => `${f.rule}/${f.severity}`),
      'controlled_by_parent with no relation is judged from the object body alone',
    ).toEqual(['security-controlled-by-parent-no-relation/error']);
  });
});
