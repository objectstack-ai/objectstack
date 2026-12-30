# Follow-ups — open items from the capability-coverage sweeps

Standing decision register, one section per sweep (append, never rewrite — a resolved
row stays with its resolution so the next sweep can see what was already decided).
Sections §1–§4 are the **2026-08-08** sweep; §5 is the **2026-08-17** re-audit (R4).

Decision register from the capability-coverage sweep. The gap items found by the
five-angle sweep have all been authored into `areas/*.json` (checklist grew 84 → 170
items; the `api`/`datasource`/`mapping` coverage waivers were corrected). What remains
here is what the sweep surfaced that is **not** a checklist item: product defects to
decide on, and docs that promise retired capabilities.

## 1. Product defects found during the sweep (decide handling)

These are real runtime/UI defects the gap hunters hit while grounding items. Each is
captured inside the relevant checklist item as an **expected-fail probe** (so a run
records the actual behavior instead of ticking green), but they are defects, not test
gaps. The one security-sensitive finding (D1) has since been fixed in #6683.

| # | defect | evidence | captured in | sensitivity |
|---|---|---|---|---|
| D1 | **Saved-report schedule routes now owner-gated** — the schedule delete/list routes were brought under the same parent-report owner check as the other report routes (deny-as-404). | packages/plugins/plugin-reports/src/report-service.ts | dashboards.saved-report-ownership (positive assertion since rev 2) | **FIXED in #6683** |
| D2 | **AppManagementPage enable/disable/set-default/delete are client-only stubs** — the handlers call `toast.success()` with a `TODO: Replace with real API call` and issue no request; an admin sees "success" while nothing changes. | objectui apps/console/src/pages/system/AppManagementPage.tsx | platform-core.app-management-toggle (expected-fail probe) | UX-integrity — safe to file |
| D3 | **`useGlobalUndo.executeOp` issues a bare `ds.update` with no `ifMatch`** — record undo can silently clobber a concurrent edit (no OCC guard on the undo path). | objectui react/src/hooks/useGlobalUndo.ts | records-forms.record-edit-undo (observe-and-flag clause) | correctness — safe to file |
| D4 | **`SharedViewLink` builds dead `/share/<object>/<view>?token=` URLs** — client-generated token, no matching console route (only `/s/:token`), no server persistence. Registered but unused. | objectui plugin-view/src/SharedViewLink.tsx | — (not an item; demo-grade) | low — file a cleanup issue |
| D5 | **List "Share" button is a no-op** — renders when `schema.sharing` is set but has no onClick. | objectui plugin-list/src/ListView.tsx | — | low — file a cleanup issue |
| D6 | **`/api/v1/datasources` admin CRUD has no route ledger** — mounted by serve.ts, absent from rest-route-ledger.ts (tranche-3 discipline gap). | packages/services/service-datasource/src/admin-routes.ts | integration-system.datasource-admin-lifecycle (source note) | low — internal discipline |
| D7 | **Parent-only PATCH does not revalidate a stale dependent child** — `evaluateOptionVisibility` skips fields absent from the payload, so changing only the parent leaves a now-invalid child value in place server-side; integrity rests entirely on the client clear. | packages/objectql/src/validation/rule-validator.ts (`!(name in data) continue`) | records-forms.cascading-multilevel-and-clear (knownGap) | integrity — safe to file |
| D8 | **Lookup cascade scope is existence-only server-side** — `assertReferencesResolve` accepts any EXISTING id regardless of `lookupFilters` scope (a cross-account contact that exists is accepted on direct POST). May be by-design (filters = UI courtesy) — needs a maintainer ruling: declared ≠ enforced, or documented courtesy. | packages/objectql/src/engine.ts (assertReferencesResolve) | records-forms.cascading-multilevel-and-clear (knownGap) | integrity/design — needs ruling |

## 2. Docs promise capabilities the runtime doesn't deliver (PD#10, docs side — file docs issues)

The capability docs advertise features that were retired or never shipped. Under Prime
Directive #10 ("never advertise a capability the runtime doesn't deliver") these are
docs bugs, not checklist items.

