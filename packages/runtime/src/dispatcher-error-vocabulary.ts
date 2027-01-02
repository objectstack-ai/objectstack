// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dispatcher door's declared `error.code` vocabulary (#8087).
 *
 * ## What this file is for
 *
 * ADR-0112 makes `error.code` a closed set — `ApiErrorSchema.code` parses
 * against `ErrorCode` = `StandardErrorCode ∪ ERROR_CODE_LEDGER` — and the
 * ledger's own note says an unregistered code "fails schema parse — which fails
 * the envelope conformance suites — which fails CI. That friction is the
 * point."
 *
 * The dispatcher door did not have that friction. `HttpDispatcher.errorFromThrown`
 * put `resolveThrownHttpError(e).declaredCode` — the producer's own string,
 * verbatim and un-narrowed — straight into `error.code`, and its conformance
 * suite parsed only the cases it happened to drive. So a producer emitting a
 * code the ledger does not know produced a body that could never satisfy the
 * schema it claims to satisfy, and nothing noticed. (Since #9106 the door
 * NARROWS — `error.code` takes the resolver's closed `code`, the unregistered
 * spelling rides the wire's `declaredCode` — so such a body now parses; what
 * an unswept producer loses instead is its semantic code, silently demoted
 * off `error.code` until registered. The sweep below is what notices.)
 *
 * The maintainer ruling of 2026-08-12 chose **option B delivered as a gate**:
 * parse every body the door emits, then register what the gate reports —
 * rather than hand-registering the three known codes and trusting a sweep. This
 * file is the gate's declaration half. `scripts/check-dispatcher-error-vocabulary.mjs`
 * re-derives the same set from source on every CI run and fails when the two
 * disagree, in EITHER direction:
 *
 *   - a code-stamping site the table does not classify  → a new unswept
 *     producer; classify it (and register it, if it reaches a wire)
 *   - a table row whose site is gone                    → stale row; delete it
 *   - a `pending-registration` row whose code HAS been registered → the row's
 *     job is done; delete it (this is how #8846 landing ratchets the list down)
 *
 * ## Why the table is declared rather than inferred
 *
 * Whether a thrown value reaches an HTTP response envelope is a reachability
 * question, and no source scan decides it: `MEMORY_MULTI_TENANT_UNSUPPORTED` is
 * stamped exactly like `FLOW_FAILED` and one of them is a boot refusal the CLI
 * rethrows pre-HTTP. So the scan REPORTS sites and this table RECORDS the
 * verdict with its reason — the same shape `check-route-envelope`'s module
 * table uses, and for the same reason: silently applying a default to an
 * unknown site is what lets a real emitter hide.
 *
 * A site the scan finds and the table does not carry is an ERROR, never a
 * default. That is the ratchet — an unswept producer added next month reddens
 * CI instead of silently re-opening the hole.
 *
 * ## Scope — this table classifies, it does not register
 *
 * Registering a code widens the accepted set (`ApiErrorSchema.code` parses
 * against the union), which is a contract-semantics change owned by the
 * `packages/spec` lane. The first derivation's `pending-registration` rows were
 * the input to **#8846**, which registered all seven and ratcheted them out of
 * this table; a future `pending-registration` row follows the same path.
 * ⛔ Nothing here edits the ledger.
 */

/** How the code literal is written at the site — what the scanner matched. */
export type CodeStampShape =
    /** `err.code = 'X'` — stamped onto a value about to be thrown. */
    | 'assign'
    /** `readonly code = 'X'` — an error class's own identity. */
    | 'classfield'
    /** `readonly code = CONST` — the same, through a resolved constant. */
    | 'classconst'
    /** `code: 'X'` in an object literal. */
    | 'objlit'
    /**
     * [#9223] `code: CONST` in an object literal — the same indirection
     * `classconst` follows, in the shape that stamps most of this repo's codes.
     * Missing from the scan until #9223, which is why the rows carrying it were
     * all added at once: `objlit` demanded a quoted literal, so a constant in an
     * object literal matched NOTHING and was not even reported as unresolved.
     */
    | 'objlitconst'
    /**
     * [#9223] `` code: `A_${x}_B` `` — a code built by interpolation. No source
     * scan can evaluate one, so the gate reports it under its FAMILY identity
     * (`${…}` → `*`, e.g. `APPROVAL_*_FAILED`) and a row must classify it. The
     * only verdict that can honestly cover a family is `runtime-pinned`.
     */
    | 'objlittemplate'
    /**
     * [#9460] `err.code = CONST` — the assign position's constant sibling, and
     * the last of the four stamp positions to get one. #9223 closed exactly
     * this gap for object literals; the assign position kept it, so
     * `err.code = DENY_CODE` matched NOTHING and was not reported as
     * unresolved either.
     */
    | 'assignconst'
    /**
     * [#9460] The stamp inside a CODE-CARRYING HELPER: a file declares one
     * factory — `postureError(code, message)`, `makeError(status, code,
     * message)`, a `constructor(code, message)` — and throws through it
     * everywhere. The stamp `(err as any).code = code` knows the token `code`
     * but not the value; the CALL SITE knows the value and never writes the
     * token. Every pattern in `check:dispatcher-error-vocabulary` AND in
     * `check:error-code-casing` anchors on that token, so both gates read such
     * a file and both reported nothing, each leaving it to the other — which is
     * how `plugin-security`'s live 403 sat unswept through two ADR-0112
     * batches. The scan joins the two halves through the PARAMETER, whose index
     * names the argument to read at each call site.
     */
    | 'codehelper'
    /**
     * [commit 3800e4293] The SAME code-carrying helper, stamping through an OBJECT
     * LITERAL instead of an assignment: `return { severity, code, message }`
     * (shorthand) or `{ code: errCode }` (longhand).
     *
     * `codehelper` was anchored on `.code =`, but the reasoning it implements —
     * the identifier is a PARAMETER, so the literals live at the CALL SITES —
     * belongs to the HELPER, not to the assignment operator. Until this shape
     * landed, no pattern in this gate or in `check:error-code-casing` fired
     * here at all: `objlit` needs a quote, `objlitconst` needs a
     * SCREAMING_SNAKE identifier (the conventional parameter name is `code`),
     * `objlittemplate` needs backticks. So there was no site AND no unresolved
     * entry — the one way "reported, never dropped" can fail without anything
     * saying so.
     *
     * ⚠️ Its precision is measurably lower than the assignment position's, and
     * a reader of these rows should know why. `.code = ident` needs a property
     * named `code` on a value being mutated, which is nearly always an error;
     * `{ code }` is simply how any record carries any field called `code`. Of
     * the 13 helpers this shape reaches on `packages/**`, two carry no error
     * code at all — an SMS one-time password and a YAML fence body — and no
     * sibling-key test separates them (measured: the largest true positive,
     * `record-validator`'s `fail`, stamps `{ field, code, def, constraint,
     * messageKey, options, value }` with no `message` at all). Both are
     * classified in {@link UNRESOLVED_CODE_HELPERS} rather than filtered out,
     * because a filter drawn around the inconvenient cases is an exemption
     * wearing a predicate's clothes.
     */
    | 'objlithelper'
    /**
     * [#13790] An INLINE literal EXPRESSION at an object-literal `code:` — a
     * ternary, or a `||`/`??` chain, written at the stamp itself with every
     * branch already a literal:
     *
     * ```ts
     * code: isProvisioning ? 'PROJECT_PROVISIONING' : 'PROJECT_NOT_FOUND'
     * ```
     *
     * The fifth object-literal position and, until #13790, the third one no
     * shape reached at all: `objlit` needs the quote immediately after the
     * colon and here the condition comes first, `objlitconst` needs a
     * SCREAMING_SNAKE identifier there, `objlittemplate` needs backticks, and
     * `objlithelper`'s candidate captures the CONDITION's identifier, which is
     * not a parameter, so it declines. No site AND no unresolved, again.
     *
     * ⭐ Unlike every other indirect shape it needs NO resolver: the gate
     * reduces the value text with `literalCodeValues` directly, and the
     * ALL-OR-NOTHING rule that drops an expression with one runtime limb is
     * also what keeps its precision high — 214 of the 216 candidate positions
     * on the tree it landed against are type annotations or runtime
     * expressions, and every one of them reduces to nothing without a single
     * position-specific test.
     */
    | 'objlitexpr';

/**
 * Where the stamped code can end up. `dispatcher` is the door this card is
 * about; `rest` is the direct-mount registrar; `none` means the value never
 * reaches an HTTP error envelope at all.
 *
 * [#9098] The `rest` door SPLIT, and the split is why this classification still
 * earns its keep. Its author-side responder (`sendDeclaredFault`,
 * `packages/rest/src/error-response.ts`) now takes `code: ErrorCode`, so a
 * refusal this repo DECIDES is narrowed by the compiler and can never be a
 * finding here. Its classification responder (`sendThrownError`, same file)
 * still takes `error: any` — deliberately, since narrowing what a CAUGHT error
 * may carry is an ADR-0112 contract decision rather than an internal typing one
 * — so a code stamped on a thrown value and passed through remains exactly the
 * reachability question this table answers. Both were spelled `sendError` until
 * #9098; that collision is what let the door's hole read as closed.
 *
 * [#9223] `plugin-route` is a THIRD door, surfaced by the widened scan: a plugin
 * that mounts its own Hono routes answers refusals with its own `c.json({
 * success: false, error: { code, message } })` and passes through neither the
 * dispatcher's `errorFromThrown` nor `packages/rest`'s doors. The envelope is
 * still an ADR-0112 `error.code` on a wire with a live reader, so a code that
 * reaches it is a registration question exactly like the other two.
 */
export type CodeDoor = 'dispatcher' | 'rest' | 'plugin-route' | 'none';

/**
 * [commit 44c917a47] `'boot-refusal'` was HERE, and is retired. It named a refusal raised
 * before any HTTP boundary exists — the CLI rethrows it and aborts — and until
 * #16404 the ledger ratified that class as not owed a row
 * (`MONGODB_MULTI_TENANT_UNSUPPORTED` was UNregistered by #8035 on "host boot
 * matching is not wire vocabulary"). #16404 deleted the exemption (the ledger
 * is the published face, door or no door), which left the verdict meaning only
 * "a registration this tree still owes" — #16449 discharged nine of those,
 * commit 613bfbd3d the remaining fourteen, and commit 44c917a47 widened
 * `check-dispatcher-error-vocabulary`'s face refusal from `packages/spec/src/`
 * to every published package's `src/`, which is what makes the verdict
 * unwritable: a row carrying it inside that face is now a
 * `published-face-unregistered` finding, and the whole scan population lives
 * inside it. A union member no site can legally carry is a place to park work,
 * so it comes out with the widening that closed it.
 *
 * ⛔ Do not reintroduce it for the next pre-HTTP producer the scan finds. Its
 * answer under #16404 is the ledger row, and the gate's `unclassified-site`
 * text says so. REACHABILITY is still recorded — on the ledger row, as the
 * `door: 'none'` reading each of the twenty-three registrations carries.
 */
export type CodeVerdict =
    /**
     * Reaches a wire and the ledger does not know it. Since #9106 the door
     * narrows — the unregistered spelling rides the wire's `declaredCode`
     * instead of `error.code`, so the body now parses; the producer's
     * semantic code is silently demoted off `error.code` until registered.
     * ⇒ #8846's registration input.
     */
    | 'pending-registration'
    /**
     * Authored OUTSIDE the platform — a metadata app's action code, carried
     * across the sandbox boundary deliberately (#7867). No ledger can enumerate
     * it; since #9106 it is demoted to the wire's `declaredCode` at the door
     * rather than reaching `error.code`. See `SANDBOX_AUTHORED_LIMB` below.
     */
    | 'sandbox-authored'
    /**
     * Belongs to a different vocabulary that merely spells itself `code` — a
     * Node errno, a driver errno, an automation RESULT envelope. Not an
     * ADR-0112 `error.code` and not the ledger's business (ADR-0112 D6/D6c
     * draw the same line for field-level and diagnostic codes).
     */
    | 'foreign-vocabulary'
    /**
     * [#9223] The site builds its code by INTERPOLATION, so no source scan can
     * say which codes it produces or whether they are registered — and a named
     * test does that job at runtime instead, by enumerating the family and
     * parsing each member against the closed union.
     *
     * This is the one verdict that does not decide reachability; it records a
     * DIVISION OF LABOUR, and it is deliberately hard to misuse:
     * `check-dispatcher-error-vocabulary` refuses it on any shape other than
     * `objlittemplate` (on a literal it would be an exemption from the registry
     * check — the very hole this gate exists to close) and fails when the
     * {@link UnregisteredCodeSite.pin} file does not exist.
     *
     * ⛔ Not a place to park a template nobody checks. If no runtime pin covers
     * the family, the fix is to stamp a LITERAL code per branch — then the scan
     * checks it like any other and the door can narrow it.
     */
    | 'runtime-pinned';

export interface UnregisteredCodeSite {
    /** The literal as it is stamped. */
    readonly code: string;
    /** Repo-relative file. No line number — line numbers rot, files do not. */
    readonly file: string;
    readonly shape: CodeStampShape;
    readonly door: CodeDoor;
    readonly verdict: CodeVerdict;
    /** Why this verdict — the evidence, not a restatement of the verdict. */
    readonly why: string;
    /**
     * [#9223] Required by `runtime-pinned`, meaningless otherwise: the
     * repo-relative test that does at runtime what the scan cannot do
     * statically. The gate checks that this file EXISTS — a deleted pin would
     * otherwise leave the row asserting a guarantee nothing provides.
     */
    readonly pin?: string;
}

/**
 * Every site where a code the ledger does not know is stamped onto a value,
 * measured over `packages/**` non-test source and classified.
 *
 * MEASURED, not chosen. Re-derive with:
 *   node scripts/check-dispatcher-error-vocabulary.mjs --report
 */
export const UNREGISTERED_CODE_SITES: readonly UnregisteredCodeSite[] = [
    // ── pending registration: none. The first derivation reported seven codes
    // (FLOW_FAILED, QUERY_OBJECT_MISMATCH, ERR_AUTONUMBER_COLLISION,
    // ERR_TRANSACTION_UNSUPPORTED, ERR_CROSS_DATASOURCE_TRANSACTION_WRITE,
    // ERR_HOOK_TARGET_REBIND, FIELD_VISIBILITY_UNRESOLVED) and #8846 registered
    // all seven in ERROR_CODE_LEDGER, so their rows ratcheted out — a
    // registered code is skipped by the scan, and a `pending-registration` row
    // whose code is registered fails the gate in the other direction. The loop
    // has since run a second full cycle: #9223's widened scan reported
    // UNIQUE_SCOPE_CONFIRMATION_REQUIRED at the marketplace install seam's
    // `plugin-route` door (stamped through a constant in an object literal, the
    // shape `objlit` could not see), and #9246 registered it under
    // `@objectstack/cloud-connection`, ratcheting that row out the same way.
    // #9460's further-widened scan then reported two sites at once — the flow
    // save door's conversion-conflict 409 and `owd_widening_forbidden` — and
    // #9567 registered the former under `@objectstack/metadata-protocol`,
    // ratcheting only that row out (the code itself retired with its last
    // producer in protocol 18, #24001); `owd_widening_forbidden`'s lowercase spelling is a
    // naming decision, not a plain admission, so it stays pending below. A
    // future unswept producer lands here as an `unclassified-site` finding and
    // gets a new row (then a spec-lane registration, then the row comes out
    // again). ──
    //
    // ── [#16449] Third full cycle, under the #16404 ruling (the ledger is the
    // published face; every code shipped in `dist` is registered, door or no
    // door): the nine `boot-refusal` rows measured unregistered on that card's
    // tree — `OBJECT_OWNERSHIP_CONFLICT` (`@objectstack/objectql`), the seven
    // `STACK_*` `defineStack` refusals and `PLUGIN_UI_REQUIRED_KEY_MISSING`
    // (`@objectstack/spec`) — were registered and ratcheted out; the
    // reachability each row recorded now lives on its ledger row. The
    // `packages/spec/src/**` can no longer carry one at all —
    // `check:dispatcher-error-vocabulary` refuses any verdict there but
    // `foreign-vocabulary` / `runtime-pinned`. ──
    //
    // ── [commit 613bfbd3d] Fourth cycle, the rest of that class: the fourteen
    // `boot-refusal` rows that remained after #16449 — the nine
    // `@objectstack/core` refusals (the three ADR-0130 D4 artifact-package
    // refusals, the four `MigrationJournalRefusal` codes,
    // `SERVICE_NOT_REGISTERED`, `PLUGIN_CONTRACT_VIOLATION`),
    // `MIXED_ARTIFACT_COLLECTION_SHAPE` (`@objectstack/runtime`),
    // `DUPLICATE_ARTIFACT_OBJECT_NAME` (`@objectstack/objectql`), the two
    // drivers' `*_MULTI_TENANT_UNSUPPORTED` refusals and
    // `WALLED_MEMBERSHIP_POLICY_UNDECLARED` (`@objectstack/organizations`) —
    // were registered under their stamping packages and ratcheted out
    // (`stale-row`), the reachability each row recorded now carried on its
    // ledger row.
    //
    // ── [commit 44c917a47, second half] The class is now closed MECHANICALLY rather than
    // by having been emptied once. `check-dispatcher-error-vocabulary`'s face
    // refusal, which #16449 could only afford over `packages/spec/src/`, covers
    // every published package's `src/` — the whole of this scan's population on
    // this tree (52 sites: 47 published-face, 5 spec-face) — so a site here is
    // a ledger member, a `foreign-vocabulary` or a `runtime-pinned` template
    // and nothing else, and the `boot-refusal` verdict that used to park one
    // between is retired from `CodeVerdict` above. The single carve-out is
    // `pending-registration` outside `packages/spec/src/`, granted 2026-09-08
    // and owed to #8846; the gate's header dates it and every run prints how
    // many rows still stand on it. A future pre-HTTP producer the scan finds
    // lands here as an `unclassified-site` and its way out is the ledger row,
    // not a row here. ──

    // ── runtime-pinned: an interpolated family, checked where it can be ─────
    {
        code: 'APPROVAL_*_FAILED',
        // [#23050 slice 3] Re-pointed, not re-judged: the three factories moved,
        // unedited, with `RestServer#registerApprovalsEndpoints`' body.
        file: 'packages/rest/src/approvals-routes.ts',
        shape: 'objlittemplate',
        door: 'rest',
        verdict: 'runtime-pinned',
        pin: 'packages/rest/src/rest-approvals-wire-codes.test.ts',
        why:
            "Three approvals route factories (`decisionRoute`, `flowMoveRoute`, `threadRoute`) spell the " +
            'terminal 500 catch\'s code as a template — `` `APPROVAL_${action.toUpperCase()}_FAILED` `` and ' +
            'two siblings — so the family, not a literal, is what exists in source. All nine codes the ' +
            'family produces are registered in the ledger, and this row\'s pin is what keeps that true: it enumerates the ' +
            'registered `POST /approvals/requests/:id/<action>` routes and asserts the code each catch arm ' +
            "would generate parses against ApiErrorSchema's closed union, mirroring the production " +
            "template exactly (single-occurrence `.replace('-', '_')` included). So a tenth action route " +
            'whose generated code nobody registers fails THERE, mechanically. This row records that ' +
            'division of labour instead of letting the scan imply it checked something it cannot: the scan ' +
            'reports a template-spelled code under its family identity rather than dropping it, so it ' +
            'SEES the template, and seeing it is what makes the pin an ' +
            'accounted-for half rather than a local habit in one package.',
    },

    // ── sandbox-authored: outside any ledger, by design ────────────────────
    // (no source site — the producer is tenant code; see SANDBOX_AUTHORED_LIMB)

    // ── foreign vocabularies: spelled `code`, not an ADR-0112 error.code ────
    // [#14553] The navigation-contribution relocation diagnostic.
    {
        code: 'nav_contribution_group_missing',
        file: 'packages/objectql/src/nav-contribution-diagnostics.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'ADR-0112 D6c by name, on all four of its tests: it ships as PAYLOAD of a success (carried on ' +
            'the served app, and in the `warnings` list of `os build --json` AND `os validate --json`, ' +
            'from runs that exit 0), it describes an ARTIFACT rather than a request (which app, which ' +
            'package, which group id), its severity is `warning` and cannot be anything else, and no ' +
            'path routes it to ' +
            '`error.code` — the producer is a read-time FOLD (`applyNavContributions`) and a compile ' +
            'step, neither of which throws. The card that added it added the diagnostic and ' +
            'deliberately added NO refusal: the contribution is still relocated to the app\'s top ' +
            'level and still installs, so there is no failing request for a catalog to govern. Hence ' +
            'lowercase and out of the ledger, ' +
            'exactly as D6c prescribes for `metadata-diagnostics.ts` and `build-probes.ts`, whose ' +
            '`{ severity, artifact, ref, code, message, fix }` family this record is shaped after. ' +
            'Reported here rather than delegated to `check:error-code-casing` because the constant is ' +
            'REFERENCED (`objlitconst`), not quoted at the stamp — that gate\'s lowercase patterns all ' +
            'need a literal beside the token, so this position is this gate\'s to classify.',
    },
    // [#39053] The navigation-contribution retired-group-id notice.
    {
        code: 'nav_contribution_group_renamed',
        file: 'packages/objectql/src/nav-contribution-diagnostics.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'ADR-0112 D6c, on the same four tests as `nav_contribution_group_missing` beside it: it ships ' +
            'as PAYLOAD of a success (a registry log line, and the `warnings` list of `os build --json` and ' +
            '`os validate --json`, from runs that exit 0), it describes an ARTIFACT (which app, which ' +
            'package, which retired group id, which group took it over), its severity is `warning` only, ' +
            'and no path routes it to `error.code`: the contribution LANDS in the group whose ' +
            '`renamedFrom` lists the id, so there is no failing request for a catalog to govern. ' +
            'Lowercase and out of the ledger; reported here because the constant is REFERENCED ' +
            '(`objlitconst`), not quoted at the stamp.',
    },
    {
        code: 'TEXT',
        file: 'packages/cli/src/commands/generate.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'Not a vocabulary of codes at all — it is the SQL column type for the `code` FIELD TYPE ' +
            "(a code editor), one entry of `FIELD_TYPE_SQL_MAP`, whose keys are `FieldType` members and " +
            'whose values are DDL types. The scan reaches it because the key is spelled `code` and the ' +
            'value happens to be upper-case; its siblings (`signature: \'TEXT\'`, `qrcode: \'TEXT\'`) ' +
            'are the same string and are invisible only because their keys are not `code`. Nothing here ' +
            'is thrown, returned, or stamped on an envelope: the value is interpolated into generated ' +
            "`CREATE TABLE` text by `os generate migration --format sql`. The twin entry in " +
            '`FIELD_TYPE_MAP` reads `code: \'string\'` and is below the grammar for the same reason ' +
            'this one is above it — case, not meaning.',
    },
    {
        code: 'MODULE_NOT_FOUND',
        file: 'packages/types/src/node.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "Node's own errno, synthesized so `isModuleNotFoundError` keeps answering true for a host " +
            'import failure. Every caller classifies on it in-process; it names a module resolution ' +
            'outcome, not a request refusal.',
    },
    {
        code: 'IMPERSONATION_ROTATION_FAILED',
        file: 'packages/plugins/plugin-auth/src/impersonation-bearer-rotation.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth's own `APIError` vocabulary, and it cannot reach this door: `domains/auth.ts` " +
            'catches everything the auth service throws and answers `deps.error(INTERNAL_ERROR_MESSAGE, 500)` ' +
            '— the message withheld UNCONDITIONALLY and the code status-derived, never `errorFromThrown`. ' +
            'better-auth answers its own failures with a `Response` rather than by throwing, and ' +
            'that body is returned untouched as `result`. So the string never lands in an ADR-0112 ' +
            '`error.code`. This is the row that shows why verdicts are DECLARED: it is written exactly ' +
            'like FLOW_FAILED and a documented catch one layer up makes it unreachable.',
    },
    {
        code: 'FAILED_TO_UNLINK_LAST_ACCOUNT',
        file: 'packages/plugins/plugin-auth/src/auth-manager-database-hooks.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth's own BASE_ERROR_CODES member, the one its `/unlink-account` answers when the " +
            'binding is the last. Thrown as `new APIError(\'BAD_REQUEST\', { code, message })` from the ' +
            "account-delete hook of that same endpoint, where a binding that is held does not count as a " +
            "way in, so the caller reads one answer for one refusal. It leaves as the vendor's " +
            '`Response`, returned untouched, and never reaches an ADR-0112 `error.code`.',
    },
    {
        code: 'YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER',
        // [#25224] The stamp moved with `assertRemoveMemberPermitted`'s body.
        file: 'packages/plugins/plugin-auth/src/auth-manager-actor-guards.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth's own APIError vocabulary — the vendor's `YOU_ARE_NOT_ALLOWED_TO_*` family, " +
            'thrown as `new APIError(\'FORBIDDEN\', { message, code })` so the remove-member guard\'s ' +
            'refusal SET stays byte-for-byte the vendor\'s (see the contract note in ' +
            '`remove-member-permission-guard.ts`; only the envelope differs). It cannot reach this door, ' +
            'by the same route the IMPERSONATION_ROTATION_FAILED row documents and re-verified here: ' +
            '`domains/auth.ts` catches everything the auth service throws and answers ' +
            '`deps.error(INTERNAL_ERROR_MESSAGE, 500)` — unconditionally, never `errorFromThrown`. ' +
            'So the string never lands in an ADR-0112 `error.code`.',
    },
    // ── [#10352] better-auth's OWN vocabulary, now restamped in-repo ───────
    //
    // These four became visible to this scan for the same reason the success
    // body became visible to `check-route-envelope`: #9968 reimplements the
    // vendor's `/admin/impersonate-user` handler in this repo — in place, on
    // the `admin` plugin's own `endpoints` record — so ObjectStack's ADR-0068
    // platform admin can pass it. Codes that were previously RELAYED from
    // inside `node_modules` are now stamped by a literal this repo builds. The
    // refusal SET did not change: three of the four are read at runtime off
    // `plugin.$ERROR_CODES` and the quoted literal beside each is only the
    // fallback spelling for a vendor bump that drops the key.
    //
    // Why they cannot reach an ADR-0112 `error.code`, verified rather than
    // inherited: they are thrown as better-auth's `APIError` from inside a
    // better-auth ENDPOINT, and better-auth answers its own failures with a
    // `Response` instead of throwing. `AuthManager.handleRequest` returns that
    // `Response` untouched (it only LOGS `status >= 500`) and
    // `domains/auth.ts` passes it on as `{ handled: true, result: response }`,
    // so `errorFromThrown` is never reached. The other direction is closed by
    // that same file: anything the auth service DOES throw is answered
    // `deps.error(INTERNAL_ERROR_MESSAGE, 500)` with a status-derived code,
    // unconditionally (#5085). Same route the IMPERSONATION_ROTATION_FAILED
    // and YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER rows already document.
    //
    // ⚠️ `door: 'none'` here records `none of the three ADR-0112 doors`, NOT
    // `invisible`: each refusal IS served to the client, in the vendor's flat
    // `{ message, code }` shape. That this endpoint's bodies are the vendor's
    // wire rather than this repo's envelope is not inferred here — it is the
    // 2026-08-21 maintainer ruling (landed in commit 6abc4df03), carried in `check-route-envelope`
    // as the `vendorWire` entry for this same file.
    //
    // ⛔ `pending-registration` would be FALSE for all four. That verdict says
    // the code belongs in #8846's ledger batch, i.e. that ObjectStack owns it.
    // These are better-auth's constants; registering them would promote a
    // vendor spelling into the platform vocabulary every consumer branches on
    // — what the SANDBOX_AUTHORED_LIMB note refuses for `DUPLICATE`, for the
    // same reason — and a vendor rename would leave the ledger member
    // outliving its only producer.
    {
        code: 'YOU_ARE_NOT_ALLOWED_TO_IMPERSONATE_USERS',
        file: 'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.1's own admin-plugin vocabulary — verified in the then-installed vendor at " +
            '`dist/plugins/admin/error-codes`, spelled there exactly as it is here — and read at runtime ' +
            'off `plugin.$ERROR_CODES`, never retyped. The caller-side refusal, raised ' +
            "`APIError.from('FORBIDDEN', notAllowed)` inside a better-auth endpoint, so it leaves as the " +
            "vendor's own `Response` and never as a throw this repo classifies. See the section note " +
            'above for the measured path and for why registering a vendor constant would be false.',
    },
    {
        code: 'YOU_CANNOT_IMPERSONATE_ADMINS',
        file: 'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The target-side twin of the row above, from the same better-auth 1.7.1 file ' +
            "(`dist/plugins/admin/error-codes`), likewise read off `plugin.$ERROR_CODES` and raised " +
            "`APIError.from('FORBIDDEN', cannotImpersonateAdmins)`. The in-repo re-implementation of the " +
            "vendor's impersonation handler, which admits an ADR-0068 platform admin, makes it reachable for the " +
            "first time — the vendor gated it on the legacy `user.role` scalar nothing writes post " +
            "ADR-0068 D2, so the vendor's own promise was inert — but reachable in the vendor's wire " +
            "shape under the vendor's spelling, which changes nothing about whose vocabulary it is.",
    },
    {
        code: 'FAILED_TO_CREATE_USER',
        file: 'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.1's BASE_ERROR_CODES member, surfaced through the `admin` plugin's " +
            "`$ERROR_CODES` and raised `APIError.from('INTERNAL_SERVER_ERROR', failedToCreate)` when the " +
            'impersonation session cannot be minted. Same vendor, same endpoint and same wire as the two ' +
            'rows above.',
    },
    {
        code: 'USER_NOT_FOUND',
        file: 'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.1's BASE_ERROR_CODES member, raised `APIError.from('NOT_FOUND', " +
            'USER_NOT_FOUND)`. The one of the four NOT read off `$ERROR_CODES`, for a reason written at ' +
            'its declaration site: it lives on the ROOT `better-auth` entry, and importing that entry ' +
            'makes admin-plugin CONSTRUCTION depend on a module several suites in this package ' +
            "`vi.mock`, where vitest throws on a missing export and `addOptionalPlugin`'s catch then " +
            'swallows the whole `admin` plugin — measured. So it is restated as a local constant and ' +
            "`admin-impersonate-endpoint.test.ts` pins it equal to the vendor's own " +
            '`BASE_ERROR_CODES.USER_NOT_FOUND`. That pin is what keeps the restatement from drifting ' +
            "into a code this repo owns by accident: it is still the vendor's string on the vendor's " +
            'wire, and a vendor rename turns the pin red rather than silently minting a local code.',
    },
    {
        code: 'INVALID_EMAIL_OR_PASSWORD',
        file: 'packages/plugins/plugin-auth/src/sign-in-lockout-refusal.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.12's BASE_ERROR_CODES member, the answer its own `/sign-in/email` gives a " +
            "wrong password (`dist/api/routes/sign-in.mjs`, `APIError.from('UNAUTHORIZED', " +
            "BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD)`). ADR-0069 D2's `lockoutRefusal: 'uniform'` " +
            'answers a locked account at every other door that ends in a session with exactly that ' +
            "answer: the sentence is read off the vendor's constant, the code is the vendor's spelling, " +
            'and `locked-account-every-sign-in-door.test.ts` holds the whole answer equal to the one ' +
            "`/sign-in/email` gives, so a vendor rename turns that pin red rather than minting a local " +
            "code. Raised inside a better-auth endpoint, it leaves as the vendor's own `Response`. " +
            'Registering it would promote a vendor spelling into the platform vocabulary, for the ' +
            'reason the section note above gives.',
    },
    {
        code: 'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION',
        file: 'packages/plugins/plugin-auth/src/list-user-invitations-verification.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.2's own organization-plugin vocabulary — verified in the then-installed " +
            'vendor at `dist/plugins/organization/error-codes`, spelled there exactly as it is here — ' +
            'and read at runtime off `plugin.$ERROR_CODES`; the local restatement is only the fallback ' +
            'for a plugin object carrying no `$ERROR_CODES`, and ' +
            "`list-user-invitations-verification.test.ts` pins it equal to the vendor's own entry so a " +
            'vendor rename turns the pin red rather than silently minting a local code. Raised ' +
            "`APIError.from('FORBIDDEN', verificationRequired)` inside the rebuilt " +
            '`/organization/list-user-invitations` better-auth endpoint, so it leaves as the ' +
            "vendor's own `Response` on the vendor's wire — the identical refusal the vendor handler " +
            'raised unconditionally before the rebuild — and never as a throw this repo classifies.',
    },
    {
        code: 'EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION',
        file: 'packages/plugins/plugin-auth/src/invitation-accept-verified-email.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "the then-installed better-auth 1.7.12's own organization-plugin vocabulary — spelled exactly so in the " +
            'installed vendor at `dist/plugins/organization/error-codes.mjs`, the code its own ' +
            '`/organization/accept-invitation` answers when `requireEmailVerificationOnInvitation` is on ' +
            "(`crud-invites.mjs`) — and read at runtime off `plugin.$ERROR_CODES`; the local " +
            'restatement is only the fallback for a plugin object carrying no `$ERROR_CODES`, and ' +
            "`invitation-accept-verified-email.test.ts` pins it equal to the vendor's own entry so a " +
            "vendor rename turns the pin red rather than minting a local code. Raised " +
            "`APIError.from('FORBIDDEN', …)` from the vendor's `beforeAcceptInvitation` hook inside the " +
            "accept endpoint, so it leaves as the vendor's own `Response` on the vendor's wire " +
            'and never as a throw this repo classifies.',
    },
    {
        code: 'ORGANIZATION_ALREADY_EXISTS',
        file: 'packages/plugins/plugin-auth/src/create-recorded-first.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "the then-installed better-auth 1.7.29's own organization-plugin vocabulary, spelled exactly so in the installed " +
            'vendor at `dist/plugins/organization/error-codes.mjs`. Raised as an `APIError` inside `/organization/create`, so it leaves as the vendor\'s own `Response`. ' +
            'The vendor answers it when its own look finds the row; this file answers it when the row was ' +
            'recorded after that look, so requests sent together read what requests sent in turn read. ' +
            "`parallel-creates.real-engine.test.ts` holds the restated code and message equal to the vendor's " +
            'own entry, so a vendor rename turns that pin red rather than minting a local code. Registering ' +
            'it would promote a vendor spelling into the platform vocabulary, for the reason the section ' +
            'note above gives.',
    },
    {
        code: 'TEAM_ALREADY_EXISTS',
        file: 'packages/plugins/plugin-auth/src/create-recorded-first.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "better-auth 1.7.29's own organization-plugin vocabulary, spelled exactly so in the installed " +
            'vendor at `dist/plugins/organization/error-codes.mjs`. Raised as an `APIError` inside ' +
            '`/organization/create-team` and `/organization/update-team`, so it leaves as the vendor\'s own `Response`. ' +
            'The vendor declares it and never looks for a team of that name; this file answers it when the ' +
            'store refuses the name, with a sentence of its own. `parallel-creates.real-engine.test.ts` holds ' +
            "the code to the vendor's own entry, so a vendor rename turns that pin red rather than minting a " +
            'local code. Registering it would promote a vendor spelling into the platform vocabulary, for the ' +
            'reason the section note above gives.',
    },
    {
        code: 'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION',
        file: 'packages/plugins/plugin-auth/src/create-recorded-first.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "the then-installed better-auth 1.7.29's own organization-plugin vocabulary, spelled exactly so in the installed " +
            'vendor at `dist/plugins/organization/error-codes.mjs`. Raised as an `APIError` inside `/organization/invite-member`, so it leaves as the vendor\'s own `Response`. ' +
            'The vendor answers it when its own look finds the row; this file answers it when the row was ' +
            'recorded after that look, so requests sent together read what requests sent in turn read. ' +
            "`parallel-creates.real-engine.test.ts` holds the restated code and message equal to the vendor's " +
            'own entry, so a vendor rename turns that pin red rather than minting a local code. Registering ' +
            'it would promote a vendor spelling into the platform vocabulary, for the reason the section ' +
            'note above gives.',
    },
    {
        code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION',
        file: 'packages/plugins/plugin-auth/src/create-recorded-first.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            "the then-installed better-auth 1.7.29's own organization-plugin vocabulary, spelled exactly so in the installed " +
            'vendor at `dist/plugins/organization/error-codes.mjs`. Answered by the administrator add-member door, which already relays the vendor\'s code in its own envelope. ' +
            'The vendor answers it when its own look finds the row; this file answers it when the row was ' +
            'recorded after that look, so requests sent together read what requests sent in turn read. ' +
            "`parallel-creates.real-engine.test.ts` holds the restated code and message equal to the vendor's " +
            'own entry, so a vendor rename turns that pin red rather than minting a local code. Registering ' +
            'it would promote a vendor spelling into the platform vocabulary, for the reason the section ' +
            'note above gives.',
    },

    {
        code: 'OS_METADATA_CONVERTED',
        file: 'packages/spec/src/conversions/apply.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The ADR-0087 D4 conversion-notice vocabulary, not an error vocabulary at all: ' +
            '`applyConversions` PASSES this code to an `onNotice` callback in a structured ' +
            'ConversionNotice, and the loader, `validate` and the MCP deprecations surface consume that ' +
            'shape. Nothing is thrown and no envelope is built — a structured record that merely ' +
            'spells itself `code`.',
    },
    {
        code: 'OS_METADATA_CONVERTED',
        file: 'packages/metadata-core/src/artifact-forward-conversion.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The same ADR-0087 conversion-notice vocabulary as the apply.ts row above, met at a TYPE ' +
            'position: `ArtifactConversionNotice.code` is the literal in a structural mirror of ' +
            "ConversionNotice, declared so the artifact-ingestion forward-conversion policy — which runs the " +
            'ADR-0087 conversions over an artifact built by older tooling before its strict parse — ' +
            'keeps the spec ROOT import out of its public declaration surface (the root reference made ' +
            "every downstream type program load the 2MB root twice and pushed a TEST_DEBT re-measure " +
            "over CI's tsc heap ceiling). A literal type stamps nothing at runtime — notices flow to an " +
            '`onNotice` callback exactly as in the row above, nothing is thrown and no envelope is ' +
            'built; the mirror is pinned against the real declaration in both assignability directions ' +
            'by `artifact-forward-conversion.test.ts`.',
    },
    {
        code: 'OS_METADATA_CONVERSION_TODO',
        file: 'packages/spec/src/conversions/apply.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The TODO twin of the OS_METADATA_CONVERTED row: handed to `onTodo` when a conversion ' +
            'recognises a pre-protocol shape it has no lossless rewrite for and leaves the site as ' +
            "stored (ADR-0087 D3's structured TODO, never silence). The stored-metadata migration " +
            'pass flattens it onto its report rows, where `os migrate meta --stored` prints it; it ' +
            'carries no `code` there. A callback payload, not a thrown error and not a response body.',
    },
    {
        code: 'OS_METADATA_CONVERSION_TODO',
        file: 'packages/services/service-automation/src/engine-registration.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The same conversion-TODO vocabulary as the apply.ts row above, stamped by the automation ' +
            'engine for a site its flow registration refuses once the parse has accepted the flow: ' +
            "`canonicalizeStoredFlow` returns it in `todos` beside the chain's own TODOs, and the " +
            'stored-metadata migration pass flattens it onto its report rows exactly as it does those, ' +
            'with no `code`. A returned record, not a thrown error and not a response body: ' +
            '`registerFlow` throws its own plain refusal and never this.',
    },
    {
        code: 'ERR_BULK_PER_ROW_HOOK_LIMIT',
        file: 'packages/spec/src/data/bulk-write-hook-conformance.ts',
        shape: 'objlitconst',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The declaring source rules on this itself, in the doc comment on the constant: ' +
            '"Deliberately an `ERR_`-prefixed operational code on the thrown error\'s own property bag, ' +
            'NOT an ADR-0112 wire code … minting a member of it by side effect is the exact ' +
            '`declared != enforced` shape that vocabulary exists to prevent." It is RETURNED in a ' +
            '`BulkPerRowHookBudgetVerdict` by a function documented pure and total (no throw); the engine ' +
            'raises, the contract decides.',
    },
    {
        code: 'SQLITE_ERROR',
        file: 'packages/spec/src/migrations/entries/semantic/18.driver-sql-unresolvable-where-column-refused.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why: "A SQLite driver errno quoted in a migration entry's before/after sample. Not a producer.",
    },
    {
        code: 'SQLITE_ERROR',
        file: 'packages/spec/src/migrations/registry.ts',
        shape: 'objlit',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why: 'Same driver errno, same migration sample, carried in the registry index.',
    },

    // ── pending registration [#9460]: found by the widened scan ────────────
    // This row is the deliverable of #9460, not a regression: the scan could
    // not SEE the site before it learned the stamp shape below (a
    // code-carrying helper), so "no finding" meant "not looked at", which is
    // the failure this gate exists to prevent. Its sibling from the same
    // #9460 batch, the flow save door's conversion-conflict 409, ratcheted out
    // via #9567 (see the running log above); this one stays pending because admitting it AS
    // SPELLED is what ADR-0112 D1 forbids — the rename-or-keep-the-#9106-demote
    // call is the spec lane's and is not resolved here.
    {
        code: 'owd_widening_forbidden',
        file: 'packages/plugins/plugin-security/src/object-posture-gate.ts',
        shape: 'codehelper',
        door: 'rest',
        verdict: 'pending-registration',
        why:
            'The ADR-0090 D7 / ADR-0086 D1 refusal: an environment overlay may only TIGHTEN a packaged ' +
            "object's OWD. The token reaches the wire verbatim but NOT in `code` — it rides the wire in " +
            'TWO fields because the flat REST door narrows like every other door: the 403 body carries the ' +
            'closed member the status derives in `code` (`PERMISSION_DENIED`) and this string, unchanged, ' +
            'in the open `declaredCode` sibling beside it. `packages/rest/src/meta-object-owd-gate.test.ts` ' +
            'drives `PUT /api/v1/meta/object/:name` and asserts BOTH fields on the refusal body. So the ' +
            'body PARSES (`ApiErrorSchema.declaredCode` is an open `z.string()`), and a consumer keying on ' +
            '`code` alone reads a generic `PERMISSION_DENIED` and cannot tell this refusal from any other ' +
            '403. ⚠️ That demote is not an escape from this table — it is the shape this file\'s header ' +
            'already names: the body parses, and what an unswept producer loses instead is its semantic ' +
            'code, silently demoted off `error.code` until registered. Which is exactly what a ' +
            '`pending-registration` row records, and registering the code is still what ratchets it out. ' +
            'Invisible to BOTH vocabulary gates until the scan learned the code-carrying helper shape, and not for ' +
            'its casing: the file throws ' +
            'through a code-carrying helper (`postureError(code, message)`), so the stamp `(err as any).code ' +
            '= code` knows the token `code` but not the value, while the call site knows the value and never ' +
            'writes the token. Every pattern in this gate and in `check:error-code-casing` anchors on that ' +
            'token, so both read the file and both reported nothing. ⚠️ The spelling is LOWERCASE, so ' +
            'ADR-0112 D1 forbids registering it as spelled — the call between renaming it and keeping the ' +
            'demote (the closed member in `code`, this spelling in `declaredCode`) is ' +
            "the `packages/spec` lane's; until that lane registers a code the standing demote answers " +
            'this spelling, and the call is NOT decided here. The row records ' +
            'that a live wire code is outside the vocabulary; it does not prescribe the remedy.',
    },

    // ── pending registration [commit c1d274de7]: a metadata-tree refusal that reaches a
    // ── dispatcher-door read ───────────────────────────────────────────────
    // Not a widened scan and not a demotion: this producer is NEW. Commit c1d274de7 made
    // `FilesystemLoader.list()` (and the shared `loadMany()` walk behind it)
    // refuse a metadata name derived from more than one file, where before it
    // reported the name twice and served the first by extension precedence.
    // The refusal carries the ADR-0112 envelope the ruling ordered, which is
    // what puts a site here to classify.
    {
        code: 'AMBIGUOUS_METADATA_STEM',
        file: 'packages/metadata/src/loaders/ambiguous-metadata-stem.ts',
        shape: 'classconst',
        door: 'dispatcher',
        verdict: 'pending-registration',
        why:
            "The ambiguous-metadata-stem refusal: two files under one `ROOT/TYPE/` deriving one metadata name across this "
            + 'loader\'s REGISTERED extensions is an authoring error, refused with both paths and the type '
            + 'named rather than resolved by the `.json` → `.yaml` → `.yml` → `.ts` → `.js` precedence '
            + '(maintainer ruling, director seat, 2026-09-05, option 1 of three). ⭐ Reachability, which is '
            + 'the only question this table answers, is DERIVED FROM THE CALL GRAPH and is a single '
            + 'uncaught hop: `MetadataManager.listNames()` and `list()` re-raise this error rather than '
            + 'absorbing it into their per-loader degradation (that discrimination is the point — a storage '
            + 'outage still degrades), `listObjects()` is `list(\'object\')`, and '
            + '`packages/runtime/src/domains/mcp.ts` `listObjectSummaries` awaits `meta.listObjects()` with '
            + 'NO `try` around it, on the MCP bridge\'s request path. So the throw leaves the domain handler '
            + 'and reaches `HttpDispatcher.errorFromThrown` — the dispatcher door. ⚠️ The measured in-repo '
            + 'population of trees that can raise it is ZERO (a walk of 7,770 tracked files over 526 '
            + 'directories found no stem collision among the registered extensions), so no existing tree '
            + 'reaches the door today; the row records the PRODUCER, which is what this table is for, and '
            + 'a producer nobody triggers yet is exactly the one that hides. The door narrows (see this '
            + "file's header), so the body parses and `AMBIGUOUS_METADATA_STEM` rides `declaredCode` "
            + 'while `error.code` '
            + 'takes the member the 500 derives — the demote this verdict names. ⛔ Registering it widens '
            + '`ApiErrorSchema.code` and is the `packages/spec` lane\'s call, NOT made here: this row is '
            + 'that batch\'s input, and the registration is what ratchets it out again.',
    },

    // ── [commit 3800e4293] field-level catalogs, reached by the OBJECT-LITERAL helper ──
    //
    // The 29 rows below are the whole verdict cost of widening `codehelper` to
    // the object-literal stamp position, and they are one genre from end to
    // end: ADR-0114 D2 `FieldErrorCode` members, stamped by four validation
    // helpers that take the code as a PARAMETER and build a field-error record
    // around it. Nothing here reaches `error.code`.
    //
    // ⭐ The evidence is stronger than a reading of the call sites, and that is
    // why this whole block can share one argument. Each helper's `code`
    // parameter is TYPED to `FieldErrorCode` — the closed `z.enum` in
    // `packages/spec/src/api/errors.zod.ts`, which `FieldErrorSchema.code`
    // parses and which ADR-0114 D2 governs. So the vocabulary these sites stamp
    // is already compiler-enforced against a catalog that is not the ledger's,
    // and it lands at `ApiError.details.fields[].code`, one level below
    // `error.code`. ADR-0112 D6 draws exactly this line: a field-level code is
    // not wire vocabulary and is not #8846's business.
    //
    // ⚠️ `door: 'none'` here means "does not reach `error.code`", not "never
    // leaves the process" — these DO travel to a client, inside
    // `details.fields[]`. The door this table asks about is the `error.code`
    // door, and the enum above is what guards the other one.
    // fail() — record-validator.ts
    {
        code: 'required',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'required\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_type',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_type\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_boolean',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_boolean\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_number',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_number\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_date',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_date\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_time',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_time\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_email',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_email\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_url',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_url\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_phone',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_phone\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_format',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_format\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_shape',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_shape\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, ' +
            'so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_option',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'invalid_option\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'min_length',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'min_length\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'max_length',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'max_length\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'min_value',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'min_value\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'max_value',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'max_value\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'max_scale',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'max_scale\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'max_precision',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'max_precision\' is one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so ' +
            'no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'value_domain',
        file: 'packages/objectql/src/validation/record-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'record-validator\'s `fail(code: FieldErrorCode, …)` builds one `{ field, code, def, constraint, ' +
            'messageKey, options, value }` per violated constraint. Its `code` parameter is typed `code: ' +
            'FieldErrorCode`, so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'value_domain\' is one of them — the field-level `valueDomain` write-path refusal. It ' +
            'reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be owed for it ' +
            '(ADR-0112 D6).',
    },
    // fallback() — rule-validator.ts
    {
        code: 'invalid_initial_state',
        file: 'packages/objectql/src/validation/rule-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'rule-validator\'s `fallback(code, …)` builds the state-machine field error `{ field, code, ' +
            'message, label }`. Its `code` parameter is typed `code: \'invalid_initial_state\' | ' +
            '\'invalid_transition\'`, so the value is a member of the closed ADR-0114 D2 catalog by ' +
            'construction; \'invalid_initial_state\' is one of them. It reaches ' +
            '`ApiError.details.fields[].code`, never `error.code`, so no ledger row can be owed for it ' +
            '(ADR-0112 D6).',
    },
    {
        code: 'invalid_transition',
        file: 'packages/objectql/src/validation/rule-validator.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'rule-validator\'s `fallback(code, …)` builds the state-machine field error `{ field, code, ' +
            'message, label }`. Its `code` parameter is typed `code: \'invalid_initial_state\' | ' +
            '\'invalid_transition\'`, so the value is a member of the closed ADR-0114 D2 catalog by ' +
            'construction; \'invalid_transition\' is one of them. It reaches `ApiError.details.fields[].code`, ' +
            'never `error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    // coerceError() — import-coerce.ts
    {
        code: 'invalid_boolean',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_boolean\' is ' +
            'one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row ' +
            'can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_date',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_date\' is ' +
            'one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row ' +
            'can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_time',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_time\' is ' +
            'one of them — a refused `time` cell takes the code the write door gives the same value. It ' +
            'reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be owed for ' +
            'it (ADR-0112 D6).',
    },
    {
        code: 'invalid_number',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_number\' is ' +
            'one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row ' +
            'can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_option',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_option\' is ' +
            'one of them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row ' +
            'can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'reference_ambiguous',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'reference_ambiguous\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'reference_not_found',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'reference_not_found\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'reference_out_of_scope',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'reference_out_of_scope\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    {
        code: 'unit_ambiguous',
        file: 'packages/core/src/utils/import-coerce.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'import-coerce\'s `coerceError(meta, field, code: FieldErrorCode, …)` builds the per-cell ' +
            '`FieldCoerceError` an import row reports. Its `code` parameter is typed `code: FieldErrorCode`, ' +
            'so the value is a member of the closed ADR-0114 D2 catalog by construction; ' +
            '\'unit_ambiguous\' is one of them. It reaches `ApiError.details.fields[].code`, never ' +
            '`error.code`, so no ledger row can be owed for it (ADR-0112 D6).',
    },
    // invalidQueryParam() — query-param.ts
    {
        code: 'invalid_boolean',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_boolean\' is one of ' +
            'them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be ' +
            'owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_number',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_number\' is one of ' +
            'them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be ' +
            'owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_option',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_option\' is one of ' +
            'them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be ' +
            'owed for it (ADR-0112 D6).',
    },
    {
        code: 'invalid_type',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'invalid_type\' is one of ' +
            'them. It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be ' +
            'owed for it (ADR-0112 D6).',
    },
    {
        code: 'max_value',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'max_value\' is one of them. ' +
            'It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be owed ' +
            'for it (ADR-0112 D6).',
    },
    {
        code: 'min_value',
        file: 'packages/runtime/src/query-param.ts',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'query-param\'s `invalidQueryParam(param, code: FieldErrorCode, …)` hands `validationFailure` a ' +
            'single `{ field, code, message }`. Its `code` parameter is typed `code: FieldErrorCode`, so the ' +
            'value is a member of the closed ADR-0114 D2 catalog by construction; \'min_value\' is one of them. ' +
            'It reaches `ApiError.details.fields[].code`, never `error.code`, so no ledger row can be owed ' +
            'for it (ADR-0112 D6).',
    },

    // ── [#13790] the SAME D6 genre, arriving through the inline-expression ──
    // ── shape rather than through a helper parameter ────────────────────────
    //
    // These two rows are the whole verdict cost of the `objlitexpr` widening on
    // this tree, and they are owed for the reason the block above is owed:
    // reconciliation runs in BOTH directions, so a newly derived site with no
    // row is a red. What is NOT here is the point of the card — no
    // `pending-registration` row, because the widening surfaced no unregistered
    // WIRE code at all. The other live inline-expression position,
    // `packages/rest/src/error-response.ts`, stamps `PROJECT_PROVISIONING` /
    // `PROJECT_PROVISIONING_FAILED` / `PROJECT_NOT_FOUND` — all three already in
    // `ERROR_CODE_LEDGER`, so the scan derives no site for them, and the value
    // of the shape there is that it will derive one the day a fourth branch is
    // added to that ternary. That file is the REST door itself.
    //
    // ⚠️ Reported HERE rather than delegated to `check:error-code-casing`, and
    // that was measured rather than assumed. Every pattern that gate has needs
    // a QUOTED literal beside the token `code`; at an inline ternary there is
    // none — `findViolations()` returns ZERO findings for this file, while the
    // literally-spelled `code: 'invalid_type'` a few lines up it DOES see and
    // correctly skips as D6. A `casing-gate` delegation here would therefore be
    // the seam this file's header describes, not a hand-off.
    // flow definition + clone doors — domains/automation.ts
    {
        code: 'required',
        file: 'packages/runtime/src/domains/automation.ts',
        shape: 'objlitexpr',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The automation door builds `validationFailure(message, [{ field, code, message }])` and stamps ' +
            'the field code as an INLINE ternary at the property itself — `code: body.name === undefined ? ' +
            '\'required\' : \'invalid_type\'`. Both branches are ADR-0114 D2 `FieldErrorCode` members, and ' +
            '`validationFailure` puts the record in `ApiError.details.fields[]` while `error.code` carries ' +
            'the envelope\'s own VALIDATION_ERROR. The same D6 field-addressed catalog the record-validator ' +
            'and query-param rows above carry, one stamp shape over (ADR-0112 D6).',
    },
    {
        code: 'invalid_type',
        file: 'packages/runtime/src/domains/automation.ts',
        shape: 'objlitexpr',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The automation door builds `validationFailure(message, [{ field, code, message }])` and stamps ' +
            'the field code as an INLINE ternary at the property itself — `code: body.name === undefined ? ' +
            '\'required\' : \'invalid_type\'`. Both branches are ADR-0114 D2 `FieldErrorCode` members, and ' +
            '`validationFailure` puts the record in `ApiError.details.fields[]` while `error.code` carries ' +
            'the envelope\'s own VALIDATION_ERROR. The same D6 field-addressed catalog the record-validator ' +
            'and query-param rows above carry, one stamp shape over (ADR-0112 D6). ⚠️ The gate derives this ' +
            'row from the `name` ternary alone: two more instances of the identical stamp (the clone door\'s ' +
            '`name` and `label` checks) sit behind a nested-template desync in the shared textual scanners ' +
            'and are invisible to `enclosingOpeners`. Same values, same verdict; recorded so the count is ' +
            'read as a lower bound.',
    },
    // permission-set clone door — domains/permission-set-clone.ts
    {
        code: 'required',
        file: 'packages/runtime/src/domains/permission-set-clone.ts',
        shape: 'objlitexpr',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The permission-set clone door reads its `{ name, label }` body exactly as the flow clone door does: ' +
            '`validationFailure(message, [{ field, code, message }])` with the field code an INLINE ternary — ' +
            '`code: name === undefined ? \'required\' : \'invalid_type\'`. Both branches are ADR-0114 D2 ' +
            '`FieldErrorCode` members in `ApiError.details.fields[]`; `error.code` carries the envelope\'s own ' +
            'VALIDATION_FAILED. The automation rows above, one door over (ADR-0112 D6).',
    },
    {
        code: 'invalid_type',
        file: 'packages/runtime/src/domains/permission-set-clone.ts',
        shape: 'objlitexpr',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The permission-set clone door reads its `{ name, label }` body exactly as the flow clone door does: ' +
            '`validationFailure(message, [{ field, code, message }])` with the field code an INLINE ternary — ' +
            '`code: name === undefined ? \'required\' : \'invalid_type\'`. Both branches are ADR-0114 D2 ' +
            '`FieldErrorCode` members in `ApiError.details.fields[]`; `error.code` carries the envelope\'s own ' +
            'VALIDATION_FAILED. The automation rows above, one door over (ADR-0112 D6).',
    },
];

/**
 * [commit 3800e4293] Why a helper's codes cannot be read from source, and whether that
 * matters. A DIFFERENT question from {@link CodeVerdict}, so a different
 * vocabulary — a site row answers "does this code reach a wire and is it
 * registered", and none of its members can answer "we never learn the value".
 *
 * ⛔ Deliberately not merged into `CodeVerdict`: a member that says "no row is
 * owed here" is safe on a helper whose codes are unknown and would be a
 * blanket exemption on a site that spells a literal — the hole this gate
 * exists to close.
 */
export type UnresolvedHelperVerdict =
    /**
     * The parameter is not an ADR-0112 `error.code` at all — it belongs to
     * another vocabulary that merely spells itself `code`. The same line
     * `foreign-vocabulary` draws for a site, one indirection earlier.
     */
    | 'foreign-vocabulary'
    /**
     * The parameter is TYPED to the closed `ErrorCode` union, so the compiler
     * already enforces exactly what a registry check would — better, and at
     * every call site including the ones in other packages that this in-file
     * scan cannot see. The principle is already on the record above: the REST
     * door's author-side responder takes `code: ErrorCode` and therefore "can
     * never be a finding here".
     */
    | 'compiler-narrowed'
    /**
     * The helper does not AUTHOR a code; it re-stamps one that arrived on a
     * caught value. The authoring sites are scanned in their own right, under
     * their own shapes, and #9106 demotes anything unregistered to the wire's
     * `declaredCode` at the door. Reading a runtime value here is the #9460
     * bound, not a gap.
     */
    | 'restamped-elsewhere';

/**
 * [commit 3800e4293] A code-carrying helper this scan can SEE but cannot READ: the stamp
 * resolves to a parameter, and no in-file call site passes a value that reduces
 * to a literal.
 *
 * ## Why this list exists at all
 *
 * `check-dispatcher-error-vocabulary` pushes an `unresolved` entry for any
 * value it cannot reduce, and — for every other reason it does so — that entry
 * is an unconditional RED with a remedy the author can carry out: resolve the
 * constant, or spell the `let` as a `const`. A HELPER has no such remedy. Its
 * callers may live in another package (`sendError` has zero in-file calls), or
 * pass a vocabulary this gate has declared out of its own population
 * (`Parser#error`'s sixteen kebab diagnostics), or pass a genuine runtime value
 * (`http-dispatcher`'s `thrown.code`). Left undischargeable, each is a red
 * nobody CAN clear — which is not a gate, it is a broken build.
 *
 * So the helper is classified here instead, with a door, a verdict and its
 * evidence, and the gate reconciles this list in BOTH directions: an entry the
 * scan no longer reports goes stale and REDS, exactly like a site row. ⭐ That
 * is what makes it a widening rather than an exemption — before commit 3800e4293 none of
 * these helpers produced a site OR an unresolved, because no shape reached
 * them; now every one is recorded, evidenced, and ratcheted.
 *
 * ⛔ Not a parking space. A helper belongs here only when the codes genuinely
 * cannot be read from this repo's source. If its callers CAN spell literals,
 * the fix is to make them spell literals — then the codes become ordinary
 * sites with ordinary rows, and the gate reds until this entry is deleted.
 *
 * MEASURED, not chosen. Re-derive with:
 *   node scripts/check-dispatcher-error-vocabulary.mjs
 */
export interface UnresolvedCodeHelper {
    /** Repo-relative file. No line number — line numbers rot, files do not. */
    readonly file: string;
    /** The declaring function, constructor or method, by name. */
    readonly helper: string;
    /** Which of its parameters the stamp reads. */
    readonly param: string;
    readonly shape: CodeStampShape;
    readonly door: CodeDoor;
    readonly verdict: UnresolvedHelperVerdict;
    /** Why this verdict — the evidence, not a restatement of the verdict. */
    readonly why: string;
}

export const UNRESOLVED_CODE_HELPERS: readonly UnresolvedCodeHelper[] = [
    {
        file: 'packages/plugins/plugin-auth/src/auth-manager-email-sms-delivery.ts',
        helper: 'deliverPhoneOtp',
        param: 'code',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The `code` here is an SMS ONE-TIME PASSWORD, not an error code. `deliverPhoneOtp(phone, code)` ' +
            'renders it into the notification-template payload `{ code, appName, minutes }` and into the ' +
            "provider's `templateParams: { code }` — the digits a user types back in. It never reaches an " +
            'error envelope in any field. Its two callers are better-auth `sendOTP` hooks in `auth-manager.ts`, ' +
            'which reach it through the class method of the same name and pass the library\'s generated value, ' +
            'so nothing reduces and nothing should: this is the shape of ' +
            'false positive the object-literal position cannot filter structurally, recorded rather than ' +
            'silently excluded by a predicate drawn around it.',
    },
    {
        file: 'packages/spec/scripts/check-yaml-examples.ts',
        helper: 'block',
        param: 'code',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The `code` here is a raw YAML FENCE BODY. `block(code, decl)` is a self-test fixture factory ' +
            'building a `TaggedBlock` — `{ source, fenceLine, bodyStartLine, code, decl }` — whose `code` ' +
            'field is the text inside a documentation ```yaml fence, and its eleven callers pass multi-line ' +
            'YAML documents. `TaggedBlock.code` is declared "Raw fence body" in the same file. The second ' +
            'of the two non-error `code` parameters this position reaches, and the reason the widening ' +
            'declares its precision limit instead of claiming it has none.',
    },
    {
        file: 'packages/sdui-parser/src/parse.ts',
        helper: 'error',
        param: 'code',
        shape: 'objlithelper',
        door: 'none',
        verdict: 'foreign-vocabulary',
        why:
            'The live instance the whole object-literal enquiry was opened for, and it needed BOTH ' +
            'blindnesses closed to be reachable: `Parser#error(code, message, start?, tag?)` is a class ' +
            'method (the declaration form) that stamps through an object literal (the position). Its ' +
            'sixteen in-file callers all pass KEBAB literals — `no-root`, ' +
            "`multiple-roots`, `bad-tag` — which this gate's literal grammar refuses by design, so the " +
            'helper reduces to nothing. That silence is already declared: `KEBAB_DIAGNOSTIC_VOCABULARY` ' +
            'puts the ADR-0112 D6c author-time diagnostic family outside BOTH vocabulary gates, and ' +
            'widening the grammar to reduce these would move that boundary rather than honour it.',
    },
    {
        file: 'packages/types/src/response-envelope.ts',
        helper: 'sendError',
        param: 'code',
        shape: 'objlithelper',
        door: 'rest',
        verdict: 'compiler-narrowed',
        why:
            'The signature is `sendError(res, status, code: ErrorCode, message, extra)` — the parameter is ' +
            'typed to the CLOSED union, so an unregistered spelling cannot reach `error: { code, message }` ' +
            'without failing the build first. The scan reports it only because the check it wants is ' +
            'already made somewhere it cannot look: `helperCodesFor` scans the DECLARING file and this ' +
            'helper has zero in-file callers, being the shared envelope responder other packages import. ' +
            'The same reasoning `CodeDoor` above already records for the REST door\'s author-side ' +
            'responder, which takes the identical parameter type.',
    },
    {
        file: 'packages/types/src/response-envelope.ts',
        helper: 'sendServerFault',
        param: 'code',
        shape: 'objlithelper',
        door: 'rest',
        verdict: 'compiler-narrowed',
        why:
            'The caught-fault sibling of `sendError`: `sendServerFault(res, status, code: ErrorCode, ' +
            'message, thrown, request?)` types the parameter to the same CLOSED union, so an unregistered ' +
            'literal fails the build; an `any`-typed value is not checked, so callers pass literals. Like `sendError` it has ' +
            'zero in-file callers: the route families that answer a caught fault import it, and their own ' +
            'call sites spell the codes.',
    },
    {
        file: 'packages/types/src/response-envelope.ts',
        helper: 'writeErrorEnvelope',
        param: 'code',
        shape: 'objlithelper',
        door: 'rest',
        verdict: 'compiler-narrowed',
        why:
            'The module-private write the two exported envelope writers share, so the error ' +
            'envelope is still written in one place. Its parameter is typed `code: ErrorCode`, and its only ' +
            'callers are `sendError` and `sendServerFault`, which pass their own `ErrorCode` parameter ' +
            'through: nothing reduces in-file because nothing is authored here.',
    },
    {
        file: 'packages/runtime/src/http-dispatcher.ts',
        helper: 'error',
        param: 'code',
        shape: 'objlithelper',
        door: 'dispatcher',
        verdict: 'restamped-elsewhere',
        why:
            'This is the dispatcher door itself — `error(message, httpStatus, details?, code?, extra?)` — ' +
            'and it AUTHORS no code. Of its seven in-file callers, six pass no fourth argument at all and ' +
            'the seventh passes `thrown.code`, a value read off a caught error at runtime. Every producer ' +
            'that put that string there is a stamp site this gate scans under its own shape, so covering ' +
            'it here would double-count them rather than add reach; and the door narrows what it emits, ' +
            'demoting an unregistered spelling to the wire\'s `declaredCode`. This is the declared ' +
            'runtime-value bound, arriving one indirection later than usual.',
    },
];

/**
 * The codes still awaiting a ledger registration, deduped and sorted. Empty
 * since #8846 registered the first derivation's seven; a future unswept
 * producer re-populates it through its table row.
 *
 * ⚠️ This list is the OUTPUT of a measurement, not a wish: every member has a
 * live producer and a door. It shrinks only by being registered.
 */
export const PENDING_LEDGER_REGISTRATION: readonly string[] = Object.freeze(
    [...new Set(UNREGISTERED_CODE_SITES.filter((s) => s.verdict === 'pending-registration').map((s) => s.code))].sort(),
);

/** The subset that reaches the DISPATCHER door — what this card's suite drives. */
export const PENDING_AT_DISPATCHER_DOOR: readonly string[] = Object.freeze(
    [
        ...new Set(
            UNREGISTERED_CODE_SITES.filter((s) => s.verdict === 'pending-registration' && s.door === 'dispatcher').map(
                (s) => s.code,
            ),
        ),
    ].sort(),
);

/**
 * ## The limb no ledger can close — measured while building this gate, RULED
 * ## by #9106
 *
 * `SandboxError` carries a user action's own `.code` across the QuickJS
 * boundary on purpose — "Author-thrown structured errors get the same
 * treatment; nothing here is objectql-specific"
 * (`sandbox/error-passthrough.test.ts`) — and `domains/actions.ts` serves that
 * error through `errorFromThrown`. So the dispatcher door's vocabulary has a
 * limb authored by TENANTS, in metadata apps, at runtime. Registration cannot
 * close it: the ledger would have to enumerate strings that do not exist when
 * CI runs.
 *
 * The maintainer ruling (#9106, 2026-08-16) closed it the way the REST door
 * always was: `error.code` is a closed vocabulary at every door, and an
 * author-thrown code that is not an `ErrorCode` member is DEMOTED to the
 * wire's `declaredCode` at the door. The #7867 capability is preserved — the
 * author's code still crosses the sandbox and still reaches the wire, in the
 * open, author-authored channel `ApiErrorSchema.declaredCode` declares.
 * `domains/actions-validation-envelope.test.ts` pins the demote end to end,
 * with `DUPLICATE`.
 *
 * `DUPLICATE` is the pinned witness, so it is named here rather than left as
 * an un-owned literal in a test — re-homed under the demote rule by the #9106
 * ruling, and deliberately NOT registered (fenced off from #8846):
 * registering it would close nothing, since the next app picks a different
 * string, and it would falsely promote one tenant spelling into the platform
 * vocabulary every consumer branches on.
 */
export const SANDBOX_AUTHORED_LIMB = Object.freeze({
    witness: 'DUPLICATE',
    pinnedBy: 'packages/runtime/src/domains/actions-validation-envelope.test.ts',
    boundary: 'packages/runtime/src/sandbox/quickjs-runner.ts',
});
