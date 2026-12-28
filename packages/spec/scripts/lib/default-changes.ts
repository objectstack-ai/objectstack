// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Declared changes to the DEFAULT VALUE of an already-authorable key (#4666).
 *
 * ## What this table is for
 *
 * `authorable-defaults/` records what an author gets when they omit each key.
 * Moving one of those values silently changes the behaviour of metadata that is
 * ALREADY DEPLOYED — the author wrote nothing, so there is nothing to reject
 * and nothing to warn about. `check:authorable-surface` therefore refuses any
 * such move until it is declared here, by its exact `${defKey}:${name}` and its
 * exact before/after fingerprints.
 *
 * This is the "acknowledged change" exit, and it is deliberately NOT a bare
 * allowlist. Every field is re-derived on every run from something the entry's
 * author does not control (see `authoriseDefaultChanges` in
 * `authorable-defaults.ts` for the four properties in full):
 *
 *   - `from` must equal the baseline fingerprint — read out of git at the merge
 *     base with origin/main, which the commit under test cannot rewrite;
 *   - `to` must equal what the build EMITS. The moment the default moves again,
 *     or is reverted, this entry stops matching and the gate goes red naming
 *     it. An entry cannot outlive the fact it describes;
 *   - only entries at a major the BASELINE has not rolled past authorise
 *     anything — the baseline's own major up to this build's
 *     (`authorisingMajors`). Older majors' rows are the historical record;
 *   - `reason` is printed in full by every build that consumes the entry, so an
 *     acknowledged default flip announces itself in the log rather than passing
 *     in silence (#4690: a gate that quietly exits 0 is worse than no gate).
 *
 * ## What belongs here, and what does not
 *
 *   - **Belongs**: the default of a key that already existed moved, gained a
 *     value where it had none, or lost one.
 *   - **Does not**: a NEW key that ships with a default (no deployed document
 *     could have omitted a key that did not exist — the authorable-surface
 *     ratchet records the addition); a tightened or loosened CONSTRAINT
 *     (`.min()` / `.max()`), which is deliberately outside this ratchet because
 *     it REJECTS the offending document loudly — maintainer ruling on #4666,
 *     direction B; a retirement (`retiredKey()`), which goes through
 *     RETIRED_KEYS_BY_MAJOR.
 *
 * ## Writing an entry
 *
 * The gate prints a copy-pasteable block naming the exact key and both
 * fingerprints. Fill in `reason` with what changes for a consumer who was
 * relying on the OLD value and what they should write to keep it — that
 * sentence is the entire human record of a change no error message will ever
 * carry, and it is what a build prints when it accepts the flip.
 *
 * A default change that also warrants a migration TODO should get one: add a
 * `semantic` entry to the major's step in `src/migrations/registry.ts` so it
 * reaches `spec-changes.json`, the generated upgrade guide and
 * `os migrate meta`. This table records that the change was DECLARED; the
 * migration chain is the prescription a consumer follows.
 */

import type { DeclaredDefaultChange } from './authorable-defaults.js';

/** Shared by the switches of #45858 and #46035: declared as on while unset, in the published schema alone. */
const SWITCH_ON_WHILE_UNSET_REASON =
  'No behaviour and no parsed value changes. The renderers have always read this switch as on when it '
  + 'is not set, and the key\'s description said so; now the published schema says it too '
  + '(`.meta({ default: true })`, #45858), so Studio draws the unset switch on. A parse still writes '
  + 'nothing: the key stays unset in what is stored and published. There is nothing to write to keep the '
  + 'old behaviour; write `false` to turn it off, as before.';

/**
 * Shared by the three seed-mode rows below (#30081): the dataset default, the
 * loader configuration's fallback that now IS that default, and the request's
 * parsed default `config` that carries it.
 */
const SEED_MODE_CREATE_ONLY_REASON =
  'A RULED default change (ruling 6631016988 on #30081, option A, after a production measurement): a '
  + 'seed is create-only by default. A load inserts the records whose row is missing and leaves every '
  + 'existing row as it is, so a replay — every single-tenant boot, a package install or upgrade, a '
  + 'publish of a `seed` item — no longer writes a seeded value back over a customer\'s edit. Measured '
  + 'before the change on `os start`, `os serve`, a boot-artifact upgrade and an `os package install` '
  + 'upgrade: each put an edited seeded row back to the shipped value, silently. What moves for a '
  + 'consumer: a dataset that omits `mode` parses to `ignore` where it parsed to `upsert`, so a replay '
  + 'no longer refreshes rows that already exist — a changed seed value reaches only a row the load '
  + 'creates. To keep refreshing a dataset (reference data the package keeps current), write '
  + '`mode: \'upsert\'`, and exempt the columns the customer or a job owns with '
  + '`columns: { FIELD: { applyOn: \'create\' } }`. A package BUILT before this change carries a written `mode: "upsert"` in its compiled '
  + 'artifact (`os build` stores the parsed seed), which the loader cannot tell from an authored one, '
  + 'so it keeps replaying with upsert until it is rebuilt; nothing converts it. An install-local '
  + 'package (`os package install`) keeps the body it was installed with in its install ledger, and its '
  + 'sample-data reseed replays that body in its stored mode, so an entry installed from such an '
  + 'artifact keeps writing the shipped values back on every reseed until the rebuilt artifact is '
  + 're-installed: a rebuild alone changes nothing for it. The ledger\'s other replays never overwrite: '
  + 'the boot rehydrate seeds nothing, the heal seeds only when every seeded object is empty, and the '
  + 'per-organization replay runs only for a new organization. A stored `seed` metadata item with no '
  + '`mode` is not rewritten either: its next publish parses it to `ignore`, so that publish inserts '
  + 'only the rows it is missing where it used to write its values back over existing rows, with no '
  + 'signal. D3 entry: `seed-mode-default-create-only`.';

/**
 * Declared default changes, keyed by the protocol major that shipped them.
 *
 * The table landed EMPTY at major 17 — that emptiness was the ratchet's own
 * proof that every default in the tree matched its recorded fingerprint. The
 * first entry written (#6361) is worth noting for what kind of change opened
 * the account: not a behaviour flip, but the removal of a default that had
 * never once been applied.
 *
 * The `runAutomations` pair (#6704) is the same family seen from the other
 * side, and the two read best together: where #6361 deleted a fiction, this one
 * REPLACES a fiction with the fact. Both are declarations that no request path
 * ever executed; neither moves a byte on the wire. A ratchet row whose `reason`
 * says "nothing deployed changes behaviour" is therefore not a smell here — for
 * an HTTP request schema nothing parses, it is the expected shape, and the
 * consumer who IS affected is the one outside this repo who parses the
 * published JSON Schema himself.
 */
/**
 * Shared by the two `runAutomations` rows below — `CreateImportJobRequestSchema`
 * IS `ImportRequestSchema`, so one edit moves two published defaults and the two
 * rows would otherwise be a copy-paste pair that can drift apart.
 */
const IMPORT_RUN_AUTOMATIONS_REASON =
  'The declared default was WRONG about the shipped server, and this row corrects the '
  + 'declaration rather than the behaviour. `POST /api/v1/data/:object/import` (and its '
  + 'async twin `.../import/jobs`) decides in `packages/rest/src/import-prepare.ts` with '
  + '`body?.runAutomations !== false` — an OMITTED flag has run automations since #2922, '
  + 'because automations always ran on import historically (the engine ignored the flag '
  + 'entirely before then) and because the platform convention is to fire triggers on '
  + 'import (Salesforce does). The schema said the opposite, in both machine-readable and '
  + 'human-readable form: `.default(false)` shipped in `@objectstack/spec`\'s JSON Schema, '
  + 'and the `describe` prose ("off by default for bulk") rendered into the published '
  + 'reference tables for BOTH defs. '
  + 'Nothing in this repo reconciled the two, because no request path parses an import '
  + 'body through this schema — the route reads the raw body, and the only reference to '
  + '`CreateImportJobRequestSchema` is the declarative `ImportJobApiContracts` catalog '
  + 'entry, which is a declaration and not a parse. So NO deployed caller changes '
  + 'behaviour here: a request that omitted the key ran automations before and runs them '
  + 'after. '
  + 'The consumer who WAS affected — and who is the reason this is a correction and not a '
  + 'cosmetic edit — lives outside this repo: a client or SDK that parses its request '
  + 'through the published schema materialised `runAutomations: false` from the declared '
  + 'default and SENT it explicitly, and the server honoured that. Identical request '
  + 'bodies therefore produced opposite behaviour depending on whether the caller '
  + 'validated before sending, with the validating caller silently losing its triggers. '
  + 'To keep automations OFF, write it — `runAutomations: false` — which was always the '
  + 'only spelling the server actually read. To keep what the server actually did for '
  + 'you, change nothing. Reading a materialised `ImportRequestParsed.runAutomations` now '
  + 'yields `true` where it yielded `false`; the value it yields is now the value the '
  + 'server would have applied anyway. Maintainer ruling 2026-08-09 (#6704, disposition '
  + 'A: the spec follows the runtime).';

const AUTONUMBER_FORMAT_DEFAULT_REASON =
  'A format-less `autonumber` field never had ONE rendering to rely on, so this row '
  + 'declares an answer where the contract previously declared none — it does not '
  + 'replace a default anyone could read off the schema. What the two generators did '
  + 'instead, each with its own hand-written fallback, disagreed: `driver-sql` '
  + "substituted `'{0000}'` and issued `0001`, `0002`, …, while the ObjectQL engine's "
  + 'in-memory fallback path (taken whenever a driver does not advertise '
  + '`supports.autonumber`) parsed the empty string and rendered a bare `1`, `2`, …. '
  + 'One metadata document therefore minted differently-shaped numbers depending on '
  + 'which driver served it. The counter VALUE always agreed on both sides — #6468 '
  + 'pinned that — so what forked was width alone. '
  + 'The maintainer ruling (2026-08-08, #6555, route 3) fixes the default at `{0000}` '
  + 'and moves it into the contract: `DEFAULT_AUTONUMBER_FORMAT` and '
  + '`resolveAutonumberFormat` in `@objectstack/spec/data` are the one place it is '
  + 'written down, and both generators will read it instead of substituting their own. '
  + '`{0000}` was chosen because it is the shape SQL deployments have already stored: '
  + 'choosing it keeps stored driver-sql data undisturbed; engine-fallback deployments '
  + 'flip from bare 1 to 0001 for newly issued numbers. Counter continuity itself is '
  + 'unaffected (#6468 pinned it). '
  + 'To keep the bare counter a memory-driver deployment was issuing, write a format '
  + "with no sequence slot — `autonumberFormat: ''` is NOT that spelling, since an "
  + "empty string resolves to the default too (`driver-sql`'s long-standing truthiness "
  + 'rule); a slot-less literal format such as `PRE-` renders `PRE-1`. To keep the '
  + '`0001` shape SQL already gives you, change nothing. '
  + 'This is a JSON-Schema annotation, NOT a Zod `.default()`: `autonumberFormat` is '
  + 'flat on `FieldSchema` and shared by every field type, so a parse-time default '
  + "would materialise `'{0000}'` on every `text`, `number` and `lookup` field parsed "
  + 'anywhere. Parse output is unchanged for every type, `autonumber` included — a '
  + 'consumer reading `FieldParsed.autonumberFormat` still sees `undefined` when the '
  + 'author omitted it, and asks `resolveAutonumberFormat` what that means.';

/**
 * Shared by the THREE platform-side `enableOnInstall` rows below. One edit to
 * `PackageInstallRequestSchema` and one to `InstallPackageRequestSchema` move
 * three published defaults, because the second schema is re-exported through
 * `src/api/protocol.zod.ts` and therefore publishes under TWO def keys
 * (`kernel/InstallPackageRequest` and `api/InstallPackageRequest`, byte-identical
 * but for the `$id`) — the `CreateImportJobRequest` / `ImportRequest` shape
 * above. The ratchet names keys, not schemas, so dropping any row leaves that
 * def's default unauthorised and the gate red.
 */
const ENABLE_ON_INSTALL_PRESERVE_REASON =
  'The declared default was WRONG about the shipped runtime, and this row corrects the '
  + 'declaration rather than the behaviour — the `api/ImportRequest:runAutomations` shape, '
  + 'spec follows runtime. `POST /api/v1/packages` was ruled onto three states in maintainer '
  + 'batch #157 item 5 letter C — 「缺省 = 保持，有旗 = 设置」 — and implements them in '
  + '`packages/runtime/src/domains/packages.ts`: `enableOnInstall: true` calls `enablePackage`, '
  + '`false` calls `disablePackage`, and an ABSENT key makes NO lifecycle call at all, so the '
  + "row keeps whatever state it already had. A FRESH id has no state to keep and lands enabled "
  + "— that is the registry's own new-row value, not a default this schema applies. The schema "
  + 'said something else, in both machine-readable and human-readable form: `.default(true)` '
  + "shipped in `@objectstack/spec`'s JSON Schema for all three defs, and the `describe` prose "
  + 'rendered into the published reference tables. '
  + 'NO deployed server behaviour moves here: nothing parses an install body through these '
  + 'schemas on the serving path — the door reads the raw body, and `PackageApiContracts` is a '
  + 'declarative catalog entry rather than a parse — so a request that omitted the key '
  + "preserved the row's state before this change and preserves it after. "
  + 'The consumer who WAS affected, and who is the reason this is a correction rather than a '
  + 'cosmetic edit, lives outside this repo: a client or SDK that validates its request through '
  + 'the published schema materialised `enableOnInstall: true` from the declared default and '
  + 'SENT it explicitly. Under letter C an explicit `true` is a FORCE-ENABLE, so that caller '
  + 'silently re-enables a package an operator deliberately disabled — on every upgrade — while '
  + 'a non-validating caller sending the identical body preserves the disable. Identical request '
  + 'bodies, opposite behaviour, decided by whether the caller validated before sending. '
  + 'To keep an unconditional enable on every install, WRITE it — `enableOnInstall: true` — '
  + 'which is the only spelling the door has ever read as "enable". To get "leave this '
  + "package's lifecycle state where it is\", omit the key, which is now what the published "
  + 'schema says absence means. `enableOnInstall: false` is unchanged in every respect. '
  + 'Reading a materialised `PackageInstallRequestParsed.enableOnInstall` (or the '
  + '`InstallPackageRequestParsed` copy) now yields `boolean | undefined` where it yielded '
  + '`boolean`; `undefined` is the third state, and it is the one the door acts on. '
  + 'No `semantic` migration entry accompanies this: these are REQUEST bodies, not stored '
  + 'metadata — no `sys_metadata` document carries the key, so `os migrate meta` has nothing to '
  + 'rewrite, the same reading as the two request-schema rows above. Maintainer ruling batch '
  + '#210 item 4 letter A, 2026-09-22, which explicitly refused the other direction (runtime '
  + 'back to default-on) because it re-enables a disabled package on re-install.';

const MARKETPLACE_ENABLE_ON_INSTALL_REASON =
  'The 缺省 cell moved on all three `enableOnInstall` declarations together, and this is the '
  + 'third — the one that is NOT the platform install door\'s key. This request names a '
  + 'marketplace LISTING and its door is the control plane\'s '
  + '`POST /api/v1/marketplace/install`, which resolves the artefact and validates the licence '
  + 'before mapping what it holds into a platform install; so this key is what a caller asks '
  + 'the MARKETPLACE to request on its behalf, one translation upstream of the door key. It is '
  + 'held to the same three states by the consistency pin in '
  + '`src/api/package-install-one-authority.test.ts`, whose matrix is one row per state across '
  + 'all three declarations: `true` asks the channel to enable, `false` asks it not to, and '
  + 'ABSENT asks it to leave the package\'s lifecycle state alone (a fresh install lands '
  + 'enabled). Keeping `.default(true)` here alone would have re-materialised, for the '
  + 'marketplace channel, exactly the value the platform door stopped applying — and done it '
  + 'inside a control-plane contract no PR in this repo can see the other end of, which is the '
  + 'worst place for a caller-invented value to live. '
  + 'Nothing in this repo changes behaviour: a runtime mounts `/api/v1/marketplace/*` only as a '
  + 'read-only proxy to the configured control plane (`MarketplaceProxyPlugin`), so no install '
  + 'body is parsed through this schema here at all. The consumer affected is the control-plane '
  + 'caller who validates through the published schema: to keep asking the channel for an '
  + 'unconditional enable, write `enableOnInstall: true`; to leave the package\'s state alone, '
  + 'omit the key; `false` is unchanged. Reading '
  + '`MarketplaceInstallRequestParsed.enableOnInstall` now yields `boolean | undefined` where it '
  + 'yielded `boolean`. ⛔ This is a matrix that moved, NOT a fold — the two requests remain '
  + 'separately owned on separate release cadences, and the pin still asserts that neither can '
  + 'be sent where the other is expected. Maintainer ruling batch #210 item 4 letter A, '
  + '2026-09-22.';

export const DEFAULT_CHANGES_BY_MAJOR: Readonly<Record<number, readonly DeclaredDefaultChange[]>> = {
  17: [
    {
      key: 'api/ListNotificationsRequest:limit',
      from: '20',
      to: '(none)',
      reason:
        'GET /api/v1/notifications declared `limit: z.number().default(20)` while the server '
        + 'has always answered its own window of 50 (MessagingService.listInbox clamps into '
        + '1..200). The declared default was never in effect on ANY request path — nothing '
        + 'parses this query string through this schema, because #3899 wired the route '
        + "catalog's requestSchema to the real entry for BODIES only — so this removal moves "
        + 'no deployed behaviour whatsoever: a caller that omitted `limit` received 50 before '
        + 'and receives 50 after. What changes is the DECLARATION, which stops promising a '
        + 'number nobody applied. The maintainer ruling (2026-08-07, #6361 Option A) allowed '
        + 'either re-declaring the real 50 or dropping the default as server-decided; the '
        + 'second was taken because the fiction was the MECHANISM, not the number — a '
        + '`.default()` on a schema no request path parses cannot take effect at whatever '
        + 'value it is spelled, and re-spelling it 50 would merely make it coincide with the '
        + 'implementation until someone moved the clamp. '
        + 'A consumer who genuinely relied on 20 was relying on client-side code of their '
        + 'own, since the wire never delivered it: to keep a 20-row window, send it — '
        + '`client.notifications.list({ limit: 20 })`. To keep what the server actually '
        + 'gave you, change nothing. Reading `ListNotificationsRequestParsed.limit` now '
        + 'yields `number | undefined` instead of `number`; the honest answer to "how big is '
        + 'the window" is the server\'s, and it is documented on the key.',
    },
    {
      key: 'api/ImportRequest:runAutomations',
      from: 'false',
      to: 'true',
      reason: IMPORT_RUN_AUTOMATIONS_REASON,
    },
    {
      // `CreateImportJobRequestSchema` IS `ImportRequestSchema` — one object, two
      // published defs (the async job body is declared identical to the sync one).
      // The ratchet names keys, not schemas, so the single edit is declared twice;
      // dropping either row leaves that def's default unauthorised and the gate red.
      key: 'api/CreateImportJobRequest:runAutomations',
      from: 'false',
      to: 'true',
      reason: IMPORT_RUN_AUTOMATIONS_REASON,
    },
    {
      key: 'data/Field:autonumberFormat',
      from: '(none)',
      to: '"{0000}"',
      reason: AUTONUMBER_FORMAT_DEFAULT_REASON,
    },
    {
      key: 'ui/RecordChatterProps:position',
      from: '"sidebar"',
      to: '(none)',
      reason:
        'The dropped default was half of the #8762 defect: `sidebar` is a value NO renderer '
        + 'branch ever compared (`RecordChatterPanel` branches on right/left vs bottom, measured '
        + 'at objectui pin 665661ab0932), so the materialized default selected nothing and every '
        + 'silent author got the in-flow render — exactly what the renderer merge\'s own '
        + '`position: \'bottom\'` fallback now gives them. Deployed behaviour therefore does not '
        + 'move: silence rendered in flow before and renders in flow after. What changes is that '
        + 'the fiction is gone (the vocabulary itself converged on bottom/right/left in the same '
        + 'change, maintainer ruling 2026-08-15). To dock the panel, write `position: \'right\'` '
        + '(or \'left\') — which is also what `os migrate meta` rewrites an old authored '
        + '`sidebar`/`drawer` to.',
    },
    {
      key: 'ui/RecordChatterProps:collapsible',
      from: 'true',
      to: '(none)',
      reason:
        'The schema default (`true`) INVERTED the renderer\'s own fallback: the renderer merge '
        + '(objectui renderers/record-chatter.tsx, measured at pin 665661ab0932) supplies '
        + '`collapsible: false` for authored components, and the auto-appended panel passes '
        + '`false` explicitly — so "the author said nothing" parsed into "the author asked for '
        + 'collapsible", a value the renderer would not have chosen. Renderer fallbacks stay the '
        + 'renderer\'s facts (the `maxVisible` principle, #8691/#8744 precedent). A page that '
        + 'genuinely wants the collapse affordance authors `collapsible: true` explicitly; a '
        + 'consumer reading the parsed key now sees `boolean | undefined`, where `undefined` '
        + 'means "the renderer decides" (today: not collapsible).',
    },
    {
      key: 'ui/RecordChatterProps:defaultCollapsed',
      from: 'false',
      to: '(none)',
      reason:
        'Dropped with its siblings per the `maxVisible` principle (#8762, maintainer ruling '
        + '2026-08-15): the renderer\'s panel already resolves `defaultCollapsed ?? false` '
        + 'itself (RecordChatterPanel, pin 665661ab0932), so the schema default duplicated the '
        + 'renderer\'s fact and materialized an authored-looking `false` onto every silent '
        + 'parse. Deployed behaviour does not move — silence meant expanded before and means '
        + 'expanded after; the only visible change is that the parsed key is now absent when '
        + 'unauthored. To start collapsed, write `defaultCollapsed: true` (with `collapsible: '
        + 'true` for the affordance to reopen).',
    },
    {
      key: 'automation/ApprovalEscalation:enabled',
      from: 'false',
      to: 'true',
      reason:
        'The declared default was WRONG about the shipped runtime, and the flip is what makes '
        + 'the key enforceable at all (#12278, maintainer ruling 2026-08-27, Option C — '
        + 'explicitly reversing the 2026-08-26 "spec stays as declared" ruling with fresh '
        + 'analysis). The SLA escalation sweep (plugin-approvals runEscalations) historically '
        + 'never read `enabled`: any escalation block with a positive `timeoutHours` escalated, '
        + 'and the plugin\'s own eleven behaviour tests author exactly that shape — '
        + '`timeoutHours` set, `enabled` omitted — and assert escalation fires. The schema said '
        + 'the opposite (default false = off). Worse, the approval-node executor parses node '
        + 'config through this schema before snapshotting it onto the request row, so the old '
        + 'default MATERIALIZED `enabled: false` onto every author-omitted block in storage — '
        + 'destroying the authored-vs-defaulted distinction and making the ruled sweep gate '
        + '(`enabled === false` ⇒ skip) unimplementable: it would have turned the declared '
        + 'default real by silently switching off every deployed flow that set only '
        + '`timeoutHours`. With the default at `true` the semantics are one-directional and '
        + 'honest: the FEATURE switch is whether an `escalation` block exists at all; within a '
        + 'block carrying `timeoutHours`, escalation is on unless the author explicitly writes '
        + '`enabled: false` — which the sweep now honours (the ADR-0049 declared≠enforced gap '
        + 'this key carried is closed from both sides in the same change). A consumer who was '
        + 'relying on the OLD declared value was relying on a fiction — the runtime escalated '
        + 'regardless — so nothing deployed changes behaviour on the omitted path: an omitted '
        + '`enabled` escalated before (sweep never read it) and escalates after (materializes '
        + 'true). To keep an SLA off, write `enabled: false` — which as of this change is '
        + 'finally the spelling the server actually reads; stored pre-flip snapshots carrying a '
        + 'materialized `false` are covered by a read-side legacy window in the sweep, so they '
        + 'keep escalating exactly as they do today.',
    },
    {
      key: 'system/AuthPluginConfig:admin',
      from: 'false',
      to: '(none)',
      reason:
        'The materialized `false` could not distinguish "the author said nothing" from "the '
        + 'author declined the admin surface" — and the runtime needs that distinction (#13816, '
        + 'maintainer ruling 2026-09-01). plugin-auth resolves the wired plugin set from the '
        + 'RAW config (never a spec parse), where absence means "effective SCIM decides": SCIM '
        + 'provisioning forces the better-auth admin plugin on because its active:false '
        + 'deprovisioning path runs through admin ban/unban (ADR-0134). A parse-path that '
        + 'materialized `admin: false` onto a silent document therefore said the opposite of '
        + 'what the runtime does under SCIM. Deployed behaviour does not move on the omitted '
        + 'path: silence meant "off, unless SCIM forces it on" before (the runtime reads raw '
        + 'config) and means exactly that after. What changes is (a) the parsed key is now '
        + 'absent when unauthored (`boolean | undefined`), and (b) an EXPLICIT `admin: false` '
        + 'beside effective SCIM — previously honoured silently, mounting SCIM with its '
        + 'deprovisioning path broken — is refused loudly at construction as a documented '
        + 'ADR-0134 conflict: accept the admin plugin or disable SCIM. To keep the admin '
        + 'surface off, keep `admin: false` (and leave SCIM off); to force it on regardless of '
        + 'SCIM, write `admin: true`; silence keeps following SCIM.',
    },
    {
      key: 'data/Field:unique',
      from: 'false',
      to: '(none)',
      reason:
        'The default became TYPE-CONDITIONAL and the published JSON Schema can only state one '
        + 'value, so it now states none and the description carries the rule (#13894, maintainer '
        + 'ruling 2026-08-31 on hotcrm#1301): an `autonumber` field that omits `unique` parses to '
        + "`unique: 'organization'` — an auto-number is a business identifier, and an identifier "
        + 'that may repeat is not one — while EVERY other field type still parses to `unique: '
        + 'false` at the same key position, byte-identical to the `.default(false)` era. The '
        + 'move is materialized in `FieldSchema`\'s `.overwrite()` tail (the type-conditional '
        + '`deleteBehavior` precedent) because every driver reads the parsed `unique` value-only '
        + 'and never sees `type`. Deployed behaviour that moves: an autonumber field with no '
        + 'authored `unique` gets the NULL-safe tenant-composite unique index '
        + "`(COALESCE(organization_id, '__global__'), <field>)` on its next serving boot (a plain "
        + 'unique index on an object with no organization key), and a write that would repeat a '
        + 'number is refused. A table already holding duplicate auto-numbers cannot take the '
        + 'index: the SQL driver logs at `error` naming the index and the remedy, the same '
        + 'boot\'s drift pass names the conflicting key groups with row counts, and `os migrate '
        + 'plan` reports the blocked `create_index` until the rows are deduplicated (ADR-0120 '
        + 'D4) — never a silent skip. To keep an autonumber field NON-unique (a display-only '
        + 'sequence that never identifies a record), write `unique: false` explicitly; to keep '
        + 'what the schema now does for you, change nothing. Nothing moves for any other type.',
    },
    {
      key: 'ai/KnowledgeSource:refresh',
      from: '{}',
      to: '(none)',
      reason:
        'The runtime default did NOT move: a knowledge source that omits `refresh` still parses to '
        + '`refresh: {}` — measured with `KnowledgeSourceSchema.parse` on a minimal source at the '
        + 'base and after the change, byte-identical. What vanished is the `default` keyword in '
        + 'the PUBLISHED JSON Schema. Typing `KnowledgeRefreshPolicy.cron` with the shared cron '
        + 'dialect (`CronExpressionInputSchema`, #14825) puts a transform inside the object that '
        + '`refresh` defaults to, so `ai/KnowledgeSource` now publishes as the input shape, and '
        + "zod's input-mode projection carries no `default` for a `.default()` whose object holds a "
        + 'transform (isolated: the same wrapper around a transform-free object keeps it). Nothing '
        + 'deployed changes behaviour; the consumer affected is one outside this repo who reads '
        + "the published JSON Schema's `default` himself — the `refresh` description now states "
        + 'the materialized default in words, the `data/Field:unique` precedent.',
    },
    {
      key: 'automation/ScreenConfig:mode',
      from: '(none)',
      to: '"create"',
      reason:
        'The runtime default did NOT move — this declaration makes the protocol state what the '
        + 'executor was already measured to apply. `screen-nodes.ts` builds the ScreenSpec with '
        + "`mode: cfg.mode === 'edit' ? 'edit' : 'create'`, so an object-form screen that omits "
        + "the key rendered the CREATE form before this change and renders it after: measured by "
        + "running the executor with `config: { objectName }` and reading `result.screen.mode`, "
        + "which answers `'create'` on both sides. Nothing deployed changes behaviour. What "
        + 'changes is that the value is now declared where an author and a designer can read it '
        + '(the published JSON Schema, the generated reference, and the Studio form — whose own '
        + "descriptor literal has carried `default: 'create'` all along, so this closes a "
        + 'disagreement between the form and the contract rather than opening one). The flat '
        + '`fields` branch never reads the key at all — measured on the same run, its emitted '
        + 'ScreenSpec carries no `mode` — so the materialized value is inert there. A consumer '
        + "who wants the edit form writes `mode: 'edit'` with a `recordId`, exactly as before; a "
        + 'consumer reading `ScreenConfigParsed.mode` now sees `"create" | "edit"` where it saw '
        + '`… | undefined`, and `undefined` never meant anything but create. Declared under the '
        + "maintainer's ruling on defaults (decision batch #127 item 5): a default the protocol "
        + 'SHOULD have is declared by the protocol, so a designer never has to invent one. Its '
        + 'sibling `automation/HttpConfig:method` deliberately gets NO declaration — that '
        + 'executor applies two different values for an absent key (GET inline, POST durable), '
        + 'so any single declared default would change what a stored flow sends.',
    },
    {
      key: 'system/MetricsConfig:slis',
      from: '(none)',
      to: '[]',
      reason:
        'The runtime default did NOT move, and that is measured twice: the `.default([])` on the '
        + 'key is byte-identical at the base and after the change — it is not in this diff at all '
        + '— and `MetricsConfigSchema.parse({ name, label })` answers `slis: []` on the built '
        + 'package. What appeared is the `default` KEYWORD in the published JSON Schema, and the '
        + 'cause is the `ai/KnowledgeSource:refresh` mechanism run BACKWARDS. That row recorded a '
        + 'default vanishing when a `.transform()` entered the subtree a `.default()` wrapper '
        + 'covers; this diff takes the last transform OUT of the `system/MetricsConfig` subtree — '
        + 'the string-to-envelope shorthand of the evaluated-expression schema, removed with the '
        + 'CEL arm of `ServiceLevelIndicator.successCriteria` (#18118) — and the keyword comes '
        + 'back. Isolated rather than inferred: one `z.array(<element>).optional().default([])` '
        + 'wrapper projected twice, once with a transform-bearing element and once with a '
        + 'transform-free one, publishes `default: []` only for the transform-free element while '
        + '`parse({})` answers `[]` for both. The direction is read off a second artifact in this '
        + 'same diff rather than assumed: `content/docs/references/system/metrics.mdx` loses the '
        + '`?` from every default-bearing key of every `system/MetricsConfig` nested type cell '
        + '(`summary`, `retention`, `cardinalityLimits`, `batch`, `errorBudget`, the aggregation '
        + '`window`), which is the output-mode signature — post-parse a defaulted key is always '
        + 'present — and those cells carried `?` at the base. Nothing '
        + 'deployed changes behaviour; the consumer affected is one outside this repo who reads '
        + 'the published JSON Schema\'s `default` himself, and what he now reads is what the '
        + 'parser has always applied. To keep the old value there is nothing to write — the key, '
        + 'its type and its default are unchanged.'
        + ' ⚠️ FOUR published JSON Schemas change projection direction in this diff, not the two '
        + 'this table has rows for, and the other two are disclosed nowhere else: '
        + '`system/MetricsConfig` and `system/TracingConfig` lose `x-io: input` AND gain a `default` '
        + '(these two rows), while the nested `system/ServiceLevelIndicator` and '
        + '`system/TraceSamplingConfig` lose `x-io: input` and gain a `required` MEMBER — `enabled` '
        + 'and `rules` respectively — whose defaults (`true` and `[]`) were ALREADY PUBLISHED at the '
        + 'base and did not move. Only the first two carry a `default` MOVE, so only those two are '
        + 'declarable here: this ratchet records default VALUES per key, so it is blind to `required` '
        + 'growth by construction, and the nested pair has no row it could live in. Measured at head: '
        + 'all four carry no `x-io` and `required` lists the defaulted keys; ten other `system` defs '
        + 'are still input-mode, and the same-category control `system/CacheConfig` is untouched. A '
        + '`required` that lists defaulted keys is this repo\'s existing output-mode convention, not '
        + 'a new one.',
    },
    {
      key: 'api/PackageInstallRequest:enableOnInstall',
      from: 'true',
      to: '(none)',
      reason: ENABLE_ON_INSTALL_PRESERVE_REASON,
    },
    {
      // `InstallPackageRequestSchema` (`src/kernel/package-registry.zod.ts`) is
      // re-exported through `src/api/protocol.zod.ts`, so ONE declaration
      // publishes under two def keys. Both rows are required; dropping either
      // leaves that def's default unauthorised and the gate red.
      key: 'kernel/InstallPackageRequest:enableOnInstall',
      from: 'true',
      to: '(none)',
      reason: ENABLE_ON_INSTALL_PRESERVE_REASON,
    },
    {
      key: 'api/InstallPackageRequest:enableOnInstall',
      from: 'true',
      to: '(none)',
      reason: ENABLE_ON_INSTALL_PRESERVE_REASON,
    },
    {
      key: 'marketplace/MarketplaceInstallRequest:enableOnInstall',
      from: 'true',
      to: '(none)',
      reason: MARKETPLACE_ENABLE_ON_INSTALL_REASON,
    },
    {
      key: 'system/TracingConfig:sampling',
      from: '(none)',
      to: '{"rules":[],"type":"always_on"}',
      reason:
        'The runtime default did NOT move, measured the same two ways as the '
        + '`system/MetricsConfig:slis` row above: the '
        + '`.default({ type: \'always_on\', rules: [] })` on the key is byte-identical at the base '
        + 'and after the change — not in this diff — and '
        + '`TracingConfigSchema.parse({ name, label })` answers '
        + '`{ type: \'always_on\', rules: [] }` on the built package. Same mechanism and same '
        + 'direction: retiring the CEL arm of `TraceSamplingConfig.composite[].condition` (#18118) '
        + 'takes the last `.transform()` out of the `system/TracingConfig` subtree, so the '
        + '`default` keyword the key always had at parse time becomes expressible in the published '
        + 'JSON Schema. Same evidence as above, on this def\'s own page: '
        + '`content/docs/references/system/tracing.mdx` loses the `?` from every default-bearing '
        + 'key of every `system/TracingConfig` nested type cell (`parentBased`, `propagation`, '
        + '`spanLimits`, `performance`, `instrumentation`), the output-mode signature. '
        + 'Nothing deployed changes behaviour; the consumer affected is one outside this '
        + 'repo who reads the published JSON Schema\'s `default` himself. To keep the old value '
        + 'there is nothing to write — the key, its type and its default are unchanged.'
        + ' ⚠️ FOUR published JSON Schemas change projection direction in this diff, not the two '
        + 'this table has rows for, and the other two are disclosed nowhere else: '
        + '`system/MetricsConfig` and `system/TracingConfig` lose `x-io: input` AND gain a `default` '
        + '(these two rows), while the nested `system/ServiceLevelIndicator` and '
        + '`system/TraceSamplingConfig` lose `x-io: input` and gain a `required` MEMBER — `enabled` '
        + 'and `rules` respectively — whose defaults (`true` and `[]`) were ALREADY PUBLISHED at the '
        + 'base and did not move. Only the first two carry a `default` MOVE, so only those two are '
        + 'declarable here: this ratchet records default VALUES per key, so it is blind to `required` '
        + 'growth by construction, and the nested pair has no row it could live in. Measured at head: '
        + 'all four carry no `x-io` and `required` lists the defaulted keys; ten other `system` defs '
        + 'are still input-mode, and the same-category control `system/CacheConfig` is untouched. A '
        + '`required` that lists defaulted keys is this repo\'s existing output-mode convention, not '
        + 'a new one.',
    },
    {
      key: 'ui/PaginationConfig:pageSize',
      from: '25',
      to: '50',
      reason:
        'A RULED behaviour change, not a correction: the platform display page size is 50 '
        + '(maintainer ruling on objectui#9853, verbatim 「9853 默认页大小改为50」), and the spec '
        + 'declaration is where that number lives — the renderer is ruled to read the spec default '
        + 'rather than keep a page size of its own (objectui#9853 ruling C′ item 1), so the change '
        + 'lands here first. '
        + 'What moves: a view whose `pagination` block omits `pageSize` now parses to `pageSize: 50` '
        + 'where it parsed to `25` — 50 rows per page on a paged view, and a fetch ceiling of 50 on a '
        + 'view with no pager (kanban, gallery, timeline). A view with NO `pagination` block parses '
        + 'with none on either side, so the parse materialises nothing there; the number reaches it '
        + 'only through a renderer that takes the spec default. The accept set does not move: '
        + '`pageSize` is still a positive integer, and `0`, negatives and fractions are refused '
        + 'exactly as before. A `pageSize` written into a document — by its author, or by a tool '
        + 'that serialised an earlier parse — is an authored value and keeps its number. '
        + 'To keep 25 rows per page, write it: `pagination: { pageSize: 25 }`. To take the platform '
        + 'default, change nothing.',
    },
    {
      key: 'ui/UserActionsConfig:editInline',
      from: 'false',
      to: 'true',
      reason:
        'A RULED behaviour change, not a correction: the maintainer ruled on 2026-10-10, for the '
        + 'v18 line, 「乙 v18 把 spec 默认翻成 true,editInline: false 变成关法。」 — a list view is '
        + 'editable in place by default, under the permission gate that already exists, and '
        + '`userActions: { editInline: false }` is the opt-out. The one-vocabulary rule objectui '
        + 'ruled for the fold (a boolean `inlineEdit` folds into `editInline`, an explicit `editInline` '
        + 'wins, declared = enforced) stands; only the default\'s value moves. '
        + 'What moves: a list view (or a page `interfaceConfig`) whose `userActions` block omits '
        + '`editInline` now parses to `true` where it parsed to `false`, so the renderer offers the '
        + 'inline-edit toggle to a user who may `update` the object — and to nobody else, because '
        + 'the permission gate is untouched. A view with NO `userActions` block parses with none on '
        + 'either side; the renderer reads an absent key as this default. The accept set does not '
        + 'move: `editInline` is still a boolean, and every authored value parses exactly as before. '
        + 'A document that SERIALISED an earlier parse (an `os compile` artifact) carries a written '
        + '`false` and stays read-only in place: recompile it, or delete the key. '
        + 'Who is affected: the author who relied on the documented default for a list that is '
        + 'read-only by nature (a log, an audit trail, a history, a report roll-up). To keep that '
        + 'list read-only in place, write it: `userActions: { editInline: false }`. To take the '
        + 'platform default, change nothing. D3 entry: `list-view-edit-inline-default-on`.',
    },
    {
      key: 'data/Cube:public',
      from: 'false',
      to: 'true',
      reason:
        'The declared default moves to the Cube.dev default (visible) in the SAME change that makes '
        + 'the key real (#20282, triage verdict ENFORCE under the maintainer\'s enforce-or-retire '
        + 'criterion). Until now nothing read `public`: `GET /analytics/meta` listed every cube and '
        + 'every query door answered it, so the old `false` hid nothing. `@objectstack/service-analytics` '
        + 'now reads it (`cube-visibility.ts#isCubePublic`): an explicit `public: false` hides the cube '
        + 'from discovery and refuses `POST /analytics/query` and `/analytics/sql` with CUBE_NOT_FOUND. '
        + 'Enforcing the OLD default as declared would have hidden every cube that omits the key, so '
        + 'the flip is what makes enforcement possible. What moves for a consumer who relied on `false`: '
        + 'nothing deployed changes behaviour on the omitted path — an omitted `public` was visible '
        + 'before (nothing read the key) and is visible after (it now parses to `true`). A client that '
        + 'parses cube metadata through the published JSON Schema materialises `true` where it '
        + 'materialised `false`. A document that SERIALISED an earlier parse (an `os compile` artifact) '
        + 'carries a written `false` and is now hidden: recompile it, or delete the key. To hide a cube '
        + 'from the analytics API, write `public: false`.',
    },
    {
      key: 'marketplace/Package:visibility',
      from: '"private"',
      to: '"org"',
      reason:
        'A RULED declaration change: ADR-0006 v4 open question 2 (the visibility a package gets '
        + 'when its creator names none) is ruled `org` (maintainer ruling 2026-09-30, letter A) — a '
        + 'package published from one environment is installable in the owner organization\'s other '
        + 'environments. The declared `private` was never the default a create path applied: the cloud control '
        + 'plane gives a new package `org` when the create request omits `visibility`, '
        + '`os package publish` used to send `org` itself, and `os plugin publish` sent its own '
        + '`private` explicitly on every publish (it now omits the key unless `--visibility` is '
        + 'passed, so a NEW plugin package gets the control plane\'s `org`). '
        + '`CreatePackageRequestSchema.visibility` stays optional with NO default, so a create '
        + 'request that omits the key still reaches the control plane without it. What moves for '
        + 'a consumer who relied on `private`: a package ROW parsed through `PackageSchema` (or its '
        + 'published JSON Schema) with no `visibility` now reads `org` where it read `private`. A '
        + 'row or request that writes a value keeps it. To keep `private`, write '
        + '`visibility: \'private\'` (on the CLI, `--visibility private`).',
    },
  ],
  18: [
    {
      key: 'data/CurrencyConfig:defaultCurrency',
      from: '"CNY"',
      to: '(none)',
      reason:
        'A RULED narrowing (#27157, ruling 6464202770 on #27119, Q2 = X: an amount whose currency is '
        + 'not known takes the tenant default, and nothing guesses). A `currencyMode: \'fixed\'` config '
        + 'that omits `defaultCurrency` is now refused at parse with a prescription instead of silently '
        + 'becoming a yuan field; a `dynamic` config (the default) parses with no code, and nothing read '
        + 'its code anyway — its amounts display in the tenant default currency. A consumer that read the '
        + 'PARSED code of a dynamic config sees no key where it saw `CNY`. A built artifact holds the '
        + 'parsed stack, so its fixed configs keep the code the old parse filled in. A stored sys_metadata '
        + 'object row is kept as authored, so a fixed one may have no code; nothing converts one in. It '
        + 'still loads and registers unchanged, counted invalid with a `[metadata_spec_invalid]` boot line, '
        + 'and its next save is refused with the prescription; its display (the tenant default) does not '
        + 'change. The D2 conversion `currency-config-dynamic-default-currency-removed` strips the code '
        + 'from dynamic rows. To '
        + 'keep a yuan field, write `currencyConfig: { currencyMode: \'fixed\', defaultCurrency: \'CNY\' }`.',
    },
    {
      key: 'ui/AddRecordConfig:enabled',
      from: 'true',
      to: '(none)',
      reason:
        'A RULED narrowing (#24692, ruling letter B′, shipped in 18.x under the standing rule for '
        + 'breaking narrowings): `addRecord.enabled` is now REQUIRED with no default, so a block that '
        + 'omits it is refused at parse with a prescription instead of silently meaning `true`. The '
        + 'old default promised an Add button the renderer never drew — it draws one only for an '
        + 'explicit `enabled: true`. A stored row or built artifact is not refused: the D2 conversion '
        + '`add-record-enabled-defaulted` writes the old default (`enabled: true`) onto it, and that '
        + 'block now draws the button it always declared. To keep a list without one, write '
        + '`enabled: false` or drop the block.',
    },
    {
      key: 'ui/AddRecordConfig:position',
      from: '"bottom"',
      to: '"top"',
      reason:
        'A RULED default change (#24692, ruling letter B′): the spec now says what the renderer has '
        + 'always drawn. objectui places an `addRecord` block with no `position` in the toolbar, at '
        + 'the top, so the declared `bottom` was never what rendered; no screen moves. A consumer that '
        + 'reads the PARSED value sees `top` where it saw `bottom`. To put the Add button under the '
        + 'list, write `position: \'bottom\'` (or `\'both\'`).',
    },
    {
      key: 'ui/FormSection:columns',
      from: '1',
      to: '(none)',
      reason:
        'A RULED declaration change (maintainer ruling record 6204264665: 「不用决策卡，我同意 b) '
        + '改协议（推荐）： 去掉分节 columns 的 default(1)」). A form section\'s `columns` now has two '
        + 'meanings and no default: DECLARED, it is the author\'s ceiling — at most that many fields '
        + 'per row where the container is wide enough, collapsed by the renderer on narrow '
        + 'containers; UNDECLARED, the density is the renderer\'s choice by available width. The old '
        + '`default(1)` materialised an authored-looking `columns: 1` onto every silent section, so '
        + 'after parse a renderer could not tell "the author asked for one column" from "the author '
        + 'said nothing" — on a wide dialog the second drew one long column, while the form body\'s '
        + 'own `FormViewSchema.columns` was already optional with no default. What moves for a '
        + 'consumer: a parsed section that omits `columns` no longer carries the key, so a reader of '
        + 'the parsed value sees `1 | 2 | 3 | 4 | undefined`, where `undefined` means "the renderer '
        + 'decides". To keep a section single-column on a wide container, write `columns: 1`. No '
        + '`semantic` migration entry accompanies this: materialising `columns: 1` onto stored '
        + 'sections would re-create exactly the reading the ruling removed, and every declared value '
        + 'keeps its meaning.',
    },
    {
      key: 'ui/GroupNavItem:expanded',
      from: 'false',
      to: 'true',
      reason:
        'A RULED default change (maintainer ruling record 6431302164, letter A): a navigation group '
        + 'that says nothing opens. The console already opened a group that arrived without the key; '
        + 'what moves is the PARSED value. An app parsed through `defineStack` / `defineApp` used to '
        + 'carry a written `expanded: false` on every silent group, which the console honoured as an '
        + 'explicit close, and now carries `true`, so those groups open on first view. To keep a group '
        + 'closed until the user opens it, write `expanded: false`. The `semantic` entry '
        + '`ui-nav-group-expanded-default-open` carries the change to `os migrate meta` and the '
        + 'upgrade guide.',
    },
    {
      key: 'ui/NavigationConfig:mode',
      from: '"page"',
      to: '"drawer"',
      reason:
        'A RULED default change (maintainer ruling 2026-10-27, record-page-v2 epic ruling 1: 「默认抽屉'
        + '（带展开整页），`page` 只给显式声明的对象」): a list opens a clicked record in the drawer, which '
        + 'expands to the full page, unless the object declares `page`. What moves is the PARSED value '
        + 'of a navigation block that omits `mode`: it used to read `page` and now reads `drawer`. The '
        + 'console never honoured the old default for a list with no navigation block (it guessed the '
        + 'surface from the field count, and that guess is retired in the same release); a block that '
        + 'omitted `mode` now opens the drawer. A stored row or built artifact that a released toolchain '
        + 'parsed carries the old `page` written out and keeps opening as a full page. To keep a full '
        + 'page, write `mode: \'page\'`. The `semantic` entry `ui-record-open-overlay-modes-retired` '
        + 'carries the change to `os migrate meta` and the upgrade guide.',
    },
    {
      key: 'ui/UserActionsConfig:hideFields',
      from: 'false',
      to: 'true',
      reason:
        'A RULED default change (maintainer ruling on #28912: 「Fable 评估（核对后） 同意立卡」, '
        + 'confirmed 「#28911 和 #28912 都保留，按卡上写的做。」): a list view lets a reader hide and '
        + 'show its columns by default, and `userActions: { hideFields: false }` is the opt-out. The '
        + 'old `false` was copied from the renderer\'s legacy `=== true` read, not chosen as product; '
        + 'the renderer now reads `ua?.hideFields !== false`, so the spec default and the renderer '
        + 'agree. What moves: a list view whose `userActions` block omits `hideFields` now parses to '
        + '`true` where it parsed to `false`, and the console\'s list offers the Hide Fields control. '
        + 'A view with NO `userActions` block parses with none on either side; the list renderer '
        + 'reads an absent key as this default. A page `interfaceConfig.userActions` block parses to '
        + '`true` too, and an interface page reads the same default: a page whose block omits the '
        + 'key, or that has no block, offers the control, and `hideFields: false` withholds it, as '
        + 'the page also does for `filter`, `rowHeight` and `group`. The accept set does not move: '
        + '`hideFields` is still a boolean, and every authored value parses exactly as before. The '
        + 'control only subtracts from the columns the view draws, and the choice is the reader\'s '
        + 'own: stored on their list state on a view that declares `columns` or a saved view, '
        + 'session-only on a system view with no `columns`; it never writes the shared view. A '
        + 'document that SERIALISED an earlier parse (an `os compile` artifact) carries a written '
        + '`false` and keeps withholding the control: recompile it, or delete the key. To withhold '
        + 'the control, write `userActions: { hideFields: false }`. To take the platform default, '
        + 'change nothing. D3 entry: `list-view-hide-fields-default-on`.',
    },
    {
      key: 'data/Seed:mode',
      from: '"upsert"',
      to: '"ignore"',
      reason: SEED_MODE_CREATE_ONLY_REASON,
    },
    {
      key: 'data/SeedLoaderConfig:defaultMode',
      from: '"upsert"',
      to: '"ignore"',
      reason:
        'The loader configuration\'s fallback mode IS `SeedSchema.mode` now, default included, so it '
        + 'moves with it (one default, stated once). A request parsed through `SeedLoaderRequestSchema` '
        + 'fills every dataset\'s `mode` itself, so this value is read only for a dataset handed to the '
        + 'loader unparsed (`validate()`). A host that passed its own `defaultMode` keeps it; the '
        + 'platform\'s own call sites pass none. ' + SEED_MODE_CREATE_ONLY_REASON,
    },
    {
      key: 'data/SeedLoaderRequest:config',
      from: '{"batchSize":1000,"defaultMode":"upsert","dryRun":false,"haltOnError":false,"multiPass":true,"transaction":false}',
      to: '{"batchSize":1000,"defaultMode":"ignore","dryRun":false,"haltOnError":false,"multiPass":true,"transaction":false}',
      reason:
        'The parsed default `config` of a seed load request carries `SeedLoaderConfig.defaultMode`, '
        + 'which moved from `upsert` to `ignore` with `SeedSchema.mode`; every other member is unchanged. '
        + SEED_MODE_CREATE_ONLY_REASON,
    },
  ],
  19: [
    {
      key: 'ai/AIModelConfig:provider',
      from: '"openai"',
      to: '(none)',
      reason:
        'An agent\'s `model` block may now omit the model name, and an absent name means the host\'s '
        + 'default model for the environment. A block that names no model also names no provider, so '
        + 'the parse no longer stamps `provider: \'openai\'` onto it: that would assert a provider for a '
        + 'model the host picks. No runtime reads an agent\'s `model.provider` (the AI service reads '
        + 'the name, `temperature` and `maxTokens` only), so no deployed agent changes behaviour; what '
        + 'changes is the parsed value. A parsed agent\'s `model` block no longer carries `provider`, '
        + 'and a display that showed `openai` for a block that never wrote it shows nothing. The key '
        + 'itself leaves the spec in the same major '
        + '(#37712, `agent-model-provider-removed`): delete `provider`; the deployment\'s AI settings '
        + 'choose the provider.',
    },
    {
      key: 'ai/KnowledgeSource:refresh',
      from: '(none)',
      to: '{}',
      reason:
        'No parsed value changes. `refresh` has parsed to `{}` when omitted since it was declared '
        + '(`.default({}).optional()`), and the knowledge service reads an absent `onRecordChange` '
        + 'as on. The published input-shape JSON Schema could not state that default while `cron` '
        + 'beside it carried a transform (#14825); `cron` is removed (ADR-0161 K6), so the schema '
        + 'now states the default the parser has always applied. There is nothing to write to keep '
        + 'the old behaviour.',
    },
    {
      key: 'ai/Agent:role',
      from: '(none)',
      to: '"A helpful assistant."',
      reason:
        'No stored or shipped agent changes: `role` was required, so every agent that parsed before '
        + 'already writes one, and it keeps it. What changes is that an agent may now leave `role` out '
        + '(cloud#5023 slice 1, customer-built agents), and then reads as "A helpful assistant.", the '
        + 'wording the Studio create seed always pre-filled. The role is shown in the agent picker and '
        + 'is never sent to the model; write `role` to show a different persona.',
    },
    {
      key: 'ui/ElementTextProps:align',
      from: '"left"',
      to: '(none)',
      reason:
        'An `element:text` block that writes no `align` starts on the side the reader\'s language is read '
        + 'from (#45247): on the right in Arabic, on the left as before in a language read from left to '
        + 'right. A default of `left` said otherwise, and a parse that filled it in would have pinned the '
        + 'text to the left in every language. What moves for a consumer: a parsed block with no `align` '
        + 'carries none, where it carried `left`. A page stores a block\'s properties as they were '
        + 'written, so no stored page changes. To keep a text on the left in every language, write '
        + '`align: \'left\'`.',
    },
    {
      key: 'api/BatchEndpointsConfig:maxBatchSize',
      from: '200',
      to: '501',
      reason:
        'One bulk request may carry 501 records or operations where it carried 200: a record and the '
        + '500 lines the console\'s line table loads and lets a person change (#45419). It holds for '
        + 'every bulk route (`POST /batch`, and `batch`, `createMany`, `updateMany` and `deleteMany` of '
        + 'an object). Only a host that constructs the REST server can write this key, so no stored '
        + 'metadata changes; a server started by the CLI takes the new value. A save in a short '
        + 'transaction (remote Turso) still takes at most 50. What moves for a consumer: a request of '
        + '201 to 501 records is stored where it was refused with `BATCH_TOO_LARGE`, and on SQLite, '
        + 'which has one connection, everybody else waits until it is done. A host that wants the old '
        + 'limit writes `batch: { maxBatchSize: 200 }`.',
    },
    { key: 'data/Field:showOnCreate', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'data/Object:pinOverview', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/GanttConfig:autoZoomToFilter', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/GanttConfig:dependencyTypes', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/InterfacePageConfig:showRecordCount', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/KanbanConfig:hideEmptyFields', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/KanbanConfig:showFieldLabels', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ListView:compactToolbar', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ListView:resizable', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ListView:showRecordCount', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ObjectListView:compactToolbar', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ObjectListView:resizable', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
    { key: 'ui/ObjectListView:showRecordCount', from: '(none)', to: 'true', reason: SWITCH_ON_WHILE_UNSET_REASON },
  ],
};