- **Recycle bin / soft delete** — promised in `content/docs/capabilities/{data,integrations}.mdx`,
  but `enable.trash` was RETIRED ("every delete has always been a hard delete; soft delete
  parked at #3146", object.zod.ts retired-key guidance). → fix docs or ship the feature.
- **Recently-visited lists** — `enable.mru` retired/never implemented. The console DOES ship a
  recents rail (UnifiedSidebar) — reconcile whether the doc claim maps to that surface or a dead one.
- **TV display pages / discussion threads** — promised (analytics.mdx, build-without-code.mdx).
  Discussion = the real chatter surface (now covered by records-forms.record-discussion-mentions);
  display pages have no spec surface found → confirm removal or file.
- **Data-depth scopes** (permissions.mdx) — the checklist drives `own`/`org` only, from the time
  `own_and_reports`/`unit`/`unit_and_below` needed the enterprise edition. Every edition enforces them
  now, so items for the three are missing.

## 3. Fixtures worth adding (would un-block currently-blocked items)

The 8 `blocked` items are blocked on missing stock fixtures, not on the platform. Adding
these to the showcase would make them runnable:

- a `publicSharing.enabled` object → unblocks `access-security.share-link-capability-tokens`.
- one configured OIDC/social IdP → unblocks `identity-auth.oauth-app-consent-loop`,
  `linked-accounts-social`, and the existing `sso-enforced-first-paint`.
- a gantt view with `dependenciesField` + `lockField` + `parentField` → unblocks the
  fixture-gated variants of `records-forms.gantt-interactions`.
- a not-auto-bound audience suggestion → unblocks the confirm/dismiss half of
  `access-security.suggested-binding-loop`.
- the `IMPORT_CONSOLE_LIVE` import-harness backend → unblocks `records-forms.import-job-undo-cancel`.
- an approval-escalation clock-control/`runEscalations()` harness → unblocks `approvals.sla-escalation`.
- a second signed-up (non-admin) user in seeds, or a documented sign-up step in the runner →
  removes the recurring "needs a 2nd user" knownGap on several persona-gated items.

## 4. Notes

- `PENDING-GAPS.md` (the full deduped gap register that drove the authoring) can be deleted
  once you've reviewed §1–§2 above — it was scaffolding; this file is the durable residue.
- The checklist itself (`areas/*.json`, `coverage.json`, `README.md`, `RUNNER.md`,
  `scripts/check-platform-checklist.mjs`) ships in this branch; this file carries the
  decisions that remain with the maintainer.

## 5. Sweep 2026-08-17 (R4) — re-audit against the window since the 2026-08-08 ledger

Ledger 182 → 190 items; `coverage.json` 28 mapped / 2 waived → **30 mapped / 0 waived**.

### 5a. Docs drift (PD#10 class)

| # | drift | evidence | captured in |
|---|---|---|---|
| E1 | **Stale defect note in `packages/spec/liveness/doc.json`.** Its `_note` records "DocSchema declares no `tags`, yet the book-side `include: { tag }` rule and the REST corpus both expect one — the tag rule can currently never match". That defect is **fixed**: `DocSchema` now declares `tags` (`packages/spec/src/system/doc.zod.ts`, with the history spelled out in the surrounding comment). The ledger note now describes a bug that no longer exists, which is the same failure class this sweep is correcting in `SWEEP.md`. Outside this card's file surface (`docs/qa/platform-checklist/**`), so it is reported, not edited. | `packages/spec/liveness/doc.json` `_note` vs `packages/spec/src/system/doc.zod.ts` | — (liveness ledger prose, not a checklist item) |

### 5b. Checked and CLEAN (recorded so the next sweep does not re-derive it)

- **The blank template's `dev` script omits `--ui`, and that is CORRECT — the console is
  served anyway.** This sweep first read `"dev": "objectstack dev"` against the
  quick-start's `npx os dev --ui` and inferred that a newcomer running `npm run dev`
  would land on a server with no console. **Source-checking the chain refuted it**, and
  the refutation is recorded here because the inference is an easy one to make twice:
  - `packages/cli/src/commands/serve.ts` — `ui: Flags.boolean({ …, default: true,
    allowNo: true })`. The console is **default-ON** at `serve`; `--no-ui` is the off
    switch.
  - `packages/cli/src/commands/dev.ts` — `...(flags.ui ? ['--ui'] : [])`. `dev` only
    ever **adds** `--ui`; it never forwards `--no-ui`. With `dev.ts` declaring `ui`
    with no `default`, an unflagged `dev` spawns `serve` with no ui flag at all, so
    serve's own default takes over — on.
  - `content/docs/deployment/cli.mdx` says it outright: "`--ui` | Force Console UI on
    (**already on by default in dev**)", and `` documents `--ui / --no-ui … (default
    on)`.

  So `--ui` on `dev` is a **no-op forwarder**, there is no divergence between the
  template script and quick-start, and the newcomer is not stranded. What made the wrong
  reading tempting is `dev.ts`'s own flag description ("Enable the bundled Console
  portal at /_console/"), which reads like the mechanism when it is only a forwarder —
  not worth a change on its own, but worth knowing before inferring from it.
  `cli.scaffold-console-first-paint` clause 3 now asserts the two invocations **agree**,
  with a difference between them as the failure.
- **No published doc prescribes a retired scaffolder template.** Grepped all of
  `content/docs/` for `todo` / `compliance` / `content` / `contracts` / `procurement` as
  `-t` / `--template` operands: zero hits. Every documented invocation is a bare
  `npx create-objectstack my-app`, which resolves to `blank`, the only entry in
  `TEMPLATES`. The delisting is cleanly reflected on the docs side.
- **`npm run validate` and `npx os validate` are the same binary** (the blank template's
  `validate` script is `objectstack validate`), so the spelling difference between
  `cli.scaffold-first-run` and the quick-start is not a divergence.
- **The first-run *commands* are covered** by `cli.scaffold-first-run` (P1, CI-automated)
  and `studio-authoring.first-run-loop` (P0). Only the seam between them was open, and
  that is now `cli.scaffold-console-first-paint`. No duplicates were authored.

### 5c. For the maintainer

- **Both surviving coverage waivers were stale** (`book`, `doc`) and are retired in this
  PR — see `SWEEP.md` "Discipline". Running total: 6 of 6 waivers ever written turned out
  stale. Worth considering whether a waiver should carry a mandatory re-audit date.
- **Cost figures in the corrected `SWEEP.md` sentence are this run's own measurements**,
  which came out higher than the ones supplied with the card (validator ~0.12–0.18 s vs
  ~80 ms; `pnpm check:platform-checklist` ~2.9 s wall vs 0.165 s). The container was under
  load from a parallel cold monorepo install, and the `pnpm` wrapper's startup dominates
  the wall figure. The corrected text therefore records the *direct-node* cost (~0.25 s
  for self-test + validator) and explicitly warns that timing through `pnpm` measures the
  wrapper — a durable statement rather than a number that goes stale.
- **No security-sensitive finding to withhold from this PR.** The two highest-severity
  items authored (`access-security.no-active-org-session-semantics`,
  `integration-system.datasource-credential-refusal-matrix`) assert guards that are
  already shipped and already public in their ADRs/issues; nothing here discloses an
  unfixed hole.

## 6. Resolution 2026-08-18 — §3's fixture list, three of seven paid (#9308)

§3 above is left exactly as written; this section is its resolution row, per this file's
own append-never-rewrite rule. Three of the seven fixtures §3 asked for landed in
`examples/app-showcase/**`, and the checklist items they unblock were revised in the same
change (gap text kept and marked closed-by-fixture, `revision` bumped, `history`
appended — the #7670 pattern).

| §3 line | landed as | items unblocked |
|---|---|---|
| "a `publicSharing.enabled` object" | `showcase_client_brief` — `redactFields`, `maxExpiryDays`, and an `eligibility` predicate, with a `published` AND a `draft` brief seeded so the predicate is falsifiable | `access-security.share-link-capability-tokens` (was `blocked(fixture)`, now runnable) |
| "a second signed-up (non-admin) user in seeds" | both demo personas get a better-auth credential account at boot (`seed-approval-demo.ts` → `ensureCredentialAccount`, keyed on `(provider_id, account_id)` through better-auth's `internalAdapter.createAccount`). ⚠️ This row used to add that the personas' issuer was derived from the dev admin's own row; withdrawn 2026-09-23 with #19217 — better-auth 1.7.3 rolled the issuer-scoped account identity back and `sys_account.issuer` retired with it (`packages/spec/src/migrations/entries/semantic/18.sys-account-issuer-retired.ts`), so the seed derives and stamps no issuer. The three items this row unblocked withdrew the same clause with #17453 | `approvals.per-group-signoff`, `approvals.viewer-gating-submitter-side` (was `blocked(fixture)`), `approvals.ooo-delegation-reroute` |
| — (not in §3; found by #9308) | `showcase_client_liaison` — the app's first `readable: false` FLS grant | `access-security.fls-mask-and-strip` clause 5, whose UI half had no reachable fixture |

**Still open from §3, unchanged and still correctly listed there:** the OIDC/social IdP,
the gantt fixture variants, the not-auto-bound audience suggestion, the
`IMPORT_CONSOLE_LIVE` import harness, and the escalation clock-control harness.

**One fixture #9308 scoped but did NOT land: the writable-package summary field** for
`automation.rollup-summary-filter`'s editor half. It is not seed data and could not be
made into seed data. A writable package is a DB-backed `sys_packages` row plus authored
`sys_metadata` items (`isWritablePackage`: a booted CODE package is read-only by
definition, and the showcase is one), and a roll-up needs a parent AND a child object, so
the fixture is a boot-time metadata-authoring bootstrap that mints two tables on every
fresh boot of the reference app. Whether the showcase should ship a permanent writable
base is a showcase design call with consequences beyond this item — it is also the
contrast side `access-security.readonly-package-locks-studio` needs — so it is filed
separately rather than guessed at. The item keeps its `blocked(fixture)` and its
`knownGap` untouched.

## 7. Scoped sweep 2026-08-20 — 扫描功能 (scan functionality)

Scoped question from the maintainer: does the platform's scan functionality have test
coverage? Three read-only hunters (kernel security scanner · TOTP QR enrollment · every
other scan-shaped surface) diffed against the ledger. The testable gaps were authored in
the same change (identity-auth two-factor lifecycle ×4; cli doctor/doctor-scan/migrate-
duplicates/datasource-introspect/hook-body-gates/lint ×6; integration-system
introspection + drift gate ×2; attachments-storage server-side accept/maxSize;
platform-core interrupted-migration boot report — plus 3 stale-item revisions). What
follows is what is NOT a checklist item: inert surfaces, docs drift, defects, and one
governance hole.

### 7a. Declared-but-inert scan surfaces (ADR-0049 enforce-or-remove candidates — none are testable, none got items)

| surface | evidence | the deadness, precisely |
|---|---|---|
| ~~`KernelSecurityScanResult` / `KernelSecurityVulnerability` / `PluginSecurityManifest.scanResults`~~ (`packages/spec/src/kernel/plugin-security-advanced.zod.ts`) | no `.parse`/`.safeParse` site anywhere; **zero** consumers of any kind since the scanner retirement (issue 14919, a number since deleted from the board; live record PR #15930) removed the dead scanner that was the last type-only importer | **CLOSED by removal, #15932** (ruling below). The count this row carried was **22**; the retirement measured **27** authorable rows for the named surface — 8 + 17 for the two defs, plus one each for `PluginSecurityManifest.scanResults` and `PluginQualityMetrics.securityScan`. The 22 is not reconciled, only superseded. |
| ~~`PluginQualityMetrics.securityScan`~~ (`packages/spec/src/kernel/plugin-registry.zod.ts`) | spec self-test only | **CLOSED by removal, #15932** — tombstoned with the family it mirrored. |
| Marketplace scan vocab — `marketplace.zod.ts` `'scanning'` status. ⛔ Still live, still unchecked. ⚠️ The two siblings this row used to name are GONE and the coordinates were stale: `marketplace-admin.zod.ts` left with the cloud subpath (#16526), and `incident-response.zod.ts` — which carried `'malware'` on `system/IncidentCategory` — was retired whole by #15513. Both verified as zero tree entries. | declared-only enum member, no producer in this repo | Cloud/EE surface. Same shape as the `'failed'`/`'expired'` upload statuses #7667 had to close: declared, published, no writer. |
| MetadataPlugin FS scan + `metadata-fs` boot scan (`packages/metadata/src/plugin.ts,270` — `watch ?? false`; `packages/runtime/src/standalone-stack.ts` hard-off; `metadata-fs` unwired from any `os dev`/`os serve` lane) | unit-pinned in-package only | No reachable fixture from any shipped boot; if a future lane wires `metadata-fs`, the boot-scan/watcher dot-entry divergence is the risk to test first. |

**The first two rows above were CLOSED by removal in #15932** (maintainer ruling,
director seat, decision batch #65, 2026-09-07, adopted verbatim 「同意」): the two defs
left the build whole (`RETIRED_DEFS_BY_MAJOR[18]`), and the authorable carriers —
`PluginSecurityManifest.scanResults`, its sibling list `.vulnerabilities` and
`PluginQualityMetrics.securityScan` — are `retiredKey()` tombstones registered in
`RETIRED_KEYS_BY_MAJOR[18]`. "Declare an owner to enforce" was refused by name: it would
rebuild the scanner issue 14919 had just retired for the same reason. ⛔ Do not re-derive it.

⚠️ **The third row is NOT closed and was NOT checked — and it is now ONE member, not
three.** The ruling made the marketplace `'scanning'` status and the incident
`'malware'` type conditional on a producer grep of `objectstack-ai/cloud`, and that
repository was not reachable from the session that executed #15932 — so `'scanning'` is
untouched, and its absence from a diff is not evidence about it. The ready-to-run command
is on #15932.

⚠️ **But `'malware'` was already gone when that ruling was written**, which the ruling
could not have known. It was a member of `system/IncidentCategory`, and the whole
incident-response family was retired by #15513 — maintainer ruling 2026-09-05, **two days
before** the 2026-09-07 ruling that made it conditional (see
`incident-response-family-retired`). `marketplace-admin.zod.ts` left with the cloud
subpath (#16526). Verified on this tree by shape, not taken on report: both files return
zero tree entries on this branch and on `origin/main`, and no `*.zod.ts` names
`malware` at all — against a lit control where `'scanning'` returns a live declaration
in `marketplace.zod.ts`. ⇒ The cloud grep this row still owes is about **one** enum
member, and ⛔ that one is still genuinely unmeasured.

The scanner row further down was **CLOSED by removal** in PR #15930, for issue 14919 (maintainer ruling,
director summon #14, decision batch #42): the class, its barrel export, its
`packages/core/examples/` demonstration and the `PHASE2_IMPLEMENTATION.md` section that
advertised it are gone, and that section now states plainly that plugin security scanning
is not a platform capability. Repair was refused by name. Do not re-derive it.

**What SURVIVED that removal in the same document, and how it was closed.**
`PHASE2_IMPLEMENTATION.md` sections 4 and 5 used to tell readers to `import … from
'@objectstack/core/security'` — a subpath `packages/core/package.json` declares in no
`exports` entry, so it resolved for no consumer of the published package. Filed
separately as #15931 and repaired in **PR #16205**: both lines now name
`@objectstack/core`, the root barrel that already carried both classes outward through
`export * from './security/index.js'`. Of the two repairs this row had left open —
declare the subpath, or repoint both sections at the root barrel — the one that does
**not** widen the published contract was taken, so `packages/core/package.json` still
declares exactly `.` and `./logger`. Do not re-derive the subpath.

### 7b. Docs drift (PD#10 class — file as docs fixes, not checklist items)

- **Phantom `contentProcessing` virus scanning** — `content/docs/protocol/objectql/types.mdx`
  and `` promise "thumbnail generation, virus scanning … under `contentProcessing`";
  `content/docs/data-modeling/validation-rules.mdx` redirects file-storage virus
  scanning to a connector setting. `contentProcessing` exists in exactly those doc lines —
  no schema key, no code, and no content inspection of any kind exists on the upload path
  (mimeType is trusted verbatim from the client body, `storage-routes.ts`). Both
  docs should say plainly the platform performs no upload-time content inspection; the new
  `attachments-storage.field-accept-maxsize-server-enforced` item records the same boundary
  on the QA side.
- **Dead remediation prescription in a live command — FIXED in #10882 (closing #10680),
  2026-08-21.** `doctor.ts` used to print "Run `objectstack codemod v2-to-v3` to auto-fix";
  no `codemod` command has ever been registered. At head the print site
  (`doctor.ts`) prescribes **no** command — it says no automated codemod ships
  with the CLI and routes the operator to the `→ replacement` already computed per finding,
  and `packages/cli/src/commands/doctor-deprecation-hint-commands.test.ts` pins the class so
  a future phantom prescription fails there rather than shipping. **A repoint at
  `os migrate meta` was considered and REFUSED**: its subject is an authored stack config,
  its header declines the AST rewrite as "unsafe and lossy", both its writes are `--out`
  JSON snapshots, and three of the eight `DEPRECATED_PATTERNS` are not metadata at all —
  reasoning at `doctor.ts`, refusal pinned at that test's ``. An earlier
  wording of this row prescribed that repoint; it is retracted, and it is what seeded the
  same suggestion in #10680 for #10882 to argue down — do not re-derive it.
  `content/docs/protocol/backward-compatibility.mdx` still records the codemod as "not
  yet available", but at head that is **consistent** with the tool rather than the
  contradiction this row cited it for: correct as written, deliberately not edited (#11420,
  and again here). The interim probe this row pointed at
  (`cli.doctor-deprecation-scan`'s expected-fail clause) is refreshed to a positive
  assertion in #11638.
- **`metadata-service.mdx`** presents `eager` bootstrap as "Scans filesystem … at
  boot (default)"; no shipped boot path scans (`watch` defaults false, `os dev` disables it
  explicitly). Stop advertising the scan as default behavior.
- **`admin-routes.ts` comment** claims a Studio "sync objects" consumer for
  `/remote-tables`; no such consumer exists in objectui/app-shell — the live callers are
  the two `os datasource` commands. Cleanup comment fix.

### 7c. Defects found while grounding (auth-integrity rows: maintainer decision before any public issue)

| # | defect | evidence | captured in | sensitivity |
|---|---|---|---|---|
| D9 | `sys_two_factor.verified` declares `defaultValue: true` while better-auth enrols `verified: false` and `AUTH_TWO_FACTOR_SCHEMA` does not map `verified` — if better-auth omits the column on insert, the ObjectQL default marks an unverified enrolment active | `sys-two-factor.object.ts`; `auth-schema-config.ts` | identity-auth.two-factor-verify-to-activate (observe-and-flag probe) | **auth-integrity — do not file publicly without maintainer** |
| D10 | `sys_user.generate_backup_codes` has no `resultDialog` — on the only navigable surface the user regenerates codes they are never shown; permanent-lockout path | `sys-user.object.ts` | identity-auth.two-factor-backup-codes (observe-and-flag) | UX-integrity/auth — maintainer call |
| D11 | `POST /api/v1/auth/two-factor/get-totp-uri` live re-reveal vs the reveal dialog's "shown only once" promise; endpoint absent from SDK ledger rows and targeted by no action | `auth-route-ledger.ts` vs `sys-two-factor.object.ts` | identity-auth.two-factor-enrollment-reveal (probe) | auth — maintainer call |
| D12 | `os doctor` false-PASS: `findMissingTests`/`findDeprecatedUsages` scan only `<cwd>/packages/spec/src`, so in any user app doctor prints "✓ Test coverage"/"✓ Deprecations" about a tree it never examined | `doctor.ts,1159-1161` → `✓` at `` | cli.doctor-health-report (expected-fail probe) | correctness — safe to file |
| D13 | `FileConstraintError` declares `code: 'ERR_FILE_CONSTRAINT'` but no `status`, and rest's `classifyDataError` has no branch for it — the server-side accept/maxSize refusal exits `/api/v1/data` as a sanitized **500 INTERNAL_ERROR** with the field-naming prose withheld from the body (the sibling `FileFieldBulkWriteError` docblock names `status: 400` as exactly what prevents this; same class as #7525) | `file-reference-lifecycle.ts,181-191`; `packages/rest` error-response classification | attachments-storage.field-accept-maxsize-server-enforced (wire-status recorded per run; a measured 500 is extracted as a finding, not scored as an enforcement fail) | correctness/wire-contract — safe to file |
| D14 | `MigrationRecoveryPlugin` is composed by NO boot path — `serve.ts` auto-registers `PlatformObjectsPlugin` but never the recovery plugin; standalone-stack, default-host, the showcase config, and the migrate CLI boot all omit it; only its unit test instantiates it. Interrupted-migration detection therefore never runs on any shipped boot, while `sys-migration-journal.object.ts` argues recovery must need "zero host wiring" | `packages/runtime/src/index.ts` (exported); `serve.ts` (what IS auto-registered) | platform-core.interrupted-migration-boot-report (fixtures an explicit registration; knownGap names the composition hole — both dropped at rev 2) | **FIXED by #21498** — every `os serve` boot composes it beside `PlatformObjectsPlugin`, and the `os migrate` data boot composes its registry |
| D15 | `extract-hook-body.ts`'s header promises "the build fails… no silent fallback" on a forbidden pattern, but the DEFAULT `os build` catches every extraction error and silently falls back to the.mjs bundle (`lower-callables.ts`), printing the warnings nowhere; only `--strict-body` (`compile.ts`) produces the worded refusals with exit 1. `hook-bodies.mdx` documents the warn-and-bundle default, so code comment and docs disagree with each other | `extract-hook-body.ts` vs `lower-callables.ts`, `compile.ts` | cli.hook-body-extraction-gates (default-path silent-fallback encoded as expected-fail contradiction clause) | correctness — safe to file |

⚠️ **Handle collision on D11 (#21060).** The D11 row above is the two-factor `get-totp-uri`
re-reveal. It is **not** the private handle D11 that `access-security.rls-both-sides`
clause 5 and `access-security.owd-sharing-matrix` clause 4 cite. That handle names a
security-sensitive defect delivered to the maintainer privately (#7463), and it is
deliberately not reproduced in this file. The two numbers collided when this table continued
the D-series. Cite the item and its clause, never the bare handle, and never read one D11 as
the other.

Two design notes captured inside items rather than as defect rows: `sys_user.mfa_required_at`
is stamped lazily and never cleared anywhere in source, so post-disable re-gating branches on
a pre-existing stamp (identity-auth.two-factor-disable-lifecycle, design-note clause); and
`datasource.checkOnBoot` (spec `datasource.zod.ts`, default true, liveness-ledgered live)
is read by NO runtime code — the drift scan always runs — a declared≠enforced ADR-0049 shape
encoded as a finding clause in integration-system.external-schema-drift-gate and a liveness
ledger correction candidate.

### 7d. Governance hole the ratchet cannot see

`coverage.json`'s kind universe derives from `packages/spec/liveness/*.json` — which has
no `kernel`, `plugin`, `marketplace`, or `incident` kind. The entire
`packages/spec/src/kernel/**` and `packages/spec/src/cloud/**` surface can grow, publish
to `content/docs/references/` (e.g. `references/kernel/plugin-security-advanced.mdx`
ships "Security scanning and verification" as a documented capability, auto-generated and
banner-marked but backed by nothing), and never register as an unmapped kind. Decide:
either those spec families join the liveness-governed set, or the ratchet's blind spot is
recorded as accepted scope. Until then, only a sweep like this one can catch it.

### 7e. Checked and CLEAN (so the next sweep does not re-derive)

- qrcode field type: scanning keys (`barcodeFormat`/`qrErrorCorrection`/`displayValue`/`allowScanning`)
  pruned 2026-06, correctly dead (`field.zod.ts`); rendering covered by
  `records-forms.field-type-matrix`; residue `suggestions.zod.ts` is a live
  author-time typo alias (`barcode`→`qrcode`), not behavior.
- No content sniffing on upload: not a capability — boundary recorded in the new
  attachments item, not a gap.
- `knowledge.mdx` PDF/scan extraction: an explicit protocol non-goal, no promise.
- `packages/verify` conformance `scan`: internal proof-attribution bookkeeping.
- 2FA challenge gate + lockout: covered (`identity-auth.auth-method-matrix` +
  `two-factor-lockout.dogfood.test.ts`); endpoint existence pinned by
  `auth-route-ledger.conformance.test.ts`.

## 8. Scoped sweep 2026-08-26 — ADR-0126 验收卡 #12438 (packaged flow/action disable + clone)

Scoped sweep triggered by acceptance card #12438 (Epic #12150, nine PRs merged at
af56546). Three read-only hunters (routes/runtime · Setup/Studio UI · docs claims)
diffed the shipped ADR-0126 surface against the ledger; **the whole surface was
uncovered** (zero hits for `ADR-0126|sys_metadata_activation|ACTION_DISABLED` across
the checklist before this sweep). 14 items were authored + 1 revision in the same
change (automation ×4; api-backend ×2; access-security ×3; platform-core ×3;
studio-authoring ×2; `automation.flow-toggle-kill-switch` re-sourced rev 2 — its old
source cited the `flowEnabled` map §7.2 retired). Ledger 207 → 221 items. What follows
is what is NOT a checklist item.

### 8a. Product defects found while grounding (decide handling)

Each is captured inside a checklist item as an expected-fail probe or knownGap, so a
run records actual behavior instead of ticking green.

| # | defect | evidence | captured in | sensitivity |
|---|---|---|---|---|
| D16 | **Setup packaged-automation page is unreachable — no nav entry.** The page + registry ref `automation:packaged` shipped in objectui (`app-shell/src/views/setup/PackagedAutomationPage.tsx`, `services/builtinComponents.tsx`), but `packages/platform-objects/src/apps/setup-nav.contributions.ts` names no such item (only `developer:packages`); reachable only by typed URL `/apps/setup/component/automation/packaged`. Epic L5 (#6301) and L6-UI (#6412) are CLOSED, so this is a dropped half, not pending work. Card **A1 is expected to fail**; `build-without-code.mdx` ships the promise publicly (docs ahead of surface — the sequencing ADR §8.5 asked to avoid). | objectstack `setup-nav.contributions.ts` vs objectui `PackagedAutomationPage.navContribution.test.tsx` (pins only the objectui half) | automation.setup-packaged-automation-board (expected-fail nav clause — a typed-URL pass must not tick it) | UX/release — **FILED as #12457** (2026-08-26); testers warned on #12438 |
| D17 | **`PUT`/`DELETE /api/v1/automation/:name` bypass the packaged lock** — `manage_metadata` alone re-registers/unregisters a packaged flow's live definition; `registerFlow` has zero `_lock`/provenance check, while `/meta/flow` refuses the same write. ADR-0126 §2 "refused loudly at the write door" is unimplemented at this door. | `packages/runtime/src/domains/automation.ts`; `packages/services/service-automation/src/engine.ts` | access-security.packaged-flow-write-door-parity (expected-fail parity clauses) | integrity — admin-gated, not an escalation; safe to file |
| D18 | **The flow clone is engine-registry-only** — no `sys_metadata` write on the clone path, `_packageId`/`_provenance` stripped, no post-clone navigation; Studio's Automations rail lists package-scoped metadata, so a package-less engine-only clone matches no package. "The clone is an ordinary flow, yours to edit in Studio" (ADR §1.3/§7.1, `build-without-code.mdx`) is unproven; restart survival unknown. | `domains/automation.ts` (registerFlow only); `flow-clone.ts`; objectui `StudioDesignSurface.tsx`; `PackagedAutomationPage.tsx` | automation.packaged-flow-clone-contract (honest restart+Studio clause, expected-fail) | correctness — safe to file |
| D19 | **The subflow refusal's own remedy is dead** — "Disable the calling flow(s) first" is what the 409 prescribes, but `packagedSubflowCallers` scans the registered flow map with **no activation check**, so an already-DISABLED caller still guards its callee; the prescribed sequence can never complete. No test covers the sequence. | `engine.ts` (no activation consult) vs `` (the prescription); ADR §7.3 | automation.packaged-flow-subflow-disable-refusal (expected-fail remedy-sequence clause) | correctness — safe to file |
| D20 | **Extension-field collision silently OVERRIDES the shipped base field** — `mergeObjectDefinitions` spreads `extension.fields` over `base.fields`, and the authoring schema documents "Fields to add/override" with priority "wins on conflict". No generic collision gate exists (`managed-extension-fields` covers better-auth sys objects only; ADR §3 adopts it as *prior art*, not a live gate). May be by-design — but then integrations.mdx's "never by reshaping what shipped" overstates. | `packages/objectql/src/registry.ts`; `packages/spec/src/data/object.zod.ts,2996-2997` | platform-core.packaged-object-extend-only (knownGap, do-not-file-as-FAIL rule) | integrity/design — needs a ruling |
| D21 | **Non-durable toggle disclosure is a server log line only** — with no activation ledger attached, `toggleFlow` warns "IN PROCESS ONLY … will NOT survive a restart", but the response body (`{name, enabled}`) and every UI surface carry nothing; card 已知边界 3's asymmetry has no user-facing channel and no docs sentence anywhere. | `engine.ts`; `domains/automation.ts` | — (not an item; needs a maintainer call on the channel: response field vs UI copy vs docs) | UX-integrity — maintainer call |
| D22 | **`POST /automation/:name/clone` is unledgered** — live route absent from `route-ledger.ts` and from the JS client; `api-backend.route-ledger-live-parity` runs ledger→live only, so an unledgered mount is invisible to it. Suggest a ledger row now; consider a reverse-parity (live→ledger) item as a standing gate. | `domains/automation.ts` vs `route-ledger.ts` | — (not an item) | low — internal discipline |

Two objectui-side polish rows captured inside `automation.setup-packaged-automation-board`
rather than as defect rows: `actionErrorDetail` drops `details[]`, so field-level
prescriptions on validation refusals never reach the operator (`packages/core/src/actions/actionErrorDetail.ts`
— a narrowing, not a rewrite); and the page renders live switches for a plain member
with the refusal discovered only after the click (`ComponentNavView` has no gate; ledger
reads are deliberately open per `sys-metadata-activation.object.ts` — record the
posture, then decide which shape is wanted).

### 8b. Docs drift (PD#10 class — file as docs fixes, not checklist items)

- **`content/docs/kernel/contracts/metadata-service.mdx`** teaches the superseded
  three-layer overlay protocol as the customization architecture — which ADR-0126 §6.4
  forbids citing — and its worked example overlays an **`object`** (tier B,
  `allowEnvironmentOverlay:false`): the exact `NOT_OVERRIDABLE` phantom write the §6.1 wall refuses.
- **`content/docs/protocol/objectui/concept.mdx`** (+ `index.mdx`) promises
  per-tenant field-level object customization ("Make phone required", "Add custom field
  vip_status") — contradicts Regime E and the sentence now shipped at
  `capabilities/integrations.mdx` ("not by editing what shipped").
- **`build-without-code.mdx`** routes no-code admins to a code-only mechanism without
  saying so — extension packages ship in code with the package
  (`data-modeling/object-extensions.mdx,28`); one clause ("via an extension package
  your developer ships") closes it.
- **The shipped Regime-C doors are undocumented**: no docs page for
  `/automation/:name/clone`, `/actions/_activation/:object/:action`, the subflow 409, or
  the §5 operator gate; `ACTION_DISABLED` appears only in the generated ledgers;
  `references/api/automation-api.mdx`'s toggle row predates the durable/gated semantics.
- **ADR-0126's header still reads `Status: Proposed`** while all nine epic PRs are merged
  at af56546 — flip it (the acceptance act evidently happened).

### 8c. Card-accuracy notes for the tester (#12438)

- **A1 will fail** (D16); the typed URL works and the rest of A/B/C is testable through it.
- **已知边界 3 is inaccurate as worded**: with the ledger attached, `toggleFlow` writes a
  row for ANY flow it holds (`packageId: ''` for non-packaged — `actions.ts`
  states the design); the non-persistent case is the ledger-less boot (D21), not
  "non-packaged flows" per se.
- **D1's refusal on a stock (single-posture) boot is the `manage_metadata` tier** — the §5
  posture gate is deliberately inert under `single`; and the two doors speak different
  sentences (flow: `FLOW_ENABLEMENT_DENY_MESSAGE`; action: the shared activation-gate
  wording). **D2 needs a `group`/`isolated` boot** (enterprise `@objectstack/organizations`)
  — no stock fixture; unit-pinned only.
- **B1: clone requires a new machine name AND a new label**, both mandatory server-side.
- **C1's code is `ACTION_DISABLED`; the packaged-flow disable reuses `FLOW_DISABLED`** —
  distinguish the ledger disable from a Studio `status` disable by the message's
  `sys_metadata_activation` phrase, never by code alone.

### 8d. Fixtures worth adding (would un-block clauses recorded as knownGaps)

- two stock objects sharing an action machine name → unblocks the 409 `RESOURCE_CONFLICT`
  ambiguity arm (`api-backend.action-activation-door-contract`).
- a `group`/`isolated` posture boot recipe → unblocks the §5 operator-gate legs
  (`access-security.activation-write-operator-gate`) and card row D2.
- a documented no-automation lean-composition boot for manual runners → the dogfood
  harness is currently the only path for
  `platform-core.activation-ledger-registration-home`'s 503-turnaround leg. It boots a
  showcase-derived configuration that does not declare automation: the `automation`
  token is taken out of `requires`, and the app plugins that depend on the automation
  service are left out (`packaged-activation-ledger-reach`). Since #22301,
  `bootStack(showcaseStack)` composes what `os serve` composes, so it mounts automation
  whether or not the `automation` option is passed.

### 8e. Checked and CLEAN (so the next sweep does not re-derive)

- **E1's three-tier language landed verbatim** at `capabilities/integrations.mdx` and
  `build-without-code.mdx`; repo-wide, no unconditional "install then customize in
  Studio" claim remains in `content/docs`.
- **The dashboard overlay door exists** (`dashboard allowEnvironmentOverlay: true`,
  `packages/spec/src/kernel/metadata-plugin.zod.ts`) — the display-class item asserts
  the tier-1 promise on both view and dashboard.
- **`TenancyPostureSchema` is enumSource-pinnable** (direct inline `z.enum`, 3 members) —
  pinned on the operator-gate item. **`sys_metadata_activation.metadata_type` is NOT
  pinnable** (untyped `Field.text`, string-literal writers `'flow'`/`'action'`) —
  hand-enumerated on the row-contract item and flagged un-pinned.
- **No security-sensitive finding to withhold**: D16–D22 are admin-gated behaviors or
  disclosure-shape issues; nothing here discloses an unfixed privilege escalation.

## 9. Full sweep 2026-08-30 — five-angle re-audit at a286411 (framework) / 1e14d70 (objectui)

Ledger **221 → 260 items** (39 new, 13 revisions); `coverage.json` 31 kinds mapped, **0
waived** (the first sweep to start from a zero-waiver state — nothing to re-audit there,
so the stale-claims audit ran against `blocked` refs and item texts instead, and found
five: §9d/§9e). Five parallel read-only hunters (console UI · spec enums · routes/runtime
· built-in apps · docs claims), nine per-area writers. Cross-angle hits drove priority:
`fieldGroups[].visibleWhen` was found by three angles independently, the marketplace
install-local surface by four. What follows is what is NOT a checklist item.

### 9a. Product defects found while grounding (decide handling)

Each is captured inside a checklist item as an expected-fail probe or knownGap, so a run
records actual behavior instead of ticking green.

| # | defect | evidence | captured in | sensitivity |
|---|---|---|---|---|
| K1 | **KeyboardShortcutsDialog advertises dead accelerators.** Five listed keys have no handler anywhere (⌘/ focus-search, ⌘D dark-mode, N create, R refresh, ⌘E edit — repo-grep; only near-misses are page-scoped `r` in ApprovalsInbox and Ctrl+Shift+D debug); the sidebar row shows bare "B" while the binding requires ⌘/Ctrl+B; ⌘⇧O/⌘⇧S are advertised globally but their handlers are page-scoped to AiChatPage. A help surface teaching no-op keys. | objectui `app-shell/src/chrome/KeyboardShortcutsDialog.tsx` (only `?` handled); `components/src/ui/sidebar.tsx` | platform-core.keyboard-shortcut-surface (expected-fail probes) | UX-integrity — safe to file |
| K2 | **System-hub "AI Approvals" card is not gated on the AI surface, and its inbox is error-blind.** The card renders unconditionally while every sibling AI entry point gates on `useAiSurface`; the page polls `/api/v1/ai/pending-actions` every 5 s forever, and renders a "No actions waiting" empty queue beside the error alert on the open edition's 501 (the remedy message itself does surface — that half is fine). | objectui `SystemHubPage.tsx`; `AiPendingActionsPage.tsx`; `AiPendingActionsInbox.tsx`; `useAiSurface.ts` | ai.console-ai-surface-gating (expected-fail clauses) | UX-integrity — safe to file |
| K3 | **`fieldGroups[].visibleWhen` is inert in the console one day after landing.** #13030 (2026-08-29) shipped the key with "declared = enforced on day one", but BOTH objectui fieldGroups adapters drop it, so the object-level section predicate never reaches the renderer; a separate fail-direction drift exists between the spec (fail-closed) and the view-section renderer (fail-open). | spec commit 53dc739 vs objectui `plugin-form/src/fieldGroups.ts`, `plugin-detail/src/synth/buildDefaultPageSchema.ts`; `object.zod.ts` vs `TabbedForm.tsx` | records-forms.field-group-visible-when (console clause expected-fail at the exact adapter sites) | correctness — safe to file |
| K4 | **objectui external-datasource error UX drifted from the server.** The Setup federation UI's 503-detector matches the retired pre-#3843 string body while the server answers the sendError envelope (its own test pins the stale shape); and ValidationPanel's `DIFF_LABEL` covers 9 of 10 `SchemaDiffEntryKind`s — `'unreachable'` (emitted at `external-datasource-service.ts`) has no label. The #4115 class recurring until the next objectui spec-pin bump. | objectui `metadata-admin/external/api.ts` + `api.test.ts`; framework `external-datasource-routes.ts` | integration-system.external-schema-browser-ui (expected-fail + knownGaps) | correctness — safe to file |
| K5 | **Three raw-`getRawApp` route registrars remain unledgered** (D6/D22 class, and structurally invisible to the #7526 reverse-parity gate): the `/auth/me/permissions` + `/auth/me/localization` + `/me/apps` trio, `/api/v1/approvals/act`, and `/api/v1/webhooks/redeliver`. The trigger-api/metadata precedent (#11863/#11882) gives each such registrar a per-package ledger + conformance guard; these three never got one. (D22's `/automation/:name/clone` re-verified still unledgered at head.) | `plugin-hono-server/src/current-user-endpoints.ts,877,902`; `plugin-approvals/src/approvals-plugin.ts`; `plugin-webhooks/src/webhook-outbox-plugin.ts` | items now cover the routes' semantics (access-security.me-permissions-aggregation-parity, approvals.email-action-token-door, webhook-lifecycle rev 5); the ledger gap itself is this row | low — internal discipline |
| K6 | **Seed mode `replace` is declared≠implemented.** The spec sells it as "Delete ALL records, then insert" but the write arm is a bare insert whose comment says "caller should have cleared the table" — and no clearing caller exists anywhere. An ADR-0049 shape on the most dangerous member of the enum. | `packages/spec/src/data/seed.zod.ts` vs `packages/metadata-protocol/src/seed-loader.ts,2106` | platform-core.seed-mode-matrix (expected-posture clause — a run must not tick "deletion correctly scoped") | correctness — safe to file · **RESOLVED by #34791 (#34613):** `replace` and `insert` are retired at the schema — a parse refuses both with a prescription, and a load refuses a stored dataset carrying one alone; seed-mode-matrix rev 9 scores the refusal |

Two design postures recorded inside items rather than as defect rows: scheduled-report
dispatch is wired **fail-closed** at head (`reports-plugin.ts` passes
`resolveOwnerContext: undefined` pending ADR-0073 M2, so every live scheduled dispatch
takes the refusal arm — dashboards.report-schedule-dispatch-delivery asserts exactly
that, with a flip-to-live tripwire); and the theme provider resolves `system` once per
evaluation with no matchMedia listener (platform-core.theme-mode-persistence asserts
resolve-at-load only).

### 9b. Docs drift (PD#10 class — file as docs fixes, not checklist items)

- **`content/docs/references/api/export.mdx,168,185`** advertises `jsonl`/`parquet`
  formats and an async export-job vocabulary with **zero consumers** (see §9c); the live
  door serves exactly csv/json/xlsx and silently coerces any other `?format=` to csv
  (`rest-server.ts`) — a caller asking for the documented `parquet` gets a CSV
  with a 200.
- **`capabilities/approvals.mdx`** counts the dead `queue` style among "eight
  resolution styles" (#3508: resolves to **nobody**, designers must not offer it); same
  section says department expansion "optionally" includes sub-departments — the spec
  always includes all descendants.
- **`capabilities/integrations.mdx`** — "one-click record cloning": the server door is
  real, but **no objectui surface calls `data.clone`** (confirmed independently by the
  docs hunter and the records-forms writer). Say API/SDK, or ship the affordance.
- **`capabilities/views.mdx`** — "a default can be set per team": no per-team
  default-view mechanism exists anywhere in the UI spec.
- **`capabilities/automation.mdx`** — notifications "(in-app, email, chat)": registered
  channels are inbox/email/sms only (`messaging-service-plugin.ts,249,267`); a "chat"
  notify dead-letters honestly, but the doc sells it as a delivery channel.
- **`capabilities/index.mdx,33`** — HotCRM "one-click install from the Marketplace":
  the install door exists, but whether the public catalog lists HotCRM is unverifiable
  in-repo — **maintainer check**, not asserted drift.

### 9c. Declared-but-inert surfaces (ADR-0049 enforce-or-remove candidates — none got items)

- **The whole async export-job surface** — `packages/spec/src/api/export.zod.ts`
  (`ExportFormat` incl. jsonl/parquet, `ExportJobStatus`, job request/response): no
  `.parse` site, no route, no producer; published by the export.mdx page above.
- **`ConcurrencyPolicySchema`** and its neighbor **`ScheduleStateSchema.status`**
  (`automation/execution.zod.ts,411`): exported, referenced by nothing.
- **`driver-nosql.zod.ts` enum family** (consistency/read-write concerns/index/sharding):
  `driver-mongodb` exists but no stock boot or fixture uses it — non-testable open-side.
- **`sys_notification_subscription` Setup grid** — declared-inert by its own docstring
  (#9807: no `'subscribers'` audience member, nothing reads the rows).
- **objectui collaboration presence is unwired** (`PresenceAvatars` mounts but
  `useRecordPresence` resolves `[]` — no `PresenceProvider` host anywhere; `LiveCursors`
  and `CommentThread` have zero consumers); `OnboardingWalkthrough` is a deliberate null
  stub.

### 9d. Resolutions of earlier sections (append-never-rewrite rule)

- **§7c's `datasource.checkOnBoot` design note is RESOLVED** — #13149 (2026-08-29) made
  the flag enforced (`external-validation-plugin.ts` drops opted-out rows before
  any verdict, with a named skip line); integration-system.external-schema-drift-gate
  rev 2 now asserts the positive instead of the finding.
- **§7b's `admin-routes.ts` row is half-resolved**: the "no such consumer exists in
  objectui" clause is now stale — objectui ships a live Setup → Datasources consumer of
  the federation routes (`metadata-admin/external/api.ts`). The comment-accuracy question
  it raised should be re-checked against that consumer before any cleanup edit.
- **§8a D16 is FIXED** (#12457): `setup-nav.contributions.ts` ships
  `nav_packaged_automation`, pinned by `setup-packaged-automation-nav.test.ts`;
  automation.setup-packaged-automation-board rev 2 inverted its expected-fail nav clause
  to a positive assertion.
- **Two checklist items were filing-false-findings stale and are fixed in this PR**:
  api-backend.route-ledger-live-parity (claimed /api/settings and /api/v1/datasources
  are unledgered — both have ledgers + conformance tests now; rewritten to the real
  **11-ledger** universe) and integration-system.datasource-admin-lifecycle (same
  "unledgered" claim, plus its "always-available static catalog" wording predating the
  #9391/#9593 uniform auth floor).
- **§9c's `sys_notification_subscription` Setup grid row is RESOLVED** — retired by
  #24923 (maintainer ruling D on #24770): the object, its Setup nav item and its
  translations left service-messaging, its name left the platform-object registry, and
  the table stays in place untouched (ADR-0087 semantic entry
  `sys-notification-subscription-retired`; ADR-0030 amended 2026-10-20).

### 9e. Blocked-item re-audit

- **UNBLOCKED: identity-auth.oauth-app-consent-loop** — its "no stock oidcProvider flow"
  claim conflated the platform-as-provider (what it tests, and which mounts by default:
  `resolveOidcProviderEnabled` follows the MCP default TRUE) with an external IdP (what
  `linked-accounts-social` genuinely needs — that one stays blocked). Every citation
  verified before flipping; rev 2.
- **RE-PRICED: approvals.quorum-m-of-n** — the showcase now ships a real quorum flow
  (`showcase_committee_quorum`, 2-of-3), so the remaining unblock is **one seed line**
  (give Ada `finance` or `legal` → a live 2-of-2; a third distinct holder completes
  2-of-3), not the "showcase design call pending" the old ref claimed; rev 3.
- **Still blocked, re-verified at head**: approvals.sla-escalation (clock-control harness
  — `timeoutHours` min 1, `runEscalations()` reads `this.clock`, no HTTP door injects);
  access-security.no-active-org-session-semantics (unchanged; #13180/#13181 are new
  adjacent instances of its fail-closed doctrine, noted on the item);
  records-forms.import-job-undo-cancel (`import-console-undo.spec.ts` still self-skips
  without `IMPORT_CONSOLE_LIVE=1`); identity-auth.linked-accounts-social (external
  social/OIDC IdP genuinely required).

### 9f. Checked and CLEAN (so the next sweep does not re-derive)

- `data.mdx`'s "days until close date" formula claim is deliverable via
  `daysBetween(today(), x)` — the build gate refuses only raw date arithmetic; NOT drift.
- MCP "on by default at /api/v1/mcp" matches `serve.ts`.
- Flow wait `eventType` members deliberately collapse to one suspend-with-correlation
  branch (`wait-node.ts`) — no variants matrix owed; flow boundary events stay
  waived-with-reasons in the node matrix.
- objectui's `FeedFilterMode` imports from spec (`RecordActivityTimeline.tsx`,
  objectui#5969 two-directional pin) — an earlier hand-local-type drift concern is moot.
- The two previously item-unreferenced live objectui e2e specs
  (`console-boot-indicator.spec.ts` #2628, `console-rendering.spec.ts`) are now cited on
  platform-core.boot-health rev 5 — no orphan e2e specs remain.
- `service-knowledge` is composed by no shipped boot path — ai.mdx's "Knowledge answers"
  rides the commercial assistant per that page's own closing note; nothing open-side to
  test.
- cloud-connection's bind family and the marketplace browse proxy are control-plane
  coupled; the offline arms are now covered
  (platform-core.marketplace-install-local-lifecycle / marketplace-console-honesty),
  browse legs blocked(environment/network) honestly.
- Stage machines (`state_machine` rule + meta legal-next-states), dashboards `compareTo`,
  and backup-restore.mdx were each re-checked: covered / no runtime surface promised.

### 9g. Fixtures worth adding (would un-block clauses recorded as knownGaps)

Showcase one-liners: a `unique: true` field; a `fieldGroups[].visibleWhen` specimen; an
authored `deleteBehavior: 'restrict'` spelling; an `approvalStatusField` declaration on
one approval flow; the Ada `finance`/`legal` position line (§9e). Boot recipes: a
zero-user boot (`--no-seed-admin`, fresh DB) for the owner-bootstrap item; a
verification-enabled boot; an `OS_TENANCY_POSTURE=group` boot (also unblocks §8d's
operator-gate legs); a configured-`AuditPlugin` boot (the read-audit doc's own snippet).
Harnesses: an echoing upstream stub for connector auth kinds; a drifted scratch-DB recipe
for autoMigrate; a second verified non-grant user for the owner-email anchor's entitled
leg; scratch active approver flows + `sys_team` seeds for the resolution matrix. The
compiled install-local artifact already exists in-repo (`examples/app-crm` build).

### 9h. Security note

Nothing withheld from this PR. The three new auth-adjacent items
(access-security.platform-owner-email-anchor, approvals.email-action-token-door,
access-security.me-permissions-aggregation-parity) assert **shipped guards** already
public in their issues/ADRs; K1–K6 are UX/correctness/discipline findings; no unfixed
privilege escalation is disclosed anywhere in this sweep.

## 10. Scoped sweep 2026-09-04 — the REST-config coverage kinds (#14961)

A **scoped** sweep, not a full one: `check:platform-checklist` was red on `main` with
five capability ledgers UNCLASSIFIED, and the question was "does the checklist cover
these?" rather than "what else is missing?". SWEEP.md permits the scoped shape — run the
relevant angle only — and this run used **angle 3 (routes & runtime)** against
`packages/rest`, `packages/spec/src/api/rest-server.zod.ts` and the five liveness
ledgers. ⚠️ **It was executed SEQUENTIALLY by one reader** (no sub-agent tool in the
session), which SWEEP.md allows as a degraded path with a declaration: the items authored
below stand on their own evidence, but this run supports **no** claim that nothing else
is missing in these areas.

Ledger **260 → 264 items**; `coverage.json` 31 → **35 kinds mapped, 1 waived** (the first
waiver since the 2026-08-17 re-audit reached zero — see §10d for why it is not a
regression to zero-waiver discipline). What follows is what is NOT a checklist item.

### 10a. The kind set had already drifted when the card was dispatched

The card (#14961) names four kinds, measured at `ca3fd4b1` on 2026-09-03. On
`6f944589` (2026-09-04) the gate reported **five**: `realtime_subscription` was enrolled
the same morning. The card's own triage anticipated exactly this ("re-run the gate on
today's `origin/main`: the four kinds may have moved"), and the gap between filing and
dispatch was under 24 hours. ⭐ That is the sharpest available argument for **#11730**
(this gate has no reporting channel): the population it audits drifts faster than a
maintainer-triggered run observes it, and here it drifted *inside the lifetime of the
card filed against it*. Recorded, not acted on — the channel question is #11730's.

### 10b. Product / design findings (decide handling)

| # | finding | evidence | captured in | handling |
|---|---|---|---|---|
| E1 | **`metadata.endpoints.items` gates four routes, three of which its declared meaning does not cover** — its `describe()` says "GET /meta/:type — List items of type", and it also gates `GET {prefix}/diagnostics`, `GET {prefix}/_drafts` and the **`POST {prefix}/_migrate-stored` write door**. An operator switching off a listing read silently disarms a migration door and the cross-type spec-validation sweep. `endpoints.item` is milder but the same shape: it also takes `{prefix}/book/:name/tree`. | `packages/rest/src/rest-server.ts#registerMetadataEndpointsInner` (four `endpoints.items` gates, four `endpoints.item` gates) vs `packages/spec/src/api/rest-server.zod.ts#MetadataEndpointsConfigSchema` (one route named per switch) | api-backend.rest-metadata-config-contract (a clause requires the run to ENUMERATE each switch's real radius) | design/docs — filed as #15542, **RULED and closed**: every `endpoints.*` switch now gates exactly the face its name states. The whole-store family (`/diagnostics`, `/_drafts`, `POST {prefix}/_migrate-stored`) moved to a new key `maintenance`; `items` is down to its one declared mount; `item` gained the per-item `PUT`/`DELETE` and the history family it never gated (the converse mismatch, filed as #15854 and landed in the same PR); all four `describe()` strings now enumerate their mounts. ⛔ The checklist clause is **kept**, not retired — the run still ENUMERATES each switch's real radius from a route-table diff, and `areas/api-backend.json` revision 2 carries the new expected sets. |
| E2 | **No shipped boot path authors `RestServerConfig` at all.** `os serve` constructs the REST plugin with a fixed config (only `enableProjectScoping` / `projectResolution` are threaded) and the dev plugin calls `createRestApiPlugin()` with none, so `crud` / `metadata` / `batch` / `routes` are reachable only from embedder code — through the one real door, `createRestApiPlugin({ api })`. ⚠️ **This row used to name a second door, `createHonoServerPlugin({ restConfig })`; no such function exists** (definition probe: zero across the tree, against a positive control that finds `createRestApiPlugin` at `packages/rest/src/rest-api-plugin.ts#createRestApiPlugin`). `HonoServerPlugin` is a class whose `restConfig` option has one reader taking `api.basePath` for the SPA fallback, and it never constructs a REST server. Corrected 2026-09-08 with #15543. A deployment cannot set `batch.maxBatchSize`, move `crud.dataPrefix`, or opt out of ADR-0106 D8 masking without embedding. | `packages/cli/src/commands/serve.ts` (the fixed construction) · `packages/plugins/plugin-dev/src/dev-plugin.ts` (no config) | the three config items' `knownGaps` — every non-default clause is scored `oracle: test` in a harness, and the run record must say so instead of claiming a reconfigured deployment | capability gap — filed as #15543, **RULED 2026-09-07** (director seat, summon #17, decision batch #2, maintainer verbatim 「同意」): the keys **stay** and keep their runtime reads; threading a config through is not taken (a new authorable surface for no measured demand, and blocked on #15542) and retiring them is refused (they have an embedder consumer). ⇒ **This is a recorded posture, not an open gap**, so the harness scoring in the three items' `knownGaps` is the permanent method, not a workaround pending a fix. The reachability answer is now written down in two places instead of being re-derived per run: the schema docblocks (`packages/spec/src/api/rest-server.zod.ts` → WHO CAN WRITE THIS CONFIG, plus a per-sub-object line on `crud` / `metadata` / `batch`) and a per-key REACHABILITY row in `packages/spec/liveness/{crud,metadata,batch}_endpoints.json`. ⚠️ Re-derived while closing this, and the correction is about WHERE, not whether. The card and the ruling cite `batch.maxBatchSize`'s docblock as calling the cap *"deployment policy"* and attribute it to `packages/spec/src/api/rest-server.zod.ts`; the phrase **does not occur in that file** (control: `maxBatchSize` occurs there 3 times, so the zero is a real zero). It **does exist**, verbatim, in the REST server: *"The cap is deployment policy — `RestServerConfig.batch.maxBatchSize` (1..1000, default 200)"* at `packages/rest/src/rest-server.ts#enforceBatchSize`. ⇒ **The ruling misattributed the sentence to the wrong file; it did not invent it.** That carrier is real, is the same defect class, and is **owed to a successor card in `domain:rest`** — this PR does not touch `packages/rest`. Inside `packages/spec/src/api/rest-server.zod.ts` the population is: `metadata.maskObjectFields`'s `false` *"opts this server out"* (the ruling's one correctly-placed citation), plus a carrier the card missed entirely, `api.enableSearch` (*"Deployment-wide switch"* in its docblock and *"deployment-wide search opt-out"* in its `describe()`), which `os serve` does not forward either. Both are repaired here. |
| E3 | **The MOUNT half of every sub-config switch is unpinned.** `packages/rest/src/rest-sub-config-parse-not-cast.test.ts` pins what a switch normalizes to, and `rest-batch-size-cap.test.ts` pins the cap's effect; nothing asserts that a `false` switch removes its route from the table `getRoutes()` returns. The declared-not-enforced direction — a switch that normalizes correctly and gates nothing — is exactly what no current test would catch. ⚠️ The card said **nine** switches; re-measured on `cc5b3dd0c27` the mount-gating population is **nineteen** — the twelve sub-config switches the card enumerates (its own list adds to twelve, not nine) plus the seven `api.enable*` gates in `registerRoutes`, which are the same seam and were equally unpinned. | the two test files above; the gates live in `registerCrudEndpoints` / `registerBatchEndpoints` / `registerMetadataEndpointsInner` / `registerRoutes` | the three config items (the mount clauses, each with the gap named in `knownGaps`) | test gap — filed as #15544, **closed by `packages/rest/src/rest-config-mount-table.pin.test.ts`**: all nineteen gates pinned as a set difference against the all-true baseline, each with its presence twin (**twenty** since #15542 added `metadata.endpoints.maintenance`; the pin's §0 count moves deliberately with each switch added or retired). ⚠️ This row used to end that the three config items' `knownGaps` still said the harness was the only observation (refresh pending, `areas/api-backend.json` held by another branch) and that only `rest-metadata-config-contract`'s `automated.ref` named this pin, the other two still owed; **paid 2026-10-19 with #24649** (`cc95f5e63e`) — `rest-crud-config-contract` and `rest-batch-config-contract`, revision 3 each, name this pin in `automated.ref` and say in `knownGaps[1]` that the mount half is pinned, so all three config items cite it and nothing in this row is owed. |

### 10c. Checked and CLEAN (so the next sweep does not re-derive)

- The **cross-object `POST {basePath}/batch` is deliberately NOT under
  `batch.enableBatchEndpoint`** — the switch gates only the per-object
  `POST {dataPrefix}/:object/batch`. Reading the cross-object door as evidence about the
  switch is the trap; recorded as a `negative` on the batch item rather than as a defect.
- **All four per-object bulk gates are ANDs with a protocol member**
  (`operations.createMany && this.protocol.createManyData`, and so on), so an absent
  mount has two possible causes and the route table alone cannot tell them apart. Correct
  as designed; the item drives both legs separately.
- **`operations.list` gates two mounts** (the collection GET and `POST /:object/query`);
  the query door has no switch of its own. Deliberate, not drift.
- **`crud.dataPrefix` and `metadata.prefix` each move their mounts AND their `/discovery`
  advertisement together** (`registerDiscoveryEndpoints` builds `routes.data` /
  `routes.metadata` from the same values) — ADR-0076 D12 holds here; asserted positively
  on both items rather than left as an assumption.
- **`routes: {}` still constructs** and an unknown key inside a sub-object is stripped —
  the non-strict parse that is the whole reason the retired keys are tombstones rather
  than deletions. Both are controls on the route-generation item.

### 10d. The one waiver, and what retires it

`realtime_subscription` is **waived**, and the reason is written out in `coverage.json`
rather than summarized here. The short form: `SubscriptionSchema` is a transport-protocol
declaration with zero runtime readers (its ledger records every property `dead` at a
same-day census, and the shipped in-memory adapter reads a different type entirely), and
there is nothing to connect to — `GET /api/v1/discovery` advertises realtime
`enabled: true` with `handlerReady: false` and no realtime route, which is the open
decision **#14646**. An item authored today could only assert absence.

⚠️ **This does not reopen waiver-as-exemption.** SWEEP.md's running total is 6 of 6
waivers ever written turned out stale, and every one of those claimed "no independent
runtime behaviour" about a surface that had some. This one claims the opposite kind of
thing — that the *reader* is missing, measured by a census that names its method and
scope — and it names both of its exits: #14646 mounting a transport (author items, flip
to `items`), or ADR-0049 retiring the schema (the ledger goes, and the ratchet reports
this entry as an ORPHAN to delete). **Re-audit it next sweep like any other waiver.**

### 10e. Note on the gate's own self-test

The card and its triage quote `--self-test: 141 assertions` (from `ca3fd4b1`). On
`6f944589` the same command reports **176** and exits 0. Nothing in this sweep touches
the gate script; the growth is the gate's own, between the two dates. Quote the count
from the run you actually made — this ledger's own history is the argument for that.

(The one `scripts/` edit this sweep does make is additive and the gate asked for it: §10
is the first FOLLOW-UPS section to carry symbol anchors, so
`scripts/checklist-symbol-anchor-baseline.json` gains a `FOLLOW-UPS.md` floor at the
count `--anchor-census` measured. Adding a floor for a newly-anchored file is not
lowering one — that stays maintainer-only.)

## 11. Scoped authoring 2026-10-08 — cross-cutting UX conventions (maintainer-directed)

**Not a sweep.** The maintainer directed three conventions onto the ledger so that every
run checks them, verbatim: 「写进测试清单：把这些原则加到 docs/qa/platform-checklist/，例如"每个写操作都有反馈""每个禁用控件都说明原因""不对用户显示机器名"。这样以后每轮测试都会检查。」
They live in one new area, `areas/ux-conventions.json`:

- `ux-conventions.write-feedback` — every user-initiated write answers visibly; success
  names what changed, a refusal says why, a no-op claims nothing; Undo restores where offered.
- `ux-conventions.disabled-control-reason` — every disabled control shows its reason on
  hover and on keyboard focus, and exposes it as an accessible description.
- `ux-conventions.labels-over-machine-names` — where a label exists users see it; machine
  names, raw ids and spec paths appear only as secondary text.

Ledger **276 → 279 items**; `coverage.json` untouched (a convention belongs to no
metadata kind). ⚠️ **Executed by one reader, sequentially**, grounded in a source reading
on `main` and the 2026-10-07 browser QA pass on the showcase boot (objectstack
`879bd38c`, objectui `179f6fe9`). No hunter angle was run, so this section supports
**no** claim about what else is missing.

### 11a. Expected-fail rows on stock — already carded: score FAIL, cite the card, never re-file

| # | item · variant | observed 2026-10-07 | card |
|---|---|---|---|
| F1 | write-feedback · Invite User | the action declares successMessage 'Invitation sent'; nothing was shown while the sys_invitation and sys_email rows were written | objectstack-ai/objectui#11817 |
| F2 | write-feedback · Studio publish | no success confirmation; only the header flips to "No drafts pending publish" | objectstack-ai/objectui#11807 |
| F3 | write-feedback · inline edit no-op | "1 row modified · Save All (1)" after a click with no value change | objectstack-ai/objectui#11816 |
| F4 | disabled-control-reason · Archive | disabled in both placements with no title, tooltip or aria-describedby | objectstack-ai/objectui#11811 |
| F5 | labels · Explain access, permission-set list, nav editor, Changes panel | raw user id as the principal; machine names where labels exist | objectstack-ai/objectui#11862 |
| F6 | labels · Profile | the auth library's raw user.role ("user") for the platform admin | objectstack-ai/objectui#11866 |
| F7 | labels · flow Node Type select | raw snake_case node types | objectstack-ai/objectui#11778 |
| F8 | labels · banners | raw Zod paths, class names and tracker ids in author-facing refusals | objectstack-ai/objectui#11785 |

### 11b. Decisions for the maintainer

- **Priority.** The three items are authored **P1**. A release sweep selects
  `since == vN` ∪ every `P0` ∪ the items whose `source` cites a release PR ("How a release
  sweep works" in README.md), so a P1 item runs when a run selects `area:ux-conventions`
  or `priority:P1` — not automatically in every release sweep. Raising them to **P0**
  makes them release-gating smoke, which is the literal reading of 「以后每轮测试都会检查」;
  that is the maintainer's call, not an author's.
- **Undo.** Scored only where a surface already offers it (record edit). Which other
  writes should offer Undo is a product decision with no card yet.
- **Direct manipulation.** A kanban card landing in its new column is accepted as its own
  success feedback; no toast is required. Say so if a toast is wanted there too.

### 11c. Note on `since`

`since: "v17.7"` records the release in which the ledger began checking these
conventions; the surfaces they sample predate it.

## 12. Scoped authoring 2026-10-27 — the Studio QA run #26715 (checklist-author, one hunter)

**Not a full sweep.** One hunter only: the Studio QA run #26715 (framework `3fcafcd3`) —
four pillar cards, two gap-fill cards and the coordinator — whose checklist-accuracy
findings and uncovered capabilities were authored by one writer, sequentially, and re-read
at `43731031`. No other SWEEP.md angle was run, so this section supports **no** claim about
what else is missing.

- **Accuracy fixes** to 12 `studio-authoring` items; each item's own `history` row says
  what changed and why.
- **23 new items**, all `active`, `since: "v18"`. Where the run found the capability broken,
  the clause is written against the correct behaviour and the item's `knownGaps` names the
  card or the run record: #26705 (held edits lost on departure), #26707 (draft and editor
  verdicts disagree with the publish verdict), #26708 (an uninstalled package id is
  accepted), #26711 (the view envelope strips unknown keys), #26712 (`app.hidden` rewritten
  to `_unpublished`), #26718 (`restrict` overridden by a master-detail cascade), #26719 (a
  chart view accepts another object's dataset). Defects the run recorded that had no card
  number when the items were written are cited as "recorded by QA run #26715".
- **`coverage.json`**: the new items are mapped to their kinds, and the `picklist` waiver was
  re-audited and replaced by items — its premise, "no runtime reads a picklist", no longer
  holds; the entry's `$comment` says what the mapping does and does not claim.
  `realtime_subscription`, the one remaining waiver, was **not** re-audited by this pass.

### 12a. Not checklist items — for their owners

- **Liveness ledger drift** (the gap-data card): `field.settledWhen` is graded `planned` in
  `packages/spec/liveness/field.json`, yet on a `dueLike` date it changes the served
  console's overdue styling. It belongs to the liveness ledger, outside this directory. The
  card's second ledger finding — "`object.tenancy` has no ledger row" — does **not** hold:
  `packages/spec/liveness/object.json` carries `tenancy.children.enabled` as `live`
  (re-read at `43731031`). No action.
- **The jsdom pin spelling** `pnpm --filter @object-ui/PKG exec vitest run FILE`, written in
  several items' `knownGaps` and in RUNNER.md's objectui-pinned-automation fact, does not
  reach the `ui/` workspace config for `@object-ui/app-shell`, which has no vitest config of
  its own (its `test` script is `vitest run --root ../.. packages/app-shell/`). QA run #26715
  measured the working form for one pin only — from `ui/`, `pnpm exec vitest run --root .
  FILE` — and only that item (`packaged-automation-studio-lock`) was corrected. The other
  texts need a measured run before they change.
- **Explain access** was listed as uncovered by the Access card; Studio's Access pillar
  already drives it in `access-security.record-access-explain`, so no item was added.

### 12b. Re-verification on takeover, 2026-10-28 (`main` `3230bdbf`)

§12 was written against `43731031`. Before landing, the branch was merged with `main` and
the 35 items were re-read at `3230bdbf`. Every card §12 names as broken is now **closed as
fixed**: #26705 (PR #26839, PR #26927), #26707 (PR #26856), #26708 (PR #26920), #26711
(PR #26851), #26712 (dbf7e04a, which was already an ancestor of `43731031`), #26718
(PR #26864, PR #26930) and #26719 (PR #26842, PR #26906). Several defects that §12 cited
only as "recorded by QA run #26715" have also been fixed since, through their own cards.
For each affected item, the `fixtures.knownGaps` entry that said "FAILS TODAY" was removed
or narrowed to what still fails. The clauses were left unchanged as the correct behaviour,
and each item has a `history` row naming the fix. Three items still carry a
half that fails today, with no open card:
`flow-edge-type-authoring` (the Studio Automations pillar shows no draft verdict),
`summary-field-authoring` (an unconfigured summary is saved, not held; sum and avg offer
non-numeric fields) and `expression-editors` knownGaps[4] (the RLS editor reads 'Valid
CEL' on a formula-field predicate). These three were read from source, not measured.
`app-and-nav-properties` scores acceptance[5]'s `requiresObject` cell as not judged:
neither Studio nor Setup edits that key, and no ruling says Studio must.

## 13. Scoped re-point 2026-11-02 — the Setup-designer items to the Studio door (#28579 slice 1, ADR-0146 N-29)

**Not a sweep, and no new items.** Sixteen named items were re-measured against `main`
(`dfbe34d887`) after N-28 (#28818, with #28785) and N-30 (#29264), using the measured notes
on #28579 (QA runs #28981, #29002, #29124) as inputs. Each changed item's `history` row says
what moved and why. Left untouched, with the reason in the slice's report:
`integration-system.external-datasource-federated-read` and `external-schema-browser-ui`
(the datasource is the one metadata type ADR-0146 D1 keeps in Setup, and its routes still
render there) and `platform-core.packaged-object-extend-only` (API-only; both write doors
answer as before).

### 13a. Transitional, and why

- **`studio-authoring.packaged-display-class-direct-edit`** carries `blocked`
  (`dependency`, #28579 slice 2), and **`studio-authoring.org-override-registry-gate`**
  scores acceptance[1] and [4] `blocked(dependency)`: both prove a package-less overlay on a
  packaged view or dashboard, which #28850 closed (403 `NOT_OVERRIDABLE` naming the
  `.custom` pair). The replacement — Customize as a declared override in the pair, and
  Restore package original — is slice 2's new items.
- **The switched-off sentence's remedy** in `api-backend.packaged-action-disabled-dispatch`
  and `automation.packaged-flow-disable-durable`: see 13b. The clauses keep the served text.

### 13b. Product finding — reported, not filed here

- `describeTurnedOffPackagedItem` (`packages/types/src/packaged-item-turned-off.ts`), the one
  sentence the `ACTION_DISABLED` and `FLOW_DISABLED` 409s read, still tells the end user an
  administrator can turn the item on again "under Setup › Packaged automation" (and, for a
  flow, "copy it there under a new name"). That page is retired (ADR-0146 D4/D11): an
  action's switch is Setup › Packaged actions, and a flow's switch and Save as new are on the
  flow in Studio. The finding is in the slice's report for the seat to card.

### 13c. Other items still naming a retired Setup door (outside this slice's list)

`platform-core.metadata-authoring-roundtrip` steps[7] and `studio-authoring.record-page-roundtrip`
steps[0]/[3] (`/apps/showcase_app/metadata/page/…`), `studio-authoring.permission-matrix-editor-ux`
steps[0] (`/apps/com.objectstack.setup/metadata/permission/…`) and
`automation.packaged-flow-subflow-disable-refusal` steps[7] (the retired Setup
packaged-automation page as the UI half). Those Setup URLs redirect to Studio since #28818,
so the items still reach a page; their text was not re-measured here.

## 14. Scoped authoring 2026-11-02 — the ADR-0146 promises as items (#28579 slice 2)

**Not a sweep.** One item per promise ADR-0146 shipped, each read from source at `main`
(`eb123b7ccc`) and citing the card that landed it, plus the carry-overs from §13. Each item's
`history` row says what it is and why.

- **New:** `studio-authoring.package-customize-restore-display` (N-17: view, dashboard and
  report, from Customize to Restore package original), `automation.package-flow-override`
  (N-11/N-18/N-22), `studio-authoring.package-extension-field-c` (N-23c),
  `platform-core.customization-pair-ensure-door` (N-13/N-14),
  `cli.packageless-overlay-ceremony-and-close` (N-16a/N-16b),
  `studio-authoring.package-customization-counts-and-marks` (N-24/N-26b) and
  `platform-core.setup-metadata-redirects-to-studio` (N-28).
- **Extended, not twinned:** `studio-authoring.access-permission-set-lifecycle` takes New
  similar on a packaged set (N-20b) as steps[6] and acceptance[5].
- **§13a resolved:** `studio-authoring.packaged-display-class-direct-edit` is retired, with
  `supersededBy` the new display item (its retiredReason maps each clause). The dashboard
  leg moves from the platform's `system_overview` to the showcase's
  `showcase_ops_dashboard`. `studio-authoring.org-override-registry-gate`'s open side is now
  the declared override from `com.example.showcase.custom`, so its transitional knownGap is
  gone. The two §13b clauses are untouched: their knownGap waits on #29374.
- **§13c resolved:** the four items there now name Studio's landing URL instead of the
  retired Setup page. `platform-core.metadata-authoring-roundtrip` acceptance[4] also stops
  saying a packaged view "accepts" a package-less overlay. Its verify already read the
  writable-package save, and that verify is unchanged.

### 14a. The live browser journeys are slice 3's

Every new item's `automated.ref` names the unit and integration pins that hold the contract,
and none of them drives a live deployment. Four items say in `automated.ref` that no e2e spec
walks the browser journey yet, which #28579 slice 3 owes: customize/restore display, the
`__c` extension field, counts and marks, and the flow override. The ensure door, the
ceremony and the redirects are API, CLI and URL contracts, and their live leg is the run's.

### 14b. Measured from source — the pair's uninstall refusal is unreachable for a read-only base

`DELETE /api/v1/packages/:id` runs `requireWritablePackage`
(`packages/runtime/src/domains/packages.ts`) before `assertPackageUninstallable`
(`packages/objectql/src/registry.ts`). So a booted or system/cloud base, such as the showcase,
answers **422 `WRITABLE_PACKAGE_REQUIRED`** and the pair is never asked. The 409
`RESOURCE_CONFLICT` that names the pair and its export URL is reached only for a writable
base whose pair is installed. `platform-core.customization-pair-ensure-door` scores both:
409 on a writable QA base with an exported pair, and 422 on the showcase.
`packages-uninstall-refuse-before-mutate.test.ts` pins the order. A live spec (slice 3) that
expects 409 when uninstalling the showcase will fail. Reach: source-read, not measured live.

### 14c. Product finding — reported, not filed here

Studio's landing still describes the D11-closed model. `engine.studio.landing.description`
and `readonlyHint` (`ui/packages/i18n/src/namespaces/studio/en.ts`, rendered by
`BuilderLanding.tsx`) tell the user to "customize them with an environment overlay".
`BuilderLanding.environmentOverlayCopy-12171.test.ts` pins that phrase. The door is now
Customize, which writes into the base's `.custom` pair. Reach: source-read only. The finding
is in the slice's report for the seat to card.

## 15. Scoped run 2026-11-02 — the live journey and the first run of the ADR-0146 items (#28579 slice 3)

**Not a sweep.** This slice adds one live spec, `ui/e2e/live/studio-customize-journey.spec.ts`,
and makes one checklist-test run over §14's seven new items on a fresh showcase built from
`main` `128681f4`. The run record is the slice's `qa-run` issue. The spec walks a view's
Customize, Restore package original, Add field `region__c` and the uninstall refusal on the
read-only showcase. It sits in the required `Live E2E UI` job's allowlist. Three items name it
in `automated.ref`: the display item's view variant, the `__c` item and the ensure door's 422.
The flow override, the counts and marks, the redirects and the ceremony have no live spec, so
§14a still holds for them. `studio-authoring.access-permission-set-lifecycle` gains an
`automated` block that is scoped to acceptance[5].

### 15a. Assertion defects — fixed in this diff, each a revision with its history row

- `studio-authoring.package-customization-counts-and-marks` acceptance[2] said a writable
  package is never asked. The All metadata area does ask every package except a pair, and its
  own pin asserts that read. Only the landing asks for read-only bases alone.
- `platform-core.setup-metadata-redirects-to-studio` had three gaps:
  - It did not count the console's app-segment rewrite (`/apps/setup` →
    `/apps/com.objectstack.setup`). With the canonical segment typed, a metadata URL reaches
    Studio in one hop.
  - A package leg's object item opens its Data pillar (ADR-0146 D1), and the item did not
    allow for that.
  - Its datasource clause named the jsdom stubs' test ids instead of the real pages.
- `studio-authoring.package-extension-field-c` steps[6] named an object without the package's
  namespace prefix. The server answers that with 422 `NAMESPACE_PREFIX` before the `__c` judge
  runs.

### 15b. Product findings — reported, not filed here

Each one is in the slice's report for the seat to card. The reach shown is the one measured on
the run's boot.

1. **The base's export carries a dashboard or report override.** After a published override of
   `showcase_ops_dashboard` (or `showcase_hours_by_status`) in `com.example.showcase.custom`,
   `GET /api/v1/packages/com.example.showcase/export` holds the item with the edited label and
   the `overrides` key, instead of the base unchanged. A view override does not leak this way.
   This contradicts ADR-0146 D8's export rule. D8 also says the export of the app's surface
   serves the override, and the ADR has to say which export each rule means. It fails
   `studio-authoring.package-customize-restore-display` acceptance[4]. It was reproduced through
   Studio and over the API.
2. **A published base-field patch is not served on the object.** A label in the extension's
   `fieldPatches` shows only on `/meta/object/showcase_task/layers`. The read naming no package,
   the read naming the base, and the list all serve the shipped label. This contradicts D10 and
   `registry-extension-field-patches.test.ts`, which pins every read serving the patch. Reach:
   any `fieldPatches` label on `showcase_task`. It is an off-clause probe of the `__c` item.
3. **Studio's cross-package list of a type cannot be opened.** Typed directly, even with
   `?package=all`, `/studio/~all/metadata/object` and `/studio/~all/metadata/flow` are rewritten
   to `?package=com.example.showcase` and then to that package's leg. The cause is the `?package=`
   repair in `ResourceListPage.tsx`, which runs whenever the area names no package. It fails the
   redirects item's acceptance[0] (for `/apps/setup/metadata/object`) and acceptance[3] (the
   package-less Packaged automation bookmark).
4. **Studio does not know a system-scope package is read-only.** `parsePackages` drops system
   and cloud packages, so `com.objectstack.plugin-auth` opens with no read-only chip and no
   Customize. An edit to `system_overview` is refused with 403 `NOT_OVERRIDABLE` in an alert. Over
   the API, that dashboard is customizable in its pair: ensure answers 201 with namespace
   `sys_custom` and `^3`, the declared PUT and the publish land, and the reads serve the override.
5. **The uninstall refusal's remedy describes the closed model.** The 422
   `WRITABLE_PACKAGE_REQUIRED` text (`CUSTOMISE_BESIDE_REMEDY` in
   `packages/runtime/src/domains/packages.ts`) still says to save an item under its own name.
   Since D11 that package-less save is refused with 403. Reach: `DELETE
   /api/v1/packages/com.example.showcase`.
6. **The pair's extension has no name in the list.** The All metadata `object_extension` list
   draws the pair's extension row with "—" in the name column. This is a display issue only.

## 16. Scoped sweep 2026-11-10 — themes 1 and 3 since 18.3.0 (#32019, epic #32022 M1)

**Not a full sweep.** One writer worked sequentially, with no hunter subagents. The scope is
the epic's theme 1 (ADR-0150 package namespaces) and theme 3 (AI service accounts and
identity), read from source at `60f8149e` against the 18.3.0 subject `83d7e4ae`. The pass
enumerated the PRs of those two themes that landed since 18.3.0. It then ran three of the six
SWEEP.md angles on what they touched:

- angle 3: the route ledgers (`route-ledger.ts`, `auth-route-ledger.ts`);
- angle 2: the spec and objectql constants that bound each refusal (the refused literals, the
  one-holder, co-owner and read-by-package type lists), used as `variants`;
- angle 5: ADR-0150 and ADR-0151 against what the runtime serves.

Angles 1, 4 and 6 (console surfaces, built-in apps, the design system) were not run. The one
browser clause is the SSO Providers record. So this section supports **no** claim about what
else is missing. No live run was made: every clause is read from source, and each item's
`automated.ref` names the pins that hold it today.

- **25 new items**, all `since: "v18.4"` except the one `planned` item, whose `since` is
  `null`: a planned item's `since` is a target release, and none is chosen.
  - Theme 1, 17 items (16 active, 1 planned):
    - `api-backend.meta-qualified-item-read`, `api-backend.actions-namespace-address` and
      `api-backend.automation-namespace-address`;
    - `ai.mcp-namespace-faces`;
    - `platform-core.namespace-object-name-refusal`,
      `platform-core.namespace-co-owner-name-refusal` and `platform-core.bare-name-one-holder-refusal`;
    - `cli.address-grammar-reserved-names`;
    - `access-security.permission-set-package-resolution`,
      `access-security.permission-set-address-in-execution-context` and
      `access-security.sharing-queue-assignment-package-resolution`;
    - `automation.flow-reference-package-resolution`;
    - `integration-system.job-package-key`;
    - the upgrade pair `platform-core.activation-ledger-package-key-upgrade` and
      `platform-core.stored-reference-package-backfill-upgrade`, with `cli.migrate-stored-references`;
    - planned: `api-backend.client-sdk-namespace-address`.
  - Theme 3, 8 items (all active):
    - `identity-auth.ai-service-account-register-and-key` and `identity-auth.ai-service-account-lifecycle`;
    - `access-security.ai-service-account-agent-ceiling`,
      `access-security.agent-ceiling-set-assignment-refusal` and `access-security.credential-use-audit-row`;
    - `identity-auth.scim-refused-audit-row`, `identity-auth.idp-group-permission-set-mapping` and
      `identity-auth.sso-provider-groups-claim`.
- **Re-read at the merged base `0f7389cc`.** main moved 31 commits before this landed.
  Two surfaces first written here as `planned` landed in that time: the qualified
  `/automation`, hook and connector doors (#32001, #32049), and the context's permission set
  addresses (#32027). Both items are now active. They are new items, not promotions, because
  neither reached main as `planned`. #32056 widened the MCP agent ceiling set rule (ADR-0090
  D10) to four more doors. That rule is not the AI service account's ceiling (ADR-0151 D3), so
  it has its own item, `access-security.agent-ceiling-set-assignment-refusal`.
  `access-security.ai-service-account-agent-ceiling` now covers both of its own paths (a set
  and a position, by insert and by update) and the point where the two rules meet. #31968
  made `os validate` and `os build` refuse a namespace that spells an address literal. That
  left `cli.address-grammar-reserved-names` with a fixture no build can produce, so that item
  now drives the build refusal and hand-edits the artifact for its install leg.
  `cli.migrate-stored-references` gains the report's new `literalNamespaces` section as a
  variant. Those six items are read at `0f7389cc`; the rest at `60f8149e`.
- **The upgrade path.** The epic asks for the upgrade from an 18.3.0 database's stored
  references, not only fresh installs. The two upgrade items and the CLI item boot this tree
  on an 18.3.0-shaped SQLite copy, built by one of two routes:
  - a blank scaffold written by npm `@objectstack/cli@18.3.0`;
  - or a copy of this tree's own database with the new columns set back to NULL.

  Every dogfood pin named in their `automated.ref` boots a database this tree wrote. None
  boots a file 18.3.0 wrote, so the first live run of route (a) is new evidence.
- **Accuracy fixes, each a revision with its history row:**
  - `platform-core.activation-ledger-row-contract` (rev 10) still said one row per
    `(metadata_type, name)` over exactly two key parts. The key is now
    `(metadata_type, package_id, name)`, plus the boot-built package-less partial index.
  - `ai.skill-instructions-mcp-prompts` (rev 5): a package skill is now listed under its face
    `NS-NAME`.
- **`coverage.json`**: the new items are mapped to the kinds they drive. The `queue` and
  `assignment_rule` waivers were re-audited. They stand, because the new item declares both
  only to drive the activation door's 409, and the entries now say so.

### 16a. Declared but not landed — written as `planned`, already carded

- The client SDK takes no namespace: `actions.invoke` takes `objectName, actionName`, and
  `meta.getItem` takes `{ packageId }`. Tracked by #31695 (open).
- The same-object, same-name action pair's 409 on the bare door is not landed (#31697). The
  actions item says not to score its absence.
- Landed before merge, so no longer listed here: the qualified `/automation`, hook and
  connector doors (#32001, #32049; #31691 is closed) and the context's permission set
  addresses (#32027, part of #31971). Both are active items now.

### 16b. Measured from source — notes for owners, no card filed

- **The two transports spell the qualified read's 404 differently.** The REST route manager
  answers `404 ENDPOINT_NOT_FOUND` "Not found" for a middle segment that is no namespace, and
  a dispatcher host answers `404 ROUTE_NOT_FOUND` (the `ROUTE_LEDGER` note). Each keeps its own
  unmatched answer, so this is by design. The item accepts either.
- **`ObjectStoreMetadataActivationStore.setActive` finds its row by `(metadata_type, name)`.**
  That is narrower than the three-column key. It is consistent today, because no door writes
  two rows for one name: the catalog door refuses a name two packages hold with 409, and the
  flow, action and webhook names have one holder. A future writer for an uncovered type that
  lets two packages each switch one name would need the package in that lookup.
  `platform-core.activation-ledger-row-contract` source[2] now says this.
- **`create-key` past the expiry ceiling** answers `400 VALIDATION_FAILED` at `expires_at`,
  with `POST /keys`'s message, rather than `API_KEY_EXPIRY_TOO_LONG`. The route-ledger row
  records this as the accepted shape. No action.

- **`assemble-execution-context.test.ts` still calls the addresses "decided but not yet
  filled".** #32027 fills them. The case passes only because its authz fixture carries no
  addresses, so it cannot tell the OAuth agent arm (no addresses, by design) from the human
  arm. A case whose authz carries addresses would pin the agent arm. Until then,
  `access-security.permission-set-address-in-execution-context` scores that clause from the
  source and says so.
- **The MCP ceiling set's refusal sentence says "a person" to an AI service account too.** The
  rule judges every holder, so granting `mcp_agent_data_read` to an account is refused, which
  is right, with "…not a permission set for a person…". The wording reads oddly for an agent
  holder. No action proposed.

### 16c. Fixtures worth adding

- **An 18.3.0 database recipe.** QA record #32093 proved route (a) on a real 18.3.0 database
  made with npm `create-objectstack@18.3.0`. Its environment fingerprint should become an
  area-level recipe in `platform-core`, with that provenance. The three upgrade items would
  then reference it instead of carrying the prose. The same run's item-text findings (PR
  comment 6765257068) are applied to those three items: the plan order, the index-listing
  oracle, the rows 18.3.0 cannot write, the fresh-install comparison, the scaffold's
  `approvals`, the telemetry sibling and `--dev`, and the TTY-only prompt. Its product defects
  are carded separately: #32094, #32095, #32096.
- **An OIDC identity provider** (§3, still open). It blocks the SSO leg of
  `identity-auth.idp-group-permission-set-mapping`. It also gates provider registration for
  `identity-auth.sso-provider-groups-claim` if registration needs a reachable issuer.

### 16d. Security note

No security finding was made, and none is withheld.

## 17. Scoped sweep 2026-11-10 — themes 2, 4 and 5 since 18.3.0 (#32020, epic #32022 M2)

**Not a full sweep.** One writer worked sequentially, with no hunter subagents. The scope is
the epic's theme 2 (multi-replica on Redis), theme 4 (the recycle bin) and theme 5
(multi-currency record-mode amounts), read from source at `43a51b55` against the 18.3.0
subject `83d7e4ae`. The pass enumerated the commits of those themes since 18.3.0 (51 match
the card's premise grep) and ran these SWEEP.md angles on what they touched:

- angle 3: the route ledgers (`rest-route-ledger.ts`'s four recycle-bin rows, the runtime
  `route-ledger.ts` `/packages` rows and `GET /ready`, the settings ledger, the install-local
  routes);
- angle 2: the spec constants that bound each refusal (the four restore refusal codes, the two
  grant keys, the retention default and variable, the `homeAmount` pointers and rate scale);
- angle 1, limited to the theme's own surfaces: the delete toast, the Setup recycle-bin page,
  the form's home-amount preview and Studio's `homeAmount` editor;
- angle 5: ADR-0144 (as amended), ADR-0148 and `content/docs/kernel/cluster.mdx` against what
  the runtime serves.

Angles 4 and 6 were not run, so this section supports **no** claim about what else is
missing. No live run was made: every clause is read from source, and each item's
`automated.ref` names the pins that hold it today.

- **16 new items**, all `since: "v18.4"` except the one `planned` item (`since: null`).
  - Theme 4, 4 items (all active): `api-backend.recycle-bin-delete-entry-restore`,
    `api-backend.recycle-bin-refusals-purge-empty`, `records-forms.delete-toast-undo-restore`
    and `records-forms.setup-recycle-bin-page`.
  - Theme 5, 4 items (3 active, 1 planned): `records-forms.home-amount-preview-states`,
    `studio-authoring.currency-home-amount-editor`,
    `studio-authoring.currency-field-repointed-refusal`; planned:
    `records-forms.master-detail-child-follows-parent-currency`.
  - Theme 2, 8 items (all active, 6 of them `blocked(fixture)`, see 17c): runnable today,
    `cli.serve-multi-replica-local-database-refusal` and
    `cli.start-multi-replica-auth-secret-refusal`; blocked,
    `attachments-storage.multi-replica-local-root-refusal`,
    `platform-core.multi-replica-package-change-refusal` (the seven package doors,
    install-local and the clone that would create a customization package),
    `platform-core.ready-cluster-driver-health`, `platform-core.cluster-membership-heartbeat`,
    `platform-core.settings-change-reaches-every-replica` and
    `platform-core.shared-redis-cache-across-replicas`.
- **Accuracy fix, a revision with its history row:** `records-forms.multi-currency-invoice`
  (rev 2) carried `since: "v18"`, but the showcase invoice became the multi-currency example
  in #31757, after 18.3.0, and the hint and preview its `acceptance[5]` reads landed in #31638
  and #31724. It is `v18.4` now. Its knownGaps[0] said a child amount cannot take its
  parent's currency; the spec admits that since #31956, and the engine half is the planned
  item above.
- **`coverage.json`**: the recycle-bin items are mapped to `crud_endpoints` (and the grants
  item to `permission`); the currency items to `field`, and the re-point refusal to `object`
  and `metadata_endpoints`. The invoice item, never mapped, is now under `field`. The six
  blocked theme-2 items are mapped nowhere: an item no run can drive does not carry a kind.
- **Commits the premise grep matches that no item here covers.** Docs, ADR, skills and test
  commits change no surface (#30182, #30186, #30263, #30755, #30776, #30929, #30994, #31769,
  #31917, #31986). Outside the card's named list, and not checked against existing items: the
  home-amount recompute and the record-currency code backfill (#30183, #30737, #30809, #30867),
  the rate-scale and summary refusals at the authoring door (#30644, #31976), the analytics
  home-field proof (#30176), the automation currency screen field (#30269), the console fixes
  (#30495, #30868), the replica fixes with no new surface (#31584, #31721, #31747, #31816,
  #31996, #32204) and the objectql delete fix #31702. #31848 is a false match: "concurrency"
  contains the grep's "currency".

### 17a. Declared but not landed — written as `planned`, already carded

- A `master_detail` child following its parent's currency (ADR-0144 D2 as amended, #31917).
  The authoring door admits the `PARENT_FIELD.CODE_FIELD` path (#31956), but at `43a51b55`
  the engine reads `currencyField` as a field of the same row
  (`packages/objectql/src/validation/record-currency-code.ts`), so a path reads no code.
  Tracked by #31911 (open).

### 17b. Measured from source — notes for owners, no card filed

- **A storage settings change to the local adapter under declared replicas is saved but not
  applied.** The refusal is the settings subscriber's
  (`packages/services/service-storage/src/storage-service-plugin.ts`): it logs the refusal and
  "The storage settings change was NOT applied: the current adapter keeps serving.", while the
  settings door has already stored the value. The next boot then reads the stored value and
  stops at the `kernel:ready` refusal. An operator who changed it in Setup sees a saved setting
  and a replica that will not restart. The item scores the subscriber's refusal and says the
  PUT may answer 200. No card filed: whether the door should refuse first is the owner's call.
- **`readClusterMembers()` has no consumer.** No HTTP door, CLI command or console surface
  reads it at `43a51b55`, so `platform-core.cluster-membership-heartbeat` reads the keys in
  Redis. The function is the read half a later surface would use.
- **No stock persona holds `allowRestoreOwnDeleted` without `manageRecycleBin`.** The admin
  holds both through `modifyAllRecords`, and `showcase_contributor` holds neither. So the
  own-entry half of the restore rule (D5) and an Undo withheld from a caller without the grant
  are pinned by tests only (see 17c).

### 17c. Fixtures worth adding

- **Two replicas on Redis, gated.** Six theme-2 items need two replicas declared on the redis
  cluster driver over one Redis and one shared Postgres, with one `OS_AUTH_SECRET`. The open
  tree registers no multi-node gate: `checkMultiNodeAllowed` fails closed with none
  registered, `os serve` falls back to the in-process driver, and the split-brain guard refuses
  the declared topology. So no declared multi-replica boot on Redis reaches `kernel:ready` on a
  stock tree. The carriers ship with a distribution. The open-tree route the CLI pin uses is an
  app whose own `@objectstack/service-cluster` calls `registerMultiNodeGate` on the instance
  `os serve` imports from the host
  (`packages/cli/test/serve-multi-node-gate-declaration.integration.test.ts`, `writeApp`),
  there with a memory stand-in for the driver. A run that does the same with the real redis
  driver, and proves it with the premise check each item states, should become an area-level
  recipe with that provenance, and lift `blocked` on the six items in the same edit. The two
  CLI refusals need no gate and are runnable now.
  **Done (#42853):** QA records #42739, #42765 and #42801 drove the boot, and the recipe is
  `platform-core:qa-two-replicas-redis` in `areas/platform-core.json`. `blocked` is lifted on
  the items those records scored. The fixture opens the gate itself, so a pass on it says
  nothing about the licensing of multi-node.
- **A restore-own-deleted persona.** A permission set granting `allowRestoreOwnDeleted` alone
  on one writable showcase object, bound to a member, would let
  `api-backend.recycle-bin-refusals-purge-empty` drive "a caller restores the entries it
  deleted, and only those", and `records-forms.delete-toast-undo-restore` show the Undo
  withheld from a caller without it.
- **A unique field on a showcase business object.** `RESTORE_UNIQUE_VALUE_TAKEN` has no live
  fixture: no showcase business object declares a unique field.

### 17d. Security note

No security finding was made, and none is withheld.

## 18. Scoped sweep 2026-11-10 — themes 6, 7 and 8 since 18.3.0 (#32269, epic #32022 M3)

**Not a full sweep.** One writer worked sequentially, with no hunter subagents. The scope is
the epic's theme 6 (action preflight and page bindings), theme 7 (AI data tools and MCP) and
theme 8 (federation and the CLI), read from source at `9091955b` against the 18.3.0 subject
`83d7e4ae`. The pass enumerated the commits of those themes since 18.3.0 (29 match the card's
premise grep) and ran these SWEEP.md angles on what they touched:

- angle 2: the spec constants and refusals that bound each surface (the `preflight` cross-key
  refusals, the closed hole set, the dataset synonym limits, the read_file caps and host
  variables, the federation-only driver set, the restriction profile keys);
- angle 3: the routes and tool registrations (`registerDatasetTools`, `registerFileTools`,
  the interceptor route, `GET /api/v1/datasources/drivers`, install-local `dryRun`, the
  restriction-profile route);
- angle 1, limited to the themes' own surfaces: the param dialog's preflight panel, the
  `row-table` block, the page re-read, the list link's filter, Studio's dataset form and the
  New datasource dialog;
- angle 5: ADR-0149 and ADR-0015 §4.6 against what the runtime serves.

Angles 4 and 6 were not run, so this section supports **no** claim about what else is
missing. No live run was made: every clause is read from source, and each item's
`automated.ref` names the pins that hold it today.

- **19 new items**, all `since: "v18.4"` except the one `planned` item (`since: null`).
  - Theme 6, 5 items (4 active, 1 planned): `studio-authoring.action-preflight-authoring-refusals`,
    `records-forms.action-preflight-panel`, `studio-authoring.page-row-table-block`,
    `studio-authoring.page-api-binding-reread-after-action`; planned:
    `ai.pending-action-held-approval`.
  - Theme 7, 6 items (all active, 1 of them `blocked(environment)`): `ai.mcp-dataset-tools`,
    `studio-authoring.dataset-member-vocabulary`, `ai.mcp-read-file-pdf-word-extraction`,
    `ai.mcp-tool-call-interceptor`, `records-forms.list-link-filter-refused-whole`; blocked:
    `ai.chat-answer-list-link`.
  - Theme 8, 8 items (all active, 3 of them `blocked(fixture)`, see 18c): runnable today,
    `integration-system.federation-only-driver-catalog`,
    `integration-system.federation-only-managed-refusal`, `cli.deploy-runtime-dry-run-json`,
    `cli.validate-target-restriction-profile` and `cli.package-upgrade-plan-override-advice`;
    blocked, `integration-system.oracle-federated-read-write`,
    `integration-system.oracle-raw16-uuid-reference` and
    `integration-system.mssql-federated-read-write`.
- **Accuracy fix, a revision with its history row:** `ai.mcp-http-surface` (rev 10).
  Its `acceptance[4]` counted 15 HTTP tools and 10 on stdio, measured at `0647dabb` before
  #31773. `list_datasets` and `query_dataset` now register on both doors wherever the bridge
  carries the dataset executor, and analytics is the foundational capability the showcase
  always loads, so the counts read 17 and 12. Read from source, not counted live.
- **`coverage.json`**: the preflight items are mapped to `action`, the row-table and re-read
  items to `page`, the dataset items to `dataset`, the federation-only items to `datasource`,
  the list-link item to `view`, the deploy and upgrade-plan items to `manifest`, and the
  restriction-profile item to `hook` (its refusal rows are hooks and actions). The read_file
  and interceptor items exercise MCP, which is no governed metadata kind, so they carry none.
  The planned item and the four blocked items are mapped nowhere.
- **The 29 commits the premise grep matches.** 26 are covered by an item here: the preflight
  (#31859, #31924, #31933, #32015), the row-table (#31883), read_file (#31009, #31848,
  #31894), the interceptor (#31633, #31875), the dataset tools and vocabulary (#31652, #31772,
  #31773), Oracle (#31351, #31642, #31786), SQL Server (#31381, #31623, #31625, #31770), the
  catalog and dialog (#31632), `os deploy` (#31776) and `os validate --target` (#31237,
  #31276, #31277, #31766). #31276 (devPlugins are not read) and #31277 (parallel and try_catch
  are always allowed) are held by the pins the item names, not by a live clause. Two are
  skills docs with no surface (#32088, #32189). #30862 is a false match: "snapshot preflight"
  is the release workflow. Items here also cover commits the grep does not match: the page
  re-read (#31936), the list link and the chat answer's link (#31902), and the upgrade plan's
  override advice (#31627).

### 18a. Declared but not landed — written as `planned`

- **A pending action held for an approver.** `PendingActionStatus` and
  `AiPendingActionStatusSchema` declare `held`, and the AI approvals inbox draws it as
  "Waiting for approval", but at `9091955b` nothing in the open tree sets it: the AI service
  that would is Cloud/EE. `McpToolCallRefusal` names a later `hold` outcome beside `deny`; today
  an interceptor's `hold` is refused as a malformed verdict, which
  `ai.mcp-tool-call-interceptor` scores. No card filed: the producer is not in this
  repository.

### 18b. Measured from source — notes for owners, no card filed

- **The open runtime serves no restriction profile.** `os validate --target URL` fetches
  `/api/v1/discovery/restriction-profile` (`RESTRICTION_PROFILE_ROUTE`), and no open-tree
  server registers that route, so a URL target on a stock boot answers 404 and is refused
  ("no environment is served at this host"). The item scores the refusal and the file form.
  The route is a hosted environment's to serve.
- **No stock installer for the MCP tool-call interceptor.** `setToolInterceptor` is a host
  seam with no caller in the open tree. `ai.mcp-tool-call-interceptor` provisions an inline
  plugin in a scratch copy of the showcase; that recipe is read from the plugin contract and
  has not been booted (see 18c).
- **A preflight `waiting` state has no stock read to show it on.** A `${param.X}` hole needs a
  query parameter the read accepts, and the record read door accepts only `select` and
  `expand` (`DATA_RECORD_READ_PARAMS`). The live leg of `records-forms.action-preflight-panel`
  therefore reads by `${ctx.recordId}`, and its pins hold `waiting`, the stale-answer drop and
  the seed cleared on a URL change.
- **`ai.mcp-http-surface` drifts each time a tool family lands.** Its `acceptance[4]` names
  every tool and both counts, so each new family is a checklist-accuracy finding the next
  weekly run reports. Not changed here beyond the count.

### 18c. Fixtures worth adding

- **A credentialed Oracle Database and SQL Server.** Three theme-8 items need one each.
  `node scripts/qa/qa-fixture.mjs external-database` (#32233, merged as #32277) provisions
  PostgreSQL only and refuses an `OS_TEST_EXTERNAL_DB_URL` that is not `postgres://`. The
  driver's live suites read `OS_TEST_ORACLE_URL` and `OS_TEST_MSSQL_URL`, and no CI job runs
  either engine. Extending the fixture command with an `oracle` and an `mssql` arm (a container
  image or a URL the runner brings, the login bound through the top-level `secret`) would let a
  run lift `blocked` on all three in the same edit. Until then the federation-only refusals are
  runnable, since they are refused before any connection.
  **Done (#42853):** QA record #42775 ran both engines as containers in a cloud session; the
  recipe is `qa-oracle-sqlserver-containers` in `areas/integration-system.json`, and `blocked`
  is lifted on all three items. The fixture command itself still provisions PostgreSQL only.
- **An AI service that answers the console chat.** `ai.chat-answer-list-link` needs an agent
  with a model; service-ai is Cloud/EE, the same gap the entitled side of
  `ai.console-ai-surface-gating` records. The link parse and the target it builds are pinned.
- **The interceptor plugin, booted once.** A run that boots the scratch copy with the inline
  plugin `ai.mcp-tool-call-interceptor` describes, and sees its log line, should record that
  as an area-level recipe with its provenance.
- **Synonyms on a showcase dataset.** No showcase dataset declares synonyms or member
  descriptions, so `ai.mcp-dataset-tools` matches by name and label only and
  `studio-authoring.dataset-member-vocabulary` saves a scratch dataset. One synonym on
  `showcase_invoice_metrics` would let the first item score a synonym match on stock data.

### 18d. Security note

No security finding was made, and none is withheld.

## 19. Scoped sweep 2026-11-10 — the zero-citation packages since 18.3.0 and the `coverage.json` close-out (#32270, epic #32022 M4)

**Not a full sweep.** One writer worked sequentially, with no hunter subagents. The scope is
the workspace packages changed since the 18.3.0 subject `83d7e4ae` that no bearing item's
`source[]` cited, read from source at `60b99f8f` (main with M3, #32299, merged). Neither
SWEEP.md nor the `checklist-author` skill ships a citation scan, so the pass used a scratch
one: `git diff --name-status 83d7e4ae HEAD` mapped to the 92 workspace packages it touches,
against the paths in every active or draft item's `source[]`, with the legacy spelling
`objectui packages/X` read as `ui/packages/X`. For each package it read the commits in range,
the non-test source diff and the code an item would cite, and ran these SWEEP.md angles on
what needed an item:

- angle 3: the device routes (`POST /notifications/devices`, `DELETE …/:deviceId`), the
  settings action route (`POST /api/settings/:namespace/:actionId`) and
  `POST /analytics/dataset/query`;
- angle 2: the refusal texts and constants (the push origin pattern, the web-vendor refusal,
  the air-gapped relay message, the unrequested push key warning, the eleven-language SMS
  sentences, the seed-locale rungs);
- angle 1, limited to the Console's sign-in, sign-out and report drill.

Angles 4, 5 and 6 were not run, so this section supports **no** claim about what else is
missing. The new items had no live run: every clause is read from source, and each item's
`automated.ref` names the pins that hold it today. The one live run made is the verification
run that earned the promotion in 19b.

- **The zero-citation list, before and after.** 28 → **22** packages (41 → 35 if the
  legacy spelling is not read). Every package on the before list has a disposition in
  `coverage.json` `releaseSweeps.v18.4.packages`: 6 cited by new items (service-push,
  service-sms, organizations, ui auth, ui mobile, plugin-report), 6 covered through named
  items, 13 internal-only and 3 test-only.
- **6 new items**, all `since: "v18.4"`, 5 runnable and 1 `blocked(fixture)`:
  `integration-system.push-device-registry-and-relay-boot`,
  `identity-auth.console-two-factor-prompt-phone-doors`,
  `identity-auth.console-sign-out-and-ended-session`, `dashboards.report-measure-drill-scope`,
  `i18n.sms-test-answer-language`; blocked, `i18n.seed-dataset-follows-organization-language`
  (see 19c).
- **`coverage.json`**: the drill item is mapped to `dataset` and `report`. The other new items
  drive no governed metadata kind (push devices, the Console's auth client, the SMS copy
  table), and the blocked one carries none. A new top-level `releaseSweeps.v18.4` holds the
  close-out: the eight themes and M4, each with its items, every blocked item with why
  (the six theme-2 multi-replica items M2 left unmapped are mapped there, and still carry no
  kind, as §17 ruled), every planned item with why, and the 28 package dispositions. No gate
  reads `releaseSweeps`: `check-platform-checklist.mjs` and `checklist-select.mjs` read
  `metadataKinds` only.
- **One M1 item promoted, one corrected** (19b): `api-backend.client-sdk-namespace-address`
  planned → active after a live run, and two stale lines in
  `api-backend.automation-namespace-address`.
- **`since:v18.4`**: 48 → **54** runnable, 58 → **65** with `--include-blocked` (the six new
  items, plus the promoted one).

### 19a. Declared but not landed — written as `planned`

None new. M1–M3 left three planned items. One is promoted here (19b); the other two are
listed in `releaseSweeps` with why.

### 19b. Measured from source — notes for owners, no card filed

- **`api-backend.client-sdk-namespace-address` promoted, after a passing run.** It was
  written `planned` because the client SDK took no namespace (#31695). #32197 (`f9eaba2d`)
  landed the option and #32272 put the candidates on the `/meta` 409, so the seat asked for
  the promotion in this close-out (the order's stale-`source[]` case). README "Implementation
  status" makes promotion earned, so revision 2 carries steps read from `packages/client` at
  `60b99f8f` and a verification run on a showcase boot of `97c6ab29` (`60b99f8f` plus checklist
  data only). The fixture was the scratch pair `qa_a` and `qa_b` installed with
  `os package install`, plus an environment page and flow, driven through the built
  `@objectstack/client` with a request-recording `fetch`. Every clause passed: 26 requests, the
  six refused calls sent none, and the bare and addressed answers compared byte for byte. The
  action legs use the showcase's own `showcase_portfolio_snapshot`, because an installed
  artifact ships no handler code. Per RUNNER's verification re-run rule, the evidence is the
  item's history row and the PR body, and no `qa-run` issue is filed.
- **Eleven M1 items name scratch package ids that do not build.** Their fixtures spell the
  manifest ids with an underscore: `com.qa.addr_a` and `com.qa.addr_b` in
  `api-backend.meta-qualified-item-read`, `api-backend.actions-namespace-address`,
  `api-backend.automation-namespace-address` (`addr_b` only),
  `access-security.permission-set-package-resolution`,
  `access-security.sharing-queue-assignment-package-resolution`,
  `access-security.permission-set-address-in-execution-context`, `ai.mcp-namespace-faces`,
  `automation.flow-reference-package-resolution`, `integration-system.job-package-key` and
  `platform-core.bare-name-one-holder-refusal`; `com.qa.n_one` and `com.qa.n_two` in
  `platform-core.namespace-co-owner-name-refusal`. `objectstack build` refuses each: "Invalid
  package id 'com.qa.addr_a' … underscores are not admitted. Did you mean 'com.qa.addr-a'?". The
  run above used `com.qa.addr-a` and `com.qa.addr-b` with the namespaces `qa_a` and `qa_b`
  unchanged. `api-backend.meta-qualified-item-read` also quotes the ids in its steps and
  expected messages, so a runner reads them with the hyphen there too. Not edited here: a fixture
  is not a `source[]` line, so it is outside the order's one exception. It is a
  checklist-accuracy fix for those items' next edit, and a runner who meets it before then
  substitutes the hyphen.
  - **Fixed by #32330**, read at `7575116c`. Twelve items carried the ids, not eleven: the
    promoted `api-backend.client-sdk-namespace-address` also spelled `com.qa.addr_a` in its
    fixture's aside on the rule. Every item now spells `com.qa.addr-a`, `com.qa.addr-b`,
    `com.qa.n-one` and `com.qa.n-two`, with `revision` bumped and a history row. The namespaces
    (`qa_a`, `qa_b`, and `qa_n` for the `n` pair) are unchanged.
- **`api-backend.automation-namespace-address` corrected (revision 2).** A variant line and the
  route-ledger `source[]` line said the 16 addressed `/automation` rows are server-only
  because the SDK names no namespace. Since #32197, eleven are `disposition: 'sdk'`, and the
  addressed cancel, restore-suspension and three connector connection rows stay server-only.
  The variant and source lines now say so, with no step or clause change.
- **Package changes no item covers.** Their home packages are cited elsewhere, so they are
  off the zero-citation list, but nothing drives them:
  - `@object-ui/auth`: a refused single sign-on names its cause and SSO with no email asks
    for one (#32129); the phone way in drawn on first paint (#31533); the sign-in page
    re-reads the server's methods after sign-out (#30413); the forgot-password page says no
    reset mail can be sent (#30366); a Developer Edition organization create (#32042, behind
    the host's `developerEditionCreate`).
  - the renderers the objectui CLI now knows: the quiet-hours field (#31459), the
    notification topic and channel fields (#31069), the user page's effective permission
    sets (#31370), the shareable-object picker (#31274) and the authorized assistants widget
    (#31084).
  - the declared rename (#31402): a field's `renamedFrom` carries the old column's values on
    upgrade, with seven planner refusals (`packages/drivers/driver-sql/src/declared-rename.ts`).
    Only the Studio hooks item mentions `renamedFrom`.
  - the unmanaged install mode, whose base-instance record #31570 fixed.
- **Comment drift.** The `push` entry in `packages/core/src/capability-providers.ts` says
  `resolvePushCapabilityArg` refuses "the not-yet-served relay transport (and an absent key,
  which reads as it) at boot". Since #30749 the relay is served, and it is refused only on a
  deployment that declared no control plane (`capability-arg.ts`). No behaviour follows from
  the comment.
- **`integration-system.notify-inbox-delivery` still calls push unimplemented** (#3197).
  Since #29794 the push channel ships in service-messaging and mounts while a `push` service
  is registered. On a stock boot no `push` service is registered, so its probe may still be
  refused; whether the WARN still reads "channel 'push' is not registered" now that a
  provider is registered for the channel is not read here. A checklist-accuracy candidate
  for the next run of that item.
- **A stock dataset with synonyms exists.** §18c says no showcase dataset declares synonyms.
  The CRM example's `crm_opportunity_metrics` declares business vocabulary (#31771), so a run
  on the CRM app could score `ai.mcp-dataset-tools`' synonym match on stock data.
- **13 packages are cited only under the legacy spelling** `objectui packages/X`
  (`releaseSweeps.v18.4.legacySpelling`). A scan that matches path literals misses them.

### 19c. Fixtures worth adding

- **A locale-scoped seed pair.** Two seed datasets on one showcase object that differ only by
  `locale` (`['en-US']` and `['zh-CN']`) would lift `blocked` on
  `i18n.seed-dataset-follows-organization-language`, run on the walled boot.
- **A browser stand-in for the mobile shell bridge.** The Console registers and unregisters
  its push device only when `getNativeHost()` finds the shell's bridge. An init script that
  installs a bridge with `version`, `has()`, `platform` and `getPushToken()` would let a run
  drive that half of `integration-system.push-device-registry-and-relay-boot`.
- **A push sink.** A cloud-bound server, or a direct-transport stand-in, would let a run see
  the push request and the origin it carries.

### 19d. Security note

No security finding was made, and none is withheld.

## 20. Checklist drift 2026-11-29 — Studio's package-less scope is retired (#38150)

Not a sweep: one follow-up, recorded by the change that retired the scope (ADR-0084's amendment of 2026-11-26, `#amendment-2026-11-26-org`), which edited no item. Every `/studio/~org/…` address now lands on `/studio/~all/metadata/flow?source=loose`, a flow that belongs to no package opens on its item page on the cross-package leg and not in the flow designer, and the scope's Changes row and batch publish are gone, so the live text of five items no longer describes the product: `studio-authoring.org-scope-flows` (the whole item: its title, steps[0], [4] and [5] and its three acceptance clauses describe the retired scope, so it is re-authored against the Loose list or retired), `automation.flow-run-step-nesting` steps[4], `automation.flow-error-handling` fixtures.requires[1], `automation.packaged-flow-clone-contract` steps[7], acceptance[6].verify and negative[4], and `integration-system.flow-connector-picker` steps[1]; `automation.flow-node-type-matrix` names the scope in a history row only and needs nothing. Each is re-measured with the product running before its text is changed.

## 21. Checklist drift 2026-12-03 — the kernel refuses a package-less create; `POST /api/v1/automation` is retired (#38174)

Not a sweep: one follow-up, recorded by the change that closed the kernel (ADR-0070 D1; Q-g C), which edited no item. A metadata save naming no package, of a new name, now answers `422 WRITABLE_PACKAGE_REQUIRED`, and `POST /api/v1/automation` is not served (a flow is created with `PUT /api/v1/meta/flow/{name}?package=PKG`). Seventeen items create a flow through the retired door, most because it needed no writable package: `access-security.walled-environment-metadata-operator-only`, `api-backend.automation-namespace-address`, `api-backend.client-sdk-namespace-address`, `approvals.ooo-delegation-reroute`, `approvals.sla-escalation`, `approvals.pending-count-surfaces`, `approvals.approver-resolution-matrix`, `approvals.status-mirror-field`, `automation.flow-node-type-matrix`, `automation.flow-error-handling`, `automation.trigger-status-contract`, `automation.packaged-flow-subflow-disable-refusal`, `automation.flow-run-semantics-v18`, `integration-system.flow-connector-picker`, `integration-system.email-template-render`, `integration-system.notify-inbox-delivery` and `integration-system.connector-auth-kind-application`. Each needs a writable package (a flow triggered on an app's object needs one that declares the app's package as a dependency), or, where the item's subject is a package-less row, the test fixture: the row inserted directly through the engine with the system context (as `packages/qa/dogfood/test/flow-shipped-name-layered-read.dogfood.test.ts` does), which is a fixture and not an exemption. Other items that describe a package-less save of a new name (the `_env` reads of `api-backend.json`) drift the same way. Each is re-measured with the product running before its text is changed.

**Closed by #42853.** The 19.1.0 wave's records (#42712 to #42827) met both answers live, and the items that still named the retired door or a package-less create now name `PUT /api/v1/meta/TYPE/NAME?package=PKG`; the standing rule is RUNNER.md's entry "A metadata save of a new name names a package". The recipe `qa-second-packaged-caller` in `areas/automation.json` no longer names the retired door, and `integration-system.external-schema-browser-ui` steps[4] was corrected by #42791, whose console import names its package on the server. Left out: `studio-authoring.org-override-registry-gate` steps[4], a create that still names no package, in a file region another open PR holds.

## 22. Checklist roll-up 2026-12-06 — the App Studio shell that replaced the pillars (#36910, epic #36890)

Not a sweep: the roll-up that re-pointed the checklist at the Studio shell (ADR-0084 as amended, ADR-0146 D1), run against the showcase at `54f3450e`. It edited 41 items in seven areas and retired one, and each edited item's history row says what was measured and what was only read from source.

**§20 is closed by it.** `studio-authoring.org-scope-flows` is retired (the scope and its fixture's door are both gone), and the four other items name the measured landing: every `/studio/~org/…` address lands on `/studio/~all/metadata/flow?source=loose`, and `POST /api/v1/automation` answers `404 ENDPOINT_NOT_FOUND`.

**§21 stayed open here** (closed since, see its last paragraph). Of its seventeen items, three were touched here for their Studio address or one fixture line only (`automation.flow-error-handling`, `automation.flow-node-type-matrix`, `integration-system.flow-connector-picker`); their steps that create a flow through the retired door still wait on §21's re-measure.

**Two clauses were measured failing and are kept as written**, with the measurement in their history rows; both are reported on #36910:

- `studio-authoring.access-permission-set-lifecycle` acceptance[1] and negative[0]: Studio's create page writes over a published item of the same name in the same package.
- `automation.setup-packaged-automation-board` acceptance[6]: a flow's Save as new lands on the copy with no landing strip, no notice and no toast.

**What the first run after this roll-up owes**, because the text was moved to the new shell without a full re-drive:

- The save-model rewording (Studio's Save writes the draft and publishes it; no autosave, no separate publish) was read from source plus the walk's measurement of the model, not driven leg by leg, on `studio-authoring.hooks-tab-authoring`, `.actions-tab-presets`, `.validation-rules-authoring`, `.flow-edge-type-authoring` (the refusal's body and code are for that run to record), `.api-written-keys-survive-studio-save`, `.picklist-bound-select`, `.access-facets-runtime`, `.access-owd-and-suggestions`, `.flow-status-matches-runtime` (the two schedule boots) and `.held-edit-leave-guard` / `.held-edit-publish-refusal` (their flow and Lookup legs).
- `studio-authoring.expression-editors` acceptance[4] still carries the reading ruled under #27482 for an autosaving editor. Under the Save model it needs a re-measure and, if the behaviour differs, a new ruling; only its address and tab name were changed here.
- `studio-authoring.dashboard-widget-and-filter-types` acceptance[4], `.custom-page-source-tiers`, `.report-authoring-options`, `.authored-page-slots-and-variables` and `.app-and-nav-properties` were not edited: they are driven in the running app's design mode since #36502, which this roll-up did not measure.
- `studio-authoring.package-customize-restore-display` was not edited: the bundle item editor it drives still saves drafts on its own, the one Studio editor that does.
- `studio-authoring.package-customization-counts-and-marks`: the 'Modified' badge on an override is read from `studioSourceKind`; only the 'New' badge and the filter were measured.
- `automation.setup-packaged-automation-board`: the actions half (the ledger switch on the object designer's Actions tab), the dialog's refusals and the member posture; `automation.package-flow-override`: the run legs and the live-override copy; `automation.packaged-flow-clone-contract`: the cold-restart half.
- Not reachable from the roll-up's container and therefore NOT MEASURED: the HotCRM legs of the walk (the ⌘K palette and the object designer on a second app), and any live assistant turn (no model key).

## 23. Access administration (#41276, ADR-0168) — expected-fail probes, 2026-12-21 (status re-read 2026-12-30: all closed)

31 items were added to `access-security` for the Setup access pages (Positions, Permission sets, Access overview) and the ADR-0168 adjustment doors, plus the area recipe `qa-access-personas` (read-only admin R, delegated admin D with in- and out-of-subtree targets, members M and N, an ops member). The recipe was replayed by run-1221 (API and UI runs, framework main `5e53fe554e`, §24); the replay is recorded in its provenance. Three clauses were written as expected-fail probes:

| Defect | Item and clause carrying the probe | Status |
| --- | --- | --- |
| #42406 (UI, p3): on a `public_read` → `public_read_write` widening the confirm checkbox and the restore label speak of seeing, not editing | `access-security.setup-default-visibility-dialog` acceptance[4] | closed by #42933: the clause flipped, the words name editing (2026-12-30, from source; not yet re-run) |
| #42586 (server, p2): the impact preview lists a field as gained editable for a person who loses edit on its object | `access-security.setup-app-position-adjust` acceptance[4]; `access-security.access-impact-preview` acceptance[4] | closed by #42602: both clauses flipped to the passing oracle (2026-12-22, from source; not yet re-run) |
| #42587 (server, p2): the access-upgrade notice frames a plain restart as an upgrade and its lines use API names | `access-security.access-adjustment-upgrade-report` acceptance[5] | closed by #42619: the clause flipped to the adjustment framing and labels (2026-12-22, from source; not yet re-run). Since #44300 a plain restart sends no notification about adjustments at all, and the clause says so (2026-12-30, from source; not yet re-run) |

When a defect closes, re-run its item and flip the clause in a new history row; do not delete the probe.

Listing the adjustments before a pair is disabled or deleted (#41806) is closed by #42585: `access-security.pair-disable-reverts-access` now carries the census door and the Disable / Delete confirmation clauses (acceptance[4]-[7]).

## 24. Access administration — defects measured by run-1221 (2026-12-21), status re-read 2026-12-30 (all closed)

The first runs of §23's items (API run and UI run, framework main `5e53fe554e`) replayed `qa-access-personas` (step 3 needs `--base-url`; step 10 added for a pending suggestion) and corrected 19 items in place. The non-security product defects they measured are below. Each closed row's clause now carries the fixed behaviour as its oracle (flipped 2026-12-22, the #42598 rows 2026-12-30, from source reading, not yet re-run).

| Defect | Item and clause | Issue and status |
| --- | --- | --- |
| The position adjustment door answers 409 RESOURCE_CONFLICT with no reason for a position saved in a writable authored package, where its contract says 400 VALIDATION_ERROR reason `not_adjustable`; nothing is written | `access-security.position-adjustment-door` acceptance[3] | #42598, closed by #42861 |
| A read refused for lack of `manage_metadata` (GET `/security/object-default-visibility` as ops or R) says "Saving a metadata item requires…"; a read is not a save | `access-security.object-default-visibility-door` acceptance[6] | #42598, closed by #42861 |
| A delegate's add dialog defaulted 所属部门 to 跟随本人, which the server refuses to a delegate, and the error printed the raw user id in English | `access-security.setup-members-delegated-admin` acceptance[0] | #42593, closed by #42627 |
| A delegate was shown 修改 / 调到其他岗位… / 移除 on rows outside its scope | `access-security.setup-members-delegated-admin` acceptance[4] | #42593, closed by #42627 |
| In 调整 mode on a set bound to everyone the audience guard was skipped, Save stayed enabled, and the server's refusal showed in English under zh-CN | `access-security.setup-org-set-editor` acceptance[2] | #42594, closed by #42637 |
| As a viewer whose read of `sys_user_permission_set` is refused, Personal exceptions rendered 个人例外（0） beside the error | `access-security.setup-set-personal-exceptions` acceptance[5] | #42594, closed by #42637 |
| Set summaries in the picker and on cards omitted 导出 although the set allows export | `access-security.setup-app-position-adjust` acceptance[5] | #42594, closed by #42629 |
| guest's empty Sets tab said its holders have the members' baseline, but guests are not members | `access-security.setup-identity-positions-readonly` acceptance[2] | #42594, closed by #42629 |
| The object-level explain for M × task said every record is readable by default, ignoring the contributor set's row rule | `access-security.setup-explain-dialog` acceptance[0] | #42596, closed by #42628 |
| The default-visibility impact named a write gain for members who hold no edit on the object | `access-security.setup-default-visibility-dialog` acceptance[5]; `access-security.access-impact-preview` acceptance[5] | #42604, closed by #42622 |
| Re-adding a personal exception over an ended row was a DELETE then a POST (two requests, not atomic) | `access-security.setup-set-personal-exceptions` acceptance[6] | #42597, closed by #42626 |
| The single-permission object picker listed about 150 objects, including platform objects, with duplicate labels | `access-security.setup-position-single-permission` acceptance[5] | #42595, closed by #42635 |

Fixture gaps recorded in the items, not defects: no stock showcase object answers `no_owner_field`; `qa_access_readonly` grants R no read on `sys_user_permission_set` (so the ex.readOnly line stays blocked(fixture)); M sees no task (row rule), so the explain edit leg has no record to edit. Two more since the 2026-12-30 re-read (#47138): a direct grant with no end date can no longer be written, so the 补填到期 leg of `access-security.setup-set-personal-exceptions` needs a database from an earlier release; and the platform ships the hierarchy resolver, so the `hierarchy_scope_unenforced` leg of `access-security.permission-set-adjustment-door` needs a boot without one.
