#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/validate — the closed-schema gate every relay payload passes,
 * on BOTH sides of the boundary.
 *
 *   node scripts/pm/fleet-write/validate.mjs --file payload.json          # judge a payload on disk
 *   node scripts/pm/fleet-write/validate.mjs --from-event                 # judge client_payload in $GITHUB_EVENT_PATH (the runner)
 *   node scripts/pm/fleet-write/validate.mjs --from-event --github-output # …and write repositories / request_id / action_count to $GITHUB_OUTPUT
 *   node scripts/pm/fleet-write/validate.mjs --self-test                  # offline, no network
 *
 * ## One validator, imported by both ends
 *
 * The seat-side packer (`dispatch.mjs`) refuses a payload here BEFORE the
 * dispatch leaves, and the relay workflow's first step runs this same file
 * against `github.event.client_payload` BEFORE any token is minted, reading it
 * from the event file (`$GITHUB_EVENT_PATH`) — never from a step's `env:`,
 * which GitHub prints into the public run log (`ops.mjs`, the advisory rows'
 * section: a report's prose rides the payload and is printed nowhere). Two copies
 * of a schema drift; one file cannot. The op table it reads is `ops.mjs`, so
 * "is this op allowed, with these keys, at these caps" has one spelling.
 *
 * ## What "closed" means here, key by key
 *
 *   - the envelope is exactly `request_id`, `repo`, `session`, `actions`,
 *     `dispatched_at` and an optional `dead_letter_ms` — an unknown top-level
 *     key is a refusal, not an ignored extra;
 *   - `dispatched_at` is the seat's clock when the dispatch is sent, in
 *     `Date#toISOString`'s spelling — admitted ABSENT until the unstamped
 *     transition's instant, then required; on the RUNNER (`--from-event`) a
 *     stamped payload older than the relay's
 *     limit, or stamped beyond the clock-skew margin ahead of the runner, is
 *     DEAD-LETTERED — zero writes, exit 4, before a line of `$GITHUB_OUTPUT` is
 *     written, so nothing is minted (`dead-letter.mjs` owns the shape, the
 *     numbers and why they are ordered as they are); a `--file` judgement on
 *     the seat never ages a payload;
 *   - `dead_letter_ms`, when present, is the limit the sender's poller was
 *     built on, an integer from the legacy 120 s to the relay's cap — refused
 *     by name outside it, never clamped — and the runner ages the payload by
 *     it; an envelope without it is aged by the legacy limit, forever;
 *   - `repo` is `objectstack-ai/<name>` — the App is installed on that one
 *     organization, and a target outside it is refused before any read;
 *   - `session` is `session_…` — the attribution the protocol carries INSIDE
 *     the text is also carried on the envelope, so the run's summary names it;
 *   - each action is exactly `op` + that op's required keys + a subset of its
 *     optional keys; an unknown per-action key is a refusal; a number is an
 *     integer (`"17"` is refused); a string is capped in BYTES; a list is
 *     capped in length and per item; an enum is one of its values; a sha is
 *     exactly 40 lowercase hex characters — a short one is refused HERE,
 *     before the dispatch, never left to the platform's 422;
 *   - the whole payload respects the platform's own `client_payload` limits
 *     (ten top-level properties, under 64KB — the header of `ops.mjs` quotes
 *     the source), so what this file accepts the platform accepts;
 *   - a stroke carrying a `transfer` carries transfers alone, to ONE target
 *     from `TRANSFER_TARGETS` that is not `repo`, each card once — so the
 *     token list below is `repo` alone for every other stroke and exactly
 *     `repo` + that target for a transfer stroke;
 *   - a stroke carrying a `workflow_dispatch` carries exactly that one action
 *     (the row's `alone`): its token carries `actions: write`, and that grant
 *     serves one request and nothing beside it. `workflow` is judged against
 *     the closed allowlist and `ref` against the one ref, as enums — an
 *     off-list file, a path, a glob or another ref is refused by name — then
 *     against the stroke's OWN repository (the row's `closedInputs`,
 *     `WORKFLOW_DISPATCH_BY_REPO` in `ops.mjs`): a file another repository
 *     lists is refused by name; and `inputs` against that repository's entry
 *     for the file: exactly that object, every key
 *     and value, or no `inputs` key where the entry is `null`. A missing
 *     input, another value (`refresh_version_pr: false` on `release.yml`, the
 *     publish-repair lane) or any other input (`force`) is refused by name;
 *   - a stroke carrying a `run_rerun_failed` carries exactly that one action
 *     too (the row's `alone`), for the same reason: its token carries
 *     `actions: write`. Its one key is `run_id`, a positive integer; a
 *     workflow, an attempt, a job, an event or the platform's debug-logging
 *     flag beside it is refused by name. The five fences on the RUN and its
 *     pull — the workflow, the event, once, failed, the head
 *     (`RERUN_FAILED_FENCES` in `ops.mjs`) — are facts this file cannot see:
 *     the executor judges them on the run and the pull's own answer, read
 *     immediately before its POST;
 *   - a `sub_issue_add` or `sub_issue_remove` names two issue NUMBERS,
 *     `issue` the parent and `sub_issue` the child, each a positive integer,
 *     and never the same one twice (the row's `distinct`); a `sub_issue_id`,
 *     a `replace_parent` or any other key beside them is refused by name. The
 *     fences on the two CARDS — each an issue on the repository, the child
 *     free of any other parent (add) or listed by this one (remove) — are
 *     facts this file cannot see: the executor judges them on its own reads
 *     before the write (`SUB_ISSUE_FENCES` in `ops.mjs`). Both spend
 *     `issues: write`, so they ride any stroke with the other issue ops;
 *   - a stroke carrying `advisory_report`, `advisory_create`,
 *     `advisory_collaborators_add`, `advisory_versions`, `advisory_state` or
 *     `advisory_severity` carries exactly that one action (each row's `alone`) — so a publish
 *     carries one advisory alone: its token carries
 *     `repository-advisories: write`. A report is `summary` and
 *     `description`, byte-capped, with an optional `severity` from GitHub's
 *     enum and `cwe_ids`, a capped list of `CWE-` ids; a draft is the same
 *     keys plus `packages`, a capped list of npm package names
 *     (`NPM_PACKAGE_SHAPE`), each one `vulnerabilities` entry; the other three
 *     name `ghsa_id` — one advisory's id, `GHSA_ID_SHAPE` exactly — and either
 *     `collaborators`, a capped list of logins; `versions`, a capped list of
 *     closed entries, each exactly an npm `package`, a
 *     `vulnerable_version_range` and its `patched_versions` in the one
 *     spelling `advisoryVersionEntryFailure` admits — a range bound a release
 *     version or a pre-release of one — with an optional `drop`, a capped list
 *     of npm names the action removes, none also set by `versions` (the row's
 *     `disjointPackages`, refused by position, ⛔ never by name); or `advisory_state`,
 *     exactly `draft`, `closed` or `published` — `published` a value since the
 *     maintainer's ruling that the relay publishes, its move the executor's to
 *     fence; `advisory_severity` names `ghsa_id` and `severity`, the report's
 *     own enum of GitHub's four (`ops.mjs`, the row's section). ⛔ A refusal
 *     names the key and the byte count and never echoes the
 *     value: a payload's text reaches a public run log, and a value in the
 *     wrong key may be an advisory's prose (`FIELDS`' `quiet`). Any other key —
 *     a `vulnerabilities`, a `state`, a `credits`, a `collaborating_users`, a
 *     `summary` beside the versions — is refused by name. The fences on the
 *     ADVISORY — readable, the one named, a state the action may act in, a
 *     list the versions may replace, each `drop` a package it lists, versions
 *     set before a publish — are
 *     facts this file cannot see: the executor judges them on its own read
 *     before the PATCH (`ADVISORY_FENCES` in `ops.mjs`);
 *   - a stroke carrying `advisory_read` carries exactly that one action too,
 *     and its token carries `repository-advisories: read` — the row's `grant`
 *     — never write. It names `ghsa_id` and `public_key`, the seat's one-time
 *     X25519 key, its own kind: base64 SPKI DER of exactly 60 characters in
 *     its one spelling, a key a secret can be derived with
 *     (`advisoryReadKeyFailure` in `ops.mjs`), refused here before any
 *     request; a refusal names the key, the byte count and what the value
 *     failed to be, ⛔ never the value. It may name `page` (1 to
 *     `ADVISORY_READ_MAX_PAGES`, a quiet integer: a refusal never echoes it),
 *     the one page of the answer its stroke seals (`ops.mjs`, "One page a
 *     stroke"). Any other key — a `summary`, a
 *     `private_key`, a `state` — is refused by name. The fences on the READ —
 *     readable, the one named, a sender the gate admits — are the executor's,
 *     on its own GET (`ADVISORY_READ_FENCES` in `ops.mjs`);
 *   - a stroke carrying `advisory_list` carries exactly that one action too,
 *     and its token carries `repository-advisories: read`, its `grant`. It
 *     names `public_key` ALONE, judged as `advisory_read`'s: the caller names
 *     no state, no page, no cursor and no other query, so any other key — a
 *     `state`, a `per_page`, an `after`, a `ghsa_id` — is refused by name. Its
 *     walk, the cursor's fences, the projection and the pad are the
 *     executor's (`ops.mjs`, "The one row that LISTS advisories");
 *   - a stroke carrying `dependabot_list` carries exactly that one action
 *     too, and its token carries `vulnerability-alerts: read`, its `grant`.
 *     It names `public_key` ALONE, judged the same way: no state, severity,
 *     package, page, cursor or other query, each refused by name. Its walk
 *     of the open alerts, the fences, the projection and the pad are the
 *     executor's (`dependabot.mjs`; `ops.mjs`, "The one row that LISTS
 *     Dependabot alerts");
 *   - a `pr_create` may carry `assignees` and `labels`, the typed lists
 *     `assign` and `labels_add` take — judged here as every list is — and the
 *     op table turns each into a later request of the SAME action, sent by
 *     the executor at the number the create answered (`ops.mjs`, its header),
 *     so no separate assign or label write exists for anything to refuse.
 *
 * ## The token list and the token's grants — where a stroke widens either
 *
 * `--github-output` writes `repositories=<name>[,<name>]`, the list the
 * workflow's mint step narrows the App token to (`tokenRepositoriesOf`): the
 * payload's repository, plus the `secondRepo` a row declares — `transfer`'s
 * target, the only such row. It also writes one `permission_<name>=` line per
 * grant in `STROKE_SCOPED_PERMISSIONS` (`tokenPermissionsOf`): the level when
 * an action in the stroke spends it, empty otherwise — `permission_actions=write`
 * for a `workflow_dispatch` or `run_rerun_failed` stroke, `permission_actions=`
 * for every other. So the second row rides the workflow's existing input and
 * the workflow names neither op. The advisory rows' grant is the second such
 * line, `permission_repository_advisories=write` for a stroke carrying one of
 * them and empty for every other — and `permission_repository_advisories=read`
 * for an `advisory_read` or `advisory_list` stroke, the two rows whose `grant`
 * is lower than `PERMISSIONS` holds. The fourth such line is
 * `permission_vulnerability_alerts=read`, for a `dependabot_list` stroke
 * alone and empty for every other. One more line marks an `advisory_note`
 * or `advisory_rewrite` stroke — the two rows sealed to the relay's note key —
 * `advisory_note=yes`, and is empty for every other: the execute step reads it
 * to carry the relay's note key for that stroke alone (`ops.mjs`, "The one row
 * that APPENDS to an advisory" and "The one row that REPLACES"). The
 * workflow reads those outputs and never the payload, and `--self-test` pins
 * the list to ONE name for every other op, two for a transfer, each grant to
 * its own rows alone, and the workflow lines that read both.
 *
 * A refusal is the WHOLE list of reasons, not the first one: a seat fixing a
 * payload reads every problem in one pass, and the runner's step summary
 * carries them all.
 *
 * ## Exit codes — capture them BEFORE any pipe
 *
 *   0  valid.
 *   2  refused (the reasons are printed), or usage.
 *   3  PREREQUISITE NOT MET — no payload to read (`--file` unreadable, the
 *      event file absent, unreadable, not JSON or carrying no
 *      `client_payload`). Nothing was judged.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../invoked-as.mjs';
import { GOVERNED_REPOS } from '../check-governed-merges.mjs';
import {
  DEPENDABOT_LIST_ACCESS_REMEDY,
  DEPENDABOT_LIST_CAP_HIT,
  DEPENDABOT_LIST_CURSOR_REFUSED,
  DEPENDABOT_LIST_FIELD_SHAPES,
  DEPENDABOT_LIST_FIELDS,
  DEPENDABOT_LIST_LANDED,
  DEPENDABOT_LIST_OVER_CAP,
  DEPENDABOT_LIST_PADDED_BYTES,
  DEPENDABOT_LIST_PAGE_CAP,
  DEPENDABOT_LIST_REPEATED,
  DEPENDABOT_LIST_SCOPES,
  DEPENDABOT_LIST_SENDER_REFUSED,
  DEPENDABOT_LIST_SEVERITIES,
  DEPENDABOT_LIST_SHORT_PAGE_NEXT,
  DEPENDABOT_LIST_STRING_CAPS,
  DEPENDABOT_LIST_UNREACHED,
  dependabotListCall,
  dependabotListFieldSentence,
  dependabotListLinkShape,
  dependabotListNextCursor,
  dependabotListPageFailure,
  dependabotListPagePath,
  dependabotListPlaintext,
  dependabotListProjection,
} from './dependabot.mjs';
import { VERSION_PR_RUNS_TABLE_BATTERY, versionPrRunsTableBattery } from './version-pr-runs.mjs';
import { DEAD_LETTER_MS_KEY, DEAD_LETTER_TABLE_BATTERY, EXIT_DEAD_LETTER, deadLetterAnnotation, deadLetterTableBattery, declaredLimitProblem, dispatchedAtProblem, judgeRelayAge, missingStampProblem } from './dead-letter.mjs';
import {
  ALLOWED_MUTATIONS,
  CLIENT_PAYLOAD_MAX_BYTES,
  CLIENT_PAYLOAD_MAX_TOP_LEVEL,
  EVENT_TYPE_MAX_CHARS,
  FIELDS,
  MAILBOX_BRANCH_SHAPE,
  MAILBOX_LABEL,
  MAX_ACTIONS,
  MAX_REQUEST_ID_CHARS,
  OPS,
  OP_NAMES,
  PAYLOAD_KEYS,
  PERMISSIONS,
  REFUSED_PATH_FAMILIES,
  RELAY_EVENT_TYPE,
  RELAY_FILES,
  REQUEST_ID_SHAPE,
  RERUN_FAILED_ATTEMPT,
  RERUN_FAILED_CONCLUSION,
  RERUN_FAILED_EVENT,
  RERUN_FAILED_FENCES,
  RERUN_FAILED_PATH_SHAPE,
  VERSION_PR_RUNS_APPROVE_PATH_SHAPE,
  VERSION_PR_RUNS_RUN_SLOT,
  ENQUEUE_FRONT_FENCES,
  ENQUEUE_FRONT_MUTATION,
  DEQUEUE_CAUSES,
  DEQUEUE_FENCES,
  DEQUEUE_MUTATION,
  MAX_DEQUEUE_REASON_BYTES,
  RERUN_FAILED_RERUN_STATES,
  RERUN_FAILED_STATUS,
  RERUN_FAILED_WORKFLOWS_BY_REPO,
  SESSION_SHAPE,
  SHA_SHAPE,
  STROKE_SCOPED_PERMISSIONS,
  SUB_ISSUE_FENCES,
  SUB_ISSUE_MODES,
  TARGET_OWNER,
  ADVISORY_CREATE_ECOSYSTEM,
  ADVISORY_CREATE_PATH_SHAPE,
  ADVISORY_CREATED_STATE,
  ADVISORY_FENCES,
  ADVISORY_OPEN_STATES,
  ADVISORY_PATH_SHAPE,
  ADVISORY_PLATFORM_MESSAGES,
  ADVISORY_REFUSED_STATES,
  ADVISORY_REPORTS_PATH_SHAPE,
  ADVISORY_SETTABLE_STATES,
  ADVISORY_SEVERITIES,
  ADVISORY_TRANSITIONS,
  ADVISORY_PATCHED_VERSIONS_SHAPE,
  ADVISORY_PUBLISHED_STATE,
  ADVISORY_VERSION_KEYS,
  ADVISORY_VERSION_RANGE_SHAPE,
  ADVISORY_VERSIONS_STATES,
  MAX_ADVISORY_PATCHED_VERSIONS,
  MAX_ADVISORY_VERSION_ENTRIES,
  advisoryVersionEntryFailure,
  advisoryVersionsDiff,
  advisoryVersionsLandedText,
  advisoryVersionsOf,
  advisoryVersionsOnTheWire,
  advisoryVersionsReadBack,
  ADVISORY_BOUND_VERSION_SHAPE,
  ADVISORY_VERSION_SHAPE,
  advisoryDropOverlap,
  compareAdvisoryVersions,
  dropPositionsText,
  inAdvisoryRange,
  advisoryRangeComparators,
  CWE_ID_SHAPE,
  GHSA_ID_SHAPE,
  LOGIN_SHAPE,
  MAX_ADVISORY_DESCRIPTION_BYTES,
  MAX_ADVISORY_PACKAGES,
  MAX_ADVISORY_SUMMARY_BYTES,
  MAX_NPM_PACKAGE_CHARS,
  NPM_PACKAGE_SHAPE,
  ADVISORY_READ_FENCES,
  ADVISORY_READ_FIELDS,
  ADVISORY_READ_KEY_TYPE,
  ADVISORY_READ_MAX_PARTS,
  ADVISORY_READ_MAX_SEALED_CHARS,
  ADVISORY_READ_OPEN_FAILED,
  ADVISORY_READ_PART_CHARS,
  ADVISORY_READ_PUBLIC_KEY_CHARS,
  ADVISORY_READ_PUBLIC_KEY_SHAPE,
  ADVISORY_READ_SEAL_OVERHEAD,
  ADVISORY_READ_SEAL_VERSION,
  ADVISORY_READ_SENDER_GATES,
  ADVISORY_LIST_CAP_HIT,
  ADVISORY_LIST_CURSOR_MAX_CHARS,
  ADVISORY_LIST_CURSOR_REFUSED,
  ADVISORY_LIST_CURSOR_SHAPE,
  ADVISORY_LIST_FIELDS,
  ADVISORY_LIST_LANDED,
  ADVISORY_LIST_OVER_CAP,
  ADVISORY_LIST_PADDED_BYTES,
  DEPENDABOT_LIST_PAGE_PATH_SHAPE,
  DEPENDABOT_LIST_PAGE_SIZE,
  DEPENDABOT_LIST_STATE,
  ADVISORY_LIST_PAGE_CAP,
  ADVISORY_LIST_PAGE_PATH_SHAPE,
  ADVISORY_LIST_PAGE_SIZE,
  ADVISORY_LIST_REPEATED,
  ADVISORY_LIST_FIELD_SHAPES,
  ADVISORY_LIST_SEVERITIES,
  ADVISORY_LIST_SHORT_PAGE_NEXT,
  ADVISORY_LIST_TIMESTAMP_SHAPE,
  ADVISORY_LIST_SENDER_REFUSED,
  ADVISORY_LIST_STATES,
  ADVISORY_LIST_UNREACHED,
  advisoryListCall,
  advisoryListDisplay,
  advisoryListFieldSentence,
  advisoryListLinkShape,
  advisoryListNextCursor,
  advisoryListPadded,
  advisoryListPageFailure,
  advisoryListPagePath,
  advisoryListPlaintext,
  advisoryListProjection,
  advisoryListRepoIdOf,
  advisorySealAad,
  advisoryReadAad,
  ADVISORY_DESCRIPTION_MAX_CHARS,
  ADVISORY_NOTE_KEY_ENV,
  ADVISORY_NOTE_KEY_SECRET,
  ADVISORY_NOTE_MAX_SEALED_CHARS,
  ADVISORY_NOTE_MIN_SEALED_CHARS,
  ADVISORY_NOTE_OPEN_FAILED,
  ADVISORY_NOTE_OUTPUT,
  ADVISORY_NOTE_RELAY_PUBLIC_KEY,
  ADVISORY_NOTE_SEPARATOR,
  ADVISORY_NOTE_STATES,
  ADVISORY_REWRITE_FIELDS,
  ADVISORY_REWRITE_STATES,
  ADVISORY_SEVERITY_FENCES,
  ADVISORY_SEVERITY_STATES,
  advisoryCvssVectorOf,
  advisorySeverityFenceFailures,
  advisorySeverityLandedText,
  advisorySeverityReadBack,
  ADVISORY_SUMMARY_MAX_CHARS,
  advisoryRewriteFailure,
  advisoryRewriteFenceFailures,
  advisoryRewriteLandedText,
  advisoryRewriteReadBack,
  advisoryRewriteStoredDigest,
  advisoryRewriteText,
  MAX_ADVISORY_NOTE_BYTES,
  advisoryNoteDescription,
  advisoryNoteDigest,
  advisoryNoteFenceFailures,
  advisoryNoteKeyFailure,
  advisoryNoteLandedText,
  advisoryNoteReadBack,
  advisoryNoteSealedFailure,
  openAdvisoryNote,
  sealAdvisoryNote,
  advisoryReadCall,
  advisoryReadFenceFailures,
  advisoryReadFenceText,
  advisoryReadKeyFailure,
  ADVISORY_READ_LANDED,
  ADVISORY_READ_MAX_PAGES,
  ADVISORY_READ_OVER_CAP,
  ADVISORY_READ_PAGE_BYTES,
  ADVISORY_READ_PAGE_CHUNK_BYTES,
  ADVISORY_READ_PAGE_HEADER_BYTES,
  ADVISORY_READ_PAGES_DISAGREE,
  ADVISORY_READ_PAGES_MISSING,
  ADVISORY_READ_PAGES_TORN,
  advisoryReadAssemble,
  advisoryReadPage,
  advisoryReadPageOf,
  advisoryReadPageSpans,
  advisoryReadParts,
  advisoryReadPlaintext,
  openAdvisoryRead,
  sealAdvisoryRead,
  advisoryCollaboratorPlan,
  advisoryCreateLandedText,
  advisoryCreateReadBack,
  advisoryFenceFailures,
  advisoryNoteSectionCount,
  advisoryFenceText,
  advisoryLandedText,
  advisoryPlatformText,
  advisoryPrintable,
  advisoryReadBack,
  advisoryReportLandedText,
  advisoryReportReadBack,
  advisoryStateLandedText,
  advisoryStateReadBack,
  TARGET_REPO_SHAPE,
  TRANSFER_TARGETS,
  WORKFLOW_DISPATCH_ALLOWLIST,
  WORKFLOW_DISPATCH_BY_REPO,
  CLOUD_WORKFLOW_DISPATCH_INPUTS,
  WORKFLOW_DISPATCH_INPUTS,
  WORKFLOW_DISPATCH_PATH_SHAPE,
  WORKFLOW_DISPATCH_REF,
  answerPlaceholder,
  dispatchInputsOnTheWire,
  workflowDispatchEntry,
  failedJobNames,
  rerunCancelCauses,
  rerunCancelKind,
  rerunCancelReading,
  rerunLaterRuns,
  rerunFailedFenceFailures,
  rerunFailedWorkflows,
  rerunFailedFenceText,
  rerunFailedLandedText,
  rerunFailedPullNumber,
  rerunFailedReadBack,
  subIssueAlreadyHere,
  subIssueCardFailure,
  subIssueFenceFailures,
  subIssueFenceText,
  subIssueLandedText,
  subIssueReadBack,
} from './ops.mjs';

const SELF_PATH = fileURLToPath(import.meta.url);

export const EXIT_OK = 0;
export const EXIT_REFUSED = 2;
export const EXIT_PREREQUISITE = 3;

/**
 * The runner's path to the event that started the run — the payload is its `client_payload`. ⛔ Never a step's
 * `env:`: GitHub prints a step's environment into the run log, and the repository is public (header).
 */
export const EVENT_PATH_ENV = 'GITHUB_EVENT_PATH';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bytes = (s) => Buffer.byteLength(String(s), 'utf8');
const quote = (v) => JSON.stringify(v);
/** A value a `quiet` field refused, described by its type and size alone — ⛔ never echoed (`FIELDS` in `ops.mjs`). */
export const describeQuietly = (v) =>
  typeof v === 'string' ? `a string of ${bytes(v)} byte(s)` : Array.isArray(v) ? `an array of ${v.length} item(s)` : v === null ? 'null' : isPlainObject(v) ? 'an object' : typeof v;

/**
 * The payload in the event file the runner wrote — its `client_payload`, parsed. Throws a prerequisite sentence
 * for a path that is absent, a file that cannot be read or parsed, or an event carrying no object there; the
 * sentence never quotes the file's text. Shared with `execute.mjs`, so both read one way.
 */
export function readEventPayload(env = process.env, read = (p) => readFileSync(p, 'utf8')) {
  const path = env[EVENT_PATH_ENV];
  if (typeof path !== 'string' || path.trim() === '') throw new Error(`${EVENT_PATH_ENV} is absent or empty — the runner names the event file through it`);
  let text;
  try {
    text = read(path);
  } catch (e) {
    throw new Error(`the event file ${EVENT_PATH_ENV} names cannot be read (${e?.code ?? 'unreadable'})`);
  }
  let event;
  try {
    event = JSON.parse(text);
  } catch {
    throw new Error(`the event file ${EVENT_PATH_ENV} names is not JSON`);
  }
  if (!isPlainObject(event) || !isPlainObject(event.client_payload)) throw new Error(`the event file ${EVENT_PATH_ENV} names carries no client_payload object — not a repository_dispatch?`);
  return event.client_payload;
}

/** One field against its declared kind. Returns the error sentence, or null. */
export function validateField(name, value, spec, where) {
  const at = `${where}.${name}`;
  if (spec.kind === 'int') {
    // ⛔ A quiet int never echoes the value (`FIELDS`): it is described by its type and size. `max` caps it (a read's page).
    const got = spec.quiet ? `${describeQuietly(value)} — not echoed` : quote(value);
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return `${at} must be a positive integer (a JSON number), got ${got}`;
    if (spec.max !== undefined && value > spec.max) return `${at} must be at most ${spec.max}, got ${got}`;
    return null;
  }
  if (spec.kind === 'str') {
    if (typeof value !== 'string') return `${at} must be a string, got ${typeof value}`;
    if (value.length === 0) return `${at} must not be empty`;
    if (bytes(value) > spec.max) return `${at} is ${bytes(value)} bytes, over its cap of ${spec.max}`;
    if (spec.shape && !spec.shape.test(value)) return `${at} must be ${spec.what}, got a string of ${value.length} character(s) that is not one — not echoed`;
    return null;
  }
  if (spec.kind === 'list') {
    if (!Array.isArray(value)) return `${at} must be an array of strings, got ${isPlainObject(value) ? 'an object' : typeof value}`;
    if (value.length === 0) return `${at} must name at least one item`;
    if (value.length > spec.max) return `${at} names ${value.length} items, over its cap of ${spec.max}`;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      // ⛔ A quiet list never echoes an item (`FIELDS`): it is described by its type and size.
      if (typeof item !== 'string' || item.length === 0) return `${at}[${i}] must be a non-empty string, got ${spec.quiet ? describeQuietly(item) : quote(item)}`;
      if (bytes(item) > spec.itemMax) return `${at}[${i}] is ${bytes(item)} bytes, over the per-item cap of ${spec.itemMax}`;
      if (spec.shape && !spec.shape.test(item)) return `${at}[${i}] must be ${spec.itemWhat ?? `in the shape ${spec.shape}`}, got ${spec.quiet ? `${describeQuietly(item)} that is not one — not echoed` : quote(item)}`;
    }
    if (new Set(value).size !== value.length) return `${at} names an item twice`;
    return null;
  }
  if (spec.kind === 'enum') {
    if (spec.named && typeof value === 'string' && Object.hasOwn(spec.named, value)) return `${at} is ${quote(value)}, refused by name: ${spec.named[value]}`;
    // ⛔ A quiet enum never echoes the value (`FIELDS`): it is described by its type and size.
    if (!spec.values.includes(value)) return `${at} must be one of ${spec.values.map(quote).join(', ')}, got ${spec.quiet ? `${describeQuietly(value)} that is not one of them — not echoed` : quote(value)}`;
    return null;
  }
  if (spec.kind === 'sha') {
    if (typeof value !== 'string' || !SHA_SHAPE.test(value)) return `${at} must be the full 40-hex commit sha (lowercase), got ${quote(value)} — a short or hand-typed sha is refused here, before the dispatch, not by the platform's 422`;
    return null;
  }
  if (spec.kind === 'ghsa') {
    // ⛔ The value is never echoed: a payload's text reaches a public run log, and a refused id may be prose put in the wrong key.
    if (typeof value !== 'string' || !GHSA_ID_SHAPE.test(value)) return `${at} must be one repository advisory's id — GHSA and three groups of four lowercase letters or digits — got ${typeof value === 'string' ? `a string of ${value.length} character(s)` : Array.isArray(value) ? 'an array' : value === null ? 'null' : typeof value} that is not one; it is spelled into a path, so it is refused here, before the dispatch, and never echoed`;
    return null;
  }
  if (spec.kind === 'x25519') {
    // ⛔ Never echoed: a refusal reaches a public run log, and a value in this key may be prose put in the wrong one.
    const why = advisoryReadKeyFailure(value);
    if (why) return `${at} must be one X25519 public key, base64 SPKI DER of exactly ${ADVISORY_READ_PUBLIC_KEY_CHARS} characters — got ${describeQuietly(value)} that ${why}; it is refused here, before any request, and never echoed`;
    return null;
  }
  if (spec.kind === 'sealed') {
    // ⛔ Never echoed, and never opened: the validator holds no key — a note's plaintext is not in the payload to judge.
    const why = advisoryNoteSealedFailure(value);
    if (why) return `${at} must be one note sealed to the relay's key, base64url of ${ADVISORY_NOTE_MIN_SEALED_CHARS} to ${ADVISORY_NOTE_MAX_SEALED_CHARS} characters — got ${describeQuietly(value)} that ${why}; it is refused here, before any request, and never echoed`;
    return null;
  }
  if (spec.kind === 'versions') {
    // ⛔ Never echoed (`FIELDS`' `quiet`): before the publish a package and its versions are the unpublished advisory's.
    if (!Array.isArray(value)) return `${at} must be an array of version entries, got ${describeQuietly(value)}`;
    if (value.length === 0) return `${at} must name at least one entry`;
    if (value.length > spec.max) return `${at} names ${value.length} entries, over its cap of ${spec.max}`;
    for (let i = 0; i < value.length; i++) {
      const why = advisoryVersionEntryFailure(value[i], `${at}[${i}]`);
      if (why) return why;
    }
    const keys = value.map((v) => JSON.stringify(ADVISORY_VERSION_KEYS.map((k) => v[k])));
    if (new Set(keys).size !== keys.length) return `${at} names an entry twice`;
    return null;
  }
  if (spec.kind === 'inputs') {
    if (!isPlainObject(value)) return `${at} must be a JSON object of input name → boolean or string, got ${Array.isArray(value) ? 'an array' : quote(value)}`;
    const names = Object.keys(value);
    if (names.length === 0) return `${at} must name at least one input — a workflow started with none carries no inputs key`;
    // A scalar of the two kinds a closed entry spells; WHICH kind an input takes is its entry's (`closedInputsErrors`).
    for (const name of names) {
      if (typeof value[name] !== 'boolean' && typeof value[name] !== 'string') return `${at}.${name} must be a JSON boolean or string, got ${quote(value[name])}`;
    }
    return null;
  }
  return `${at}: unknown field kind ${quote(spec.kind)} — a bug in ops.mjs, not in the payload`;
}

/**
 * One action against the op table, on the stroke's repository `repo` (the
 * rows that judge a value against a per-repository table — `closedInputs` —
 * read it; a repository with no entry there lists nothing). Returns the errors
 * for it (possibly none).
 */
export function validateAction(action, index, repo) {
  const where = `actions[${index}]`;
  const errors = [];
  if (!isPlainObject(action)) return [`${where} must be an object, got ${Array.isArray(action) ? 'an array' : typeof action}`];
  const op = action.op;
  // Own rows only: `in` also answers for `constructor` and the other names every object inherits.
  if (typeof op !== 'string' || !Object.hasOwn(OPS, op)) {
    return [`${where}.op ${quote(op ?? null)} is not an op the relay executes — the closed list is ${OP_NAMES.join(', ')}`];
  }
  const spec = OPS[op];
  const allowed = new Set(['op', ...spec.required, ...spec.optional]);
  for (const key of Object.keys(action)) {
    if (!allowed.has(key)) errors.push(`${where}.${key} is not a key \`${op}\` takes (it takes ${[...spec.required, ...spec.optional].join(', ')})`);
  }
  for (const key of spec.required) {
    if (!(key in action)) errors.push(`${where}.${key} is required by \`${op}\``);
  }
  if (spec.atLeastOne && !spec.atLeastOne.some((k) => k in action)) {
    errors.push(`${where}: \`${op}\` needs at least one of ${spec.atLeastOne.join(', ')}`);
  }
  const refusedKeys = new Set();
  for (const key of Object.keys(action)) {
    if (key === 'op' || !allowed.has(key)) continue;
    const e = validateField(key, action[key], FIELDS[key], where);
    if (e) {
      errors.push(e);
      refusedKeys.add(key);
    }
  }
  // The file against the stroke's OWN repository, then its inputs against that repository's entry — judged only on a
  // `workflow` the field enum admitted, so an off-list name is refused once, by the enum.
  if (spec.closedInputs && 'workflow' in action && !refusedKeys.has('workflow') && typeof action.workflow === 'string') {
    const table = typeof repo === 'string' && Object.hasOwn(spec.closedInputs, repo) ? spec.closedInputs[repo] : null;
    if (table === null || !Object.hasOwn(table, action.workflow)) {
      const there = table === null ? 'it starts no workflow there' : `there it starts ${Object.keys(table).map((f) => quote(f)).join(', ')}`;
      errors.push(`${where}.workflow ${quote(action.workflow)} is not a workflow the relay starts on ${quote(repo ?? null)} — ${there}; each file is dispatchable only on the repository whose entry lists it`);
    } else if (!refusedKeys.has('inputs')) {
      errors.push(...closedInputsErrors(action, table[action.workflow], where));
    }
  }
  // Two keys the row needs DIFFERENT (`distinct`, ops.mjs): judged only on values the field kinds admitted.
  if (spec.distinct) {
    const [a, b] = spec.distinct;
    if (a in action && b in action && !refusedKeys.has(a) && !refusedKeys.has(b) && action[a] === action[b]) {
      errors.push(`${where}.${b} is ${quote(action[b])}, the same as ${a} — \`${op}\` links two different issues, and an issue is never its own sub-issue`);
    }
  }
  // A package the row drops is never one it sets (`disjointPackages`, ops.mjs): judged only on values the field kinds
  // admitted, and named by its position in the list, ⛔ never by its name — a refusal reaches the public run log.
  if (spec.disjointPackages) {
    const [a, b] = spec.disjointPackages;
    const both = a in action && b in action && !refusedKeys.has(a) && !refusedKeys.has(b) ? advisoryDropOverlap(action[a], action[b]) : [];
    if (both.length) errors.push(`${where}.${a}: ${dropPositionsText(both)} name${both.length === 1 ? 's' : ''} a package ${b} also sets — a package is either dropped or set, never both; not echoed`);
  }
  return errors;
}

/**
 * The action's `inputs` against its workflow's closed entry (`closedInputs`,
 * `WORKFLOW_DISPATCH_INPUTS` in `ops.mjs`): `null` admits no `inputs` key; an
 * object admits exactly itself — each missing input, each other value and
 * each other input is a reason of its own. `validateAction` calls it only on
 * an `inputs` the field kind admitted (or none), so a shape refused there is
 * not judged twice. Pure.
 */
export function closedInputsErrors(action, declared, where) {
  const workflow = action.workflow;
  const has = 'inputs' in action;
  if (declared === null) {
    return has ? [`${where}.inputs: ${workflow} declares no inputs and the relay sends none — an action naming it carries no inputs key`] : [];
  }
  const exactly = `exactly ${quote(declared)}`;
  if (!has) return [`${where}.inputs is required when workflow is ${quote(workflow)}: ${exactly} — the one lane the relay may start there`];
  const sent = action.inputs;
  const errors = [];
  for (const name of Object.keys(sent)) {
    if (!Object.hasOwn(declared, name)) errors.push(`${where}.inputs.${name} is not an input the relay sends to ${workflow} — it sends ${exactly}`);
  }
  for (const [name, value] of Object.entries(declared)) {
    if (!Object.hasOwn(sent, name)) errors.push(`${where}.inputs.${name} is required when workflow is ${quote(workflow)}: ${exactly}`);
    else if (typeof sent[name] !== typeof value) errors.push(`${where}.inputs.${name} must be a JSON ${typeof value}, got ${quote(sent[name])}`);
    else if (sent[name] !== value) errors.push(`${where}.inputs.${name} must be ${quote(value)} when workflow is ${quote(workflow)}, got ${quote(sent[name])} — the relay sends ${exactly}`);
  }
  return errors;
}

/**
 * The rules that span actions — the two rows that widen the token. The one
 * whose token reaches a second repository (`secondRepo`, `transfer`'s alone):
 * such a stroke carries that op alone, names ONE second repository, never
 * `repo` itself, and each card once. The ones whose token carries a grant no
 * other row spends (`alone`, `workflow_dispatch`'s and `run_rerun_failed`'s,
 * the two that spend `actions: write`, and the eight advisory rows', which
 * spend `repository-advisories`): such a stroke carries exactly that one
 * action. Runs only over actions that passed
 * `validateAction`. Pure.
 */
const levelOf = (op) => OPS[op].grant ?? PERMISSIONS[OPS[op].permission];
const grantOf = (op) => `${OPS[op].permission} ${levelOf(op)}`;

export function strokeErrors(repo, actions) {
  const errors = [];
  const solo = actions.map((a, i) => ({ a, i })).filter(({ a }) => OPS[a.op].alone);
  if (solo.length && actions.length > 1) {
    const op = solo[0].a.op;
    for (const [i, a] of actions.entries()) {
      errors.push(
        a.op === op
          ? `actions[${i}]: a stroke carries exactly ONE \`${op}\` and nothing else (this stroke carries ${actions.length} actions) — its token carries ${grantOf(op)} for that one request; send each in its own dispatch`
          : `actions[${i}] is \`${a.op}\` in a stroke that carries a \`${op}\` — its token carries ${grantOf(op)}, so that stroke carries the \`${op}\` alone; send \`${a.op}\` in its own dispatch`,
      );
    }
  }
  const widening = actions.map((a, i) => ({ a, i })).filter(({ a }) => OPS[a.op].secondRepo);
  if (widening.length === 0) return errors;
  const op = widening[0].a.op;
  const key = OPS[op].secondRepo;
  for (const [i, a] of actions.entries()) {
    if (a.op !== op) errors.push(`actions[${i}] is \`${a.op}\` in a stroke that carries a \`${op}\` — its token reaches a second repository, so that stroke carries \`${op}\` alone; send \`${a.op}\` in its own dispatch`);
  }
  const seconds = [...new Set(widening.map(({ a }) => a[key]))];
  if (seconds.length > 1) errors.push(`the \`${op}\` actions name ${seconds.length} ${key} values (${seconds.join(', ')}) — one stroke reaches ONE second repository; split them into one dispatch per ${key}`);
  for (const { a, i } of widening) {
    if (a[key] === repo) errors.push(`actions[${i}].${key} is ${repo}, the stroke's own repository — a \`${op}\` moves a card to ANOTHER repository`);
  }
  const seen = new Set();
  for (const { a, i } of widening) {
    if (seen.has(a.issue)) errors.push(`actions[${i}].issue #${a.issue} is named twice in one \`${op}\` stroke`);
    seen.add(a.issue);
  }
  return errors;
}

/**
 * Every action, then the rules that span them — the stroke without its
 * envelope, for a door that plans one before it knows its transport.
 */
export function validateStroke(repo, actions) {
  const errors = actions.flatMap((a, i) => validateAction(a, i, repo));
  return errors.length ? errors : strokeErrors(repo, actions);
}

/**
 * The repositories the relay's token must reach for a JUDGED payload: its
 * `repo`, then the one second repository a `secondRepo` row names. One entry
 * for every stroke but a transfer; two for a transfer stroke.
 */
export function tokenRepositoriesOf(payload) {
  const out = [payload.repo];
  for (const a of payload.actions) {
    const key = OPS[a.op].secondRepo;
    if (key && !out.includes(a[key])) out.push(a[key]);
  }
  return out;
}

/**
 * The grants the relay's token must carry for a JUDGED payload: every entry of
 * `PERMISSIONS` but the stroke-scoped ones, plus each stroke-scoped grant some
 * action's op spends, at the level its row spends it — the row's `grant`
 * when it names one, else `PERMISSIONS`' level; the higher of two. `{ …five
 * grants }` for every stroke but a `workflow_dispatch` or `run_rerun_failed`
 * one, which adds `actions: write`; an advisory row that writes
 * (`advisory_report`, `advisory_create`, `advisory_collaborators_add`,
 * `advisory_versions`, `advisory_state`), which adds
 * `repository-advisories: write`; and
 * `advisory_read`, which adds `repository-advisories: read`. Pure.
 */
export function tokenPermissionsOf(payload) {
  const spent = new Map();
  for (const a of payload.actions) {
    const { permission } = OPS[a.op];
    spent.set(permission, spent.get(permission) === 'write' ? 'write' : levelOf(a.op));
  }
  const out = {};
  for (const [name, level] of Object.entries(PERMISSIONS)) {
    if (!STROKE_SCOPED_PERMISSIONS.includes(name)) out[name] = level;
    else if (spent.has(name)) out[name] = spent.get(name);
  }
  return out;
}

/**
 * The whole payload. Pure. Returns `{ ok, errors, payload }` where `payload`
 * is a normalised copy carrying ONLY the keys this file admitted (so a caller
 * that sends `payload` sends nothing it did not judge); `payload` is `null`
 * on a refusal.
 */
export function validatePayload(input, { nowMs = Date.now() } = {}) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [`the payload must be a JSON object, got ${input === null ? 'null' : Array.isArray(input) ? 'an array' : typeof input}`], payload: null };
  }
  const keys = Object.keys(input);
  for (const key of keys) {
    if (!PAYLOAD_KEYS.includes(key)) errors.push(`top-level key ${quote(key)} is not part of the envelope (${PAYLOAD_KEYS.join(', ')})`);
  }
  for (const key of PAYLOAD_KEYS) {
    if (key in input) continue;
    // The one key the unstamped transition admits absent, until its instant on THIS clock (`dead-letter.mjs`).
    if (key === 'dispatched_at') {
      const problem = missingStampProblem(nowMs);
      if (problem) errors.push(problem);
      continue;
    }
    // Optional forever: its absence is the legacy limit, the guarantee every older checkout was built on (`dead-letter.mjs`).
    if (key === DEAD_LETTER_MS_KEY) continue;
    errors.push(`top-level key ${quote(key)} is required`);
  }
  if (keys.length > CLIENT_PAYLOAD_MAX_TOP_LEVEL) {
    errors.push(`${keys.length} top-level properties; the platform caps client_payload at ${CLIENT_PAYLOAD_MAX_TOP_LEVEL}`);
  }

  const { request_id: requestId, repo, session, actions, dispatched_at: dispatchedAt } = input;
  if (typeof requestId !== 'string' || requestId.length === 0) errors.push('request_id must be a non-empty string');
  else if (requestId.length > MAX_REQUEST_ID_CHARS) errors.push(`request_id is ${requestId.length} characters, over its cap of ${MAX_REQUEST_ID_CHARS}`);
  else if (!REQUEST_ID_SHAPE.test(requestId)) errors.push(`request_id ${quote(requestId)} must match ${REQUEST_ID_SHAPE} — letters, digits, dot, underscore, hyphen`);

  if (typeof repo !== 'string' || !TARGET_REPO_SHAPE.test(repo) || repo.includes('..')) {
    errors.push(`repo ${quote(repo ?? null)} must be \`${TARGET_OWNER}/<name>\` — the App is installed on that organization and nowhere else`);
  }

  if (typeof session !== 'string' || !SESSION_SHAPE.test(session)) {
    errors.push(`session ${quote(session ?? null)} must be the dispatching seat's \`session_…\` id`);
  }

  if ('dispatched_at' in input) {
    const problem = dispatchedAtProblem(dispatchedAt);
    if (problem) errors.push(problem);
  }
  if (DEAD_LETTER_MS_KEY in input) {
    const problem = declaredLimitProblem(input[DEAD_LETTER_MS_KEY]);
    if (problem) errors.push(problem);
  }

  if (!Array.isArray(actions)) errors.push(`actions must be an array, got ${actions === undefined ? 'nothing' : isPlainObject(actions) ? 'an object' : typeof actions}`);
  else if (actions.length === 0) errors.push('actions must carry at least one action');
  else if (actions.length > MAX_ACTIONS) errors.push(`actions carries ${actions.length} actions, over the cap of ${MAX_ACTIONS}`);
  else errors.push(...validateStroke(typeof repo === 'string' ? repo : '', actions));

  if (errors.length) return { ok: false, errors, payload: null };

  const payload = {
    request_id: requestId,
    repo,
    session,
    actions: actions.map((a) => {
      const spec = OPS[a.op];
      const out = { op: a.op };
      for (const key of [...spec.required, ...spec.optional]) if (key in a) out[key] = Array.isArray(a[key]) ? a[key].map((x) => (isPlainObject(x) ? { ...x } : x)) : isPlainObject(a[key]) ? { ...a[key] } : a[key];
      return out;
    }),
    ...('dispatched_at' in input ? { dispatched_at: dispatchedAt } : {}),
    ...(DEAD_LETTER_MS_KEY in input ? { [DEAD_LETTER_MS_KEY]: input[DEAD_LETTER_MS_KEY] } : {}),
  };
  const size = bytes(JSON.stringify(payload));
  if (size >= CLIENT_PAYLOAD_MAX_BYTES) {
    return { ok: false, errors: [`the payload serialises to ${size} bytes; the platform requires client_payload under ${CLIENT_PAYLOAD_MAX_BYTES} — split the actions across more than one dispatch`], payload: null };
  }
  return { ok: true, errors: [], payload };
}

/** The refusal, as the lines a seat or a step summary prints. */
export function refusalText(errors) {
  return [`fleet-write: payload REFUSED — ${errors.length} problem(s), ⛔ zero writes:`, ...errors.map((e) => `  - ${e}`)].join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export const KNOWN_FLAGS = Object.freeze(['--file', '--from-event', '--github-output', '--self-test', '--help', '-h', '--json']);

export function parseArgs(argv) {
  const opts = { file: null, fromEvent: false, githubOutput: false, selfTest: false, help: false, json: false, errors: [] };
  const args = [...argv];
  while (args.length) {
    const a = args.shift();
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--from-event') opts.fromEvent = true;
    else if (a === '--github-output') opts.githubOutput = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--file') {
      const v = args.shift();
      if (v === undefined || v.startsWith('--')) opts.errors.push('--file needs a path');
      else opts.file = v;
    } else if (a.startsWith('--file=')) opts.file = a.slice('--file='.length);
    else opts.errors.push(`unrecognised argument ${quote(a)}`);
  }
  if (!opts.selfTest && !opts.help && opts.file === null && !opts.fromEvent) opts.errors.push('name the payload: --file <path> or --from-event');
  if (opts.file !== null && opts.fromEvent) opts.errors.push('--file and --from-event name two sources; pass one');
  return opts;
}

/** Read the payload text from the source the options name. Throws with a prerequisite message. */
export function readPayloadSource(opts, { env = process.env, read = (p) => readFileSync(p, 'utf8') } = {}) {
  if (opts.fromEvent) return readEventPayload(env, read);
  let text;
  try {
    text = read(opts.file);
  } catch (e) {
    throw new Error(`--file ${opts.file} cannot be read (${e?.message ?? 'unreadable'})`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`the payload is not JSON (${e?.message ?? 'parse failed'})`);
  }
}

/**
 * The `$GITHUB_OUTPUT` lines the workflow's later steps read. Values are
 * single-line by construction of the validator. One `permission_<name>=` line
 * per stroke-scoped grant: its level when this stroke spends it, EMPTY
 * otherwise — the mint action skips an empty `permission-*` input. Then
 * `advisory_note=yes` for a note's or a rewrite's stroke (`SEALED_TO_RELAY_OPS`)
 * and `advisory_note=` for every other: the one output the execute step's env
 * reads, to carry the relay's note key.
 */
/** The rows whose stroke carries a seal to the relay's note key — derived from the table: those requiring a `sealed_note`. */
export const SEALED_TO_RELAY_OPS = Object.freeze(OP_NAMES.filter((op) => OPS[op].required.includes('sealed_note')));

export function githubOutputLines(payload) {
  const repositories = tokenRepositoriesOf(payload).map((r) => r.split('/')[1]).join(',');
  const grants = tokenPermissionsOf(payload);
  const scoped = STROKE_SCOPED_PERMISSIONS.map((name) => `permission_${name.replace(/-/g, '_')}=${grants[name] ?? ''}`);
  // A stroke sealed to the relay's note key alone is marked — a note's or a rewrite's, the rows that require a
  // `sealed_note` — so the workflow hands that key to that execute step and no other (header).
  const note = `${ADVISORY_NOTE_OUTPUT}=${payload.actions.some((a) => SEALED_TO_RELAY_OPS.includes(a.op)) ? 'yes' : ''}`;
  return [`repositories=${repositories}`, `request_id=${payload.request_id}`, `action_count=${payload.actions.length}`, `session=${payload.session}`, ...scoped, note].join('\n') + '\n';
}

const USAGE = [
  'usage:',
  '  node scripts/pm/fleet-write/validate.mjs --file <payload.json> [--json]',
  `  node scripts/pm/fleet-write/validate.mjs --from-event [--github-output]   # reads client_payload from $${EVENT_PATH_ENV}`,
  '  node scripts/pm/fleet-write/validate.mjs --self-test',
  `  Exits: ${EXIT_OK} valid · ${EXIT_REFUSED} refused or usage · ${EXIT_PREREQUISITE} no payload to judge · ${EXIT_DEAD_LETTER} dead-lettered (--from-event: started past the relay's age limit)`,
].join('\n');

export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const out = deps.stdout ?? ((l) => console.log(l));
  const err = deps.stderr ?? ((l) => console.error(l));
  const opts = parseArgs(argv);
  if (opts.help) {
    out(USAGE);
    return EXIT_OK;
  }
  if (opts.selfTest) return selfTest();
  if (opts.errors.length) {
    for (const e of opts.errors) err(`fleet-write/validate: ${e}`);
    err(USAGE);
    return EXIT_REFUSED;
  }
  let input;
  try {
    input = readPayloadSource(opts, { env, read: deps.read });
  } catch (e) {
    err(`fleet-write/validate: PREREQUISITE NOT MET — ${e.message}. ⛔ NOT MEASURED: nothing was judged.`);
    return EXIT_PREREQUISITE;
  }
  const nowMs = (deps.now ?? Date.now)();
  const verdict = validatePayload(input, { nowMs });
  const summary = env.GITHUB_STEP_SUMMARY;
  const append = deps.append ?? ((file, text) => appendFileSync(file, text, 'utf8'));
  if (!verdict.ok) {
    err(refusalText(verdict.errors));
    if (summary) append(summary, `### fleet-write: payload refused, zero writes\n\n${verdict.errors.map((e) => `- ${e}`).join('\n')}\n`);
    return EXIT_REFUSED;
  }
  const p = verdict.payload;
  // The dead-letter, on the runner alone and before any output a later step reads (`dead-letter.mjs`): a run that
  // starts past the relay's limit writes nothing, so a seat that gave up on it may resend.
  if (opts.fromEvent) {
    const age = judgeRelayAge({ dispatchedAt: p.dispatched_at, deadLetterMs: p[DEAD_LETTER_MS_KEY], nowMs });
    if (age.verdict === 'dead-letter' || age.verdict === 'future') {
      err(age.text);
      out(deadLetterAnnotation(age));
      if (summary) append(summary, `### fleet-write: dead-lettered, zero writes\n\n- request ${p.request_id} · session ${p.session}\n- ${age.text.replace(/^fleet-write: /, '')}\n`);
      return EXIT_DEAD_LETTER;
    }
    err(age.text);
  }
  out(`fleet-write/validate: OK — request ${p.request_id} · target ${p.repo} · session ${p.session} · ${p.actions.length} action(s): ${p.actions.map((a) => a.op).join(', ')}`);
  if (opts.json) out(JSON.stringify(p));
  if (opts.githubOutput) {
    const file = env.GITHUB_OUTPUT;
    if (!file) {
      err('fleet-write/validate: --github-output was asked for but GITHUB_OUTPUT is not set — not on a runner?');
      return EXIT_PREREQUISITE;
    }
    append(file, githubOutputLines(p));
  }
  return EXIT_OK;
}

// ---------------------------------------------------------------------------
// A dispatched workflow, read from disk — what the self-test holds an allowlisted entry to.
//
// An entry's inputs pick a lane of another file, so the claim "the relay starts that lane alone" is a claim
// about THAT file. Two readers keep it measured, not recalled: `declaredDispatchInputs` reads the inputs the
// file declares under its `workflow_dispatch` trigger, and `jobsStartedBy` evaluates every job's `if:` for a
// given event and inputs — and, for a `schedule` run, the cron that fired it (`github.event.schedule`), when
// the caller names one — job by job in `needs` order, with three values (true, false, UNKNOWN), so a guard
// this reading cannot decide (a running job's result or outputs, a function it does not model, a scheduled
// run whose cron the caller did not name) reads as a job that MAY run, never as one that skips. Both are
// text readings of the workflow's own shape (two-space YAML, a job's `if:` at four spaces), not a YAML
// library — a file they cannot read yields no inputs or no jobs, and every case that uses them first pins
// that they read something.
// ---------------------------------------------------------------------------

/**
 * The inputs a workflow declares under its `workflow_dispatch` trigger, as
 * `{ name: { type, default } }` — `{}` for a trigger declaring none, `null`
 * for a file with no such trigger. Pure.
 */
export function declaredDispatchInputs(text) {
  const lines = String(text).split('\n');
  const at = lines.findIndex((l) => /^ {2}workflow_dispatch:\s*(\{\s*\})?\s*(#.*)?$/.test(l));
  if (at < 0) return null;
  const out = {};
  let inInputs = false;
  let current = null;
  for (const line of lines.slice(at + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^ {0,2}\S/.test(line)) break;
    if (!inInputs) {
      inInputs = /^ {4}inputs:\s*$/.test(line);
      continue;
    }
    if (/^ {0,4}\S/.test(line)) break;
    const name = /^ {6}([A-Za-z_][A-Za-z0-9_-]*):\s*$/.exec(line);
    if (name) {
      current = name[1];
      out[current] = { type: null, default: null };
      continue;
    }
    const field = /^ {8}(type|default):\s*'?([^'#\s]+)'?\s*(#.*)?$/.exec(line);
    if (field && current) out[current][field[1]] = field[2];
  }
  return out;
}

/** Every job of a workflow: `{ name: { guard, needs } }`, the guard's text unwrapped or `null`. Pure. */
export function workflowJobs(text) {
  const lines = String(text).split('\n');
  const at = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const jobs = {};
  if (at < 0) return jobs;
  let job = null;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[^\s#]/.test(line)) break;
    const head = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (head) {
      job = jobs[head[1]] = { guard: null, needs: [] };
      continue;
    }
    if (!job) continue;
    const guard = /^ {4}if:\s*(.*)$/.exec(line);
    if (guard) {
      const parts = [guard[1]];
      for (let j = i + 1; j < lines.length && /^ {6,}[^\s#]/.test(lines[j]); j++) parts.push(lines[j].trim());
      job.guard = parts.join(' ').replace(/^[>|]-?\s*/, '').replace(/\s+/g, ' ').trim();
      continue;
    }
    const needs = /^ {4}needs:\s*\[([^\]]*)\]\s*$/.exec(line) ?? /^ {4}needs:\s*([A-Za-z0-9_-]+)\s*$/.exec(line);
    if (needs) job.needs = needs[1].split(',').map((s) => s.trim()).filter(Boolean);
  }
  return jobs;
}

const UNKNOWN = Symbol('unknown');
const truth = (v) => (v === UNKNOWN ? UNKNOWN : !(v === false || v === null || v === '' || v === 0 || Number.isNaN(v)));
const all = (vs) => (vs.some((v) => v === false) ? false : vs.some((v) => v === UNKNOWN) ? UNKNOWN : true);
const any = (vs) => (vs.some((v) => v === true) ? true : vs.some((v) => v === UNKNOWN) ? UNKNOWN : false);
const loosely = (a, b) => {
  if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if (typeof a === typeof b) return a === b;
  return Number(a ?? 0) === Number(b ?? 0);
};

/**
 * One guard, evaluated: `true`, `false` or UNKNOWN. `lookup(path)` answers a
 * context path, `status(fn)` a status function. Throws on a token it cannot read.
 */
function evaluateGuard(expr, { lookup, status }) {
  const tokens = [];
  const re = /\s*(?:(\$\{\{|\}\})|'((?:[^']|'')*)'|(&&|\|\||==|!=|!|\(|\)|,)|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_.*-]*))/y;
  const src = String(expr);
  let m;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1]) continue;
    if (m[2] !== undefined) tokens.push({ kind: 'value', value: m[2].replace(/''/g, "'") });
    else if (m[3]) tokens.push({ kind: m[3] });
    else if (m[4]) tokens.push({ kind: 'value', value: Number(m[4]) });
    else if (m[5]) tokens.push({ kind: 'name', value: m[5] });
  }
  if (src.slice(re.lastIndex).trim() !== '') throw new Error(`cannot read the guard at ${JSON.stringify(src.slice(re.lastIndex, re.lastIndex + 20))}`);
  let i = 0;
  const peek = (k) => tokens[i]?.kind === k;
  const take = (k) => {
    if (!peek(k)) throw new Error(`expected ${k} at token ${i} of ${JSON.stringify(src)}`);
    return tokens[i++];
  };
  const primary = () => {
    if (peek('(')) {
      take('(');
      const v = or();
      take(')');
      return v;
    }
    if (peek('value')) return take('value').value;
    const name = take('name').value;
    if (peek('(')) {
      take('(');
      const args = [];
      while (!peek(')')) {
        args.push(or());
        if (peek(',')) take(',');
      }
      take(')');
      return status(name, args);
    }
    if (name === 'true') return true;
    if (name === 'false') return false;
    if (name === 'null') return null;
    return lookup(name);
  };
  const unary = () => {
    if (peek('!')) {
      take('!');
      const v = truth(unary());
      return v === UNKNOWN ? UNKNOWN : !v;
    }
    return primary();
  };
  const eq = () => {
    const left = unary();
    if (peek('==') || peek('!=')) {
      const op = tokens[i++].kind;
      const r = loosely(left, unary());
      return op === '==' || r === UNKNOWN ? r : !r;
    }
    return left;
  };
  const and = () => {
    let v = truth(eq());
    while (peek('&&')) {
      take('&&');
      v = all([v, truth(eq())]);
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (peek('||')) {
      take('||');
      v = any([v, and()]);
    }
    return v;
  };
  const v = or();
  if (i !== tokens.length) throw new Error(`unread tokens after ${i} in ${JSON.stringify(src)}`);
  return v;
}

/**
 * Which jobs of a workflow a run with `event` and `inputs` starts: `{ runs,
 * mayRun, skipped, unread }`, each a list of job names. A job's guard without a
 * status function is read as GitHub reads it, `success() && (guard)`; a job
 * with no guard is `success()`. A skipped job's outputs are empty; a job that
 * runs answers UNKNOWN for its result and its outputs, so a job downstream of
 * one is decided only when its guard does not depend on them. On a `schedule`
 * run `github.event.schedule` is the cron that fired it: `schedule` names it,
 * and a guard that reads it on a run whose cron was not named is UNKNOWN (the
 * job MAY run) — the reader never guesses which clock fired. On every other
 * event the context is empty, as GitHub leaves it. Pure.
 */
export function jobsStartedBy(text, { event, inputs = {}, schedule = null }) {
  const jobs = workflowJobs(text);
  const state = {};
  const out = { runs: [], mayRun: [], skipped: [], unread: [] };
  const pending = new Set(Object.keys(jobs));
  while (pending.size) {
    const ready = [...pending].filter((name) => jobs[name].needs.every((n) => n in state || !(n in jobs)));
    if (!ready.length) {
      for (const name of pending) out.unread.push(`${name}: its needs never resolve`);
      break;
    }
    for (const name of ready) {
      pending.delete(name);
      const needs = jobs[name].needs.map((n) => state[n] ?? 'skipped');
      const lookup = (path) => {
        if (path === 'github.event_name') return event;
        if (path === 'github.ref') return `refs/heads/${WORKFLOW_DISPATCH_REF}`;
        if (path === 'github.event.schedule') return event === 'schedule' ? (schedule ?? UNKNOWN) : null;
        if (path.startsWith('inputs.')) return event === 'workflow_dispatch' ? (inputs[path.slice('inputs.'.length)] ?? null) : null;
        const need = /^needs\.([A-Za-z0-9_-]+)\.(outputs\.|result$)/.exec(path);
        if (need) {
          const s = state[need[1]] ?? 'skipped';
          if (s === 'skipped') return need[2] === 'result' ? 'skipped' : '';
          return UNKNOWN;
        }
        return UNKNOWN;
      };
      const status = (fn) => {
        if (fn === 'always') return true;
        if (fn === 'cancelled') return false;
        if (fn === 'success') return needs.some((s) => s === 'skipped') ? false : needs.length === 0 ? true : UNKNOWN;
        if (fn === 'failure') return needs.every((s) => s === 'skipped') ? false : UNKNOWN;
        return UNKNOWN;
      };
      const guard = jobs[name].guard;
      const explicit = guard !== null && /\b(success|failure|always|cancelled)\s*\(/.test(guard);
      let verdict;
      try {
        verdict = guard === null ? status('success') : explicit ? truth(evaluateGuard(guard, { lookup, status })) : all([status('success'), truth(evaluateGuard(guard, { lookup, status }))]);
      } catch (e) {
        out.unread.push(`${name}: ${e.message}`);
        verdict = UNKNOWN;
      }
      state[name] = verdict === true ? 'runs' : verdict === false ? 'skipped' : 'may-run';
      out[verdict === true ? 'runs' : verdict === false ? 'skipped' : 'mayRun'].push(name);
    }
  }
  return out;
}

/**
 * The inputs a dispatch carrying `sent` runs with: every declared input at its
 * declared default (a boolean's spelled `true` / `false` read as one), then
 * what was sent. Pure.
 */
export function dispatchRunInputs(declared, sent) {
  const out = {};
  for (const [name, { type, default: d }] of Object.entries(declared ?? {})) out[name] = type === 'boolean' ? d === 'true' : (d ?? null);
  return { ...out, ...(sent ?? {}) };
}

/**
 * The lines of a workflow that hand `client_payload` to an `env:` — a block `env:` and every line indented under
 * it, or an inline `env: { … }`. GitHub prints a step's environment into the run log, so this is the route that
 * put a whole payload in a public log; `[]` is what `.github/workflows/fleet-write.yml` must read (header). A text
 * reading of the workflow's own shape, like the two readers above. Pure.
 */
export function payloadInStepEnv(text) {
  const hits = [];
  let block = null;
  for (const line of String(text).split('\n')) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    if (block !== null && indent <= block) block = null;
    const env = /^\s*(?:-\s+)?env:\s*(.*)$/.exec(line);
    if (env) {
      if (env[1] === '' || env[1].startsWith('#')) block = indent;
      else if (env[1].includes('client_payload')) hits.push(line);
      continue;
    }
    if (block !== null && line.includes('client_payload')) hits.push(line);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Self-test — offline. The battery roster is the floor (AGENTS.md, "Writing a --self-test").
// ---------------------------------------------------------------------------

const SELF_TEST_BATTERIES = Object.freeze({
  'the envelope: five keys, every one required, nothing else admitted': 9,
  'the fields: request_id shape and cap, the one organization, the session id': 8,
  'the actions: count, the closed op list, closed keys per op, typed values': 34,
  'the platform ceilings: ten top-level properties and under 64KB, pinned with their source': 6,
  'refused by construction: no row reaches a merge, a review, a ref, contents, a workflow, a release or an org endpoint': 24,
  "the mailbox_branch_delete row: pull and a claude/mailbox-* branch and nothing else, any other name refused before the dispatch and never echoed; ONE bodiless DELETE of that one ref, carrying the pull and the branch to the executor's fences; contents write, a literal grant, so the mint widens nothing; and it rides the close stroke": 6,
  'the normalised payload: only judged keys travel': 3,
  'the CLI: a file, the event file, GitHub outputs, and the exit ladder': 12,
  'the transfer row: an issue never a pull, a target from the governed roster never the source, a stroke of its own to one target, labels never created': 12,
  'the token scope: ONE repository for every op but transfer, source + target for a transfer stroke, and the workflow mints from that list': 8,
  'the workflow_dispatch row: a closed allowlist of files matched whole, each with its closed inputs, ref main alone, a stroke of exactly that one action, actions write minted for that stroke alone, and the dispatch call and the failed-jobs re-run the ONLY actions paths any row reaches': 18,
  "the release.yml entry: refresh_version_pr true and nothing beside it — force, false, absent, a string or any other input refused by name; the wire spells the table's value as a string; every entry's inputs declared on disk; and the file's own guards, evaluated, start the bookkeeping lane alone": 22,
  "the workflow table keyed by repository: cloud's deploy-staging.yml dispatchable on cloud alone with apps affected alone and its test.yml with force_tests true alone, on main alone; a file judged against the stroke's own repository, so a name one repository lists is refused on every other and a repository with no entry starts nothing; the token minted for that ONE repository; and this repository's entries unchanged": 18,
  "the run_rerun_failed row: run_id alone, a positive integer, nothing that widens it; one bodiless POST to the run's rerun-failed-jobs; a stroke of exactly that one action; actions write minted for that stroke and EMPTY for every other, through the workflow's existing input; the five fences on the run and its pull, each accepted and refused — the head by the pull's own answer, never the run's embedded copy, and a run naming no pull refused by name; the read-back's judgment; and every other actions path still refused": 51,
  "the pr_enqueue_front row: pull and expected_head_sha, a full sha, and nothing that widens them; ONE enqueuePullRequest mutation with jump true and the expected head, the pull's node id read first; a stroke of exactly that one action; merge-queues write minted for that stroke and EMPTY for every other, through the workflow's own input; contents and workflows its literal alsoSpends; the fences on the pull and its queue named and left to the executor": 10,
  "the pr_dequeue row: pull, expected_head_sha, a cause from the closed three and a bounded reason, and nothing that widens them; ONE dequeuePullRequest mutation behind the pull's node id; a stroke of exactly that one action; merge-queues write minted for that stroke, EMPTY for every other; contents, issues and pull-requests its literal alsoSpends; the fences on the pull, its queue and the cause named and left to the executor": 11,
  "the hierarchy rows: sub_issue_add and sub_issue_remove name a parent and a child by NUMBER — two different positive integers and nothing that widens them; one POST to the parent's sub_issues and one DELETE to its sub_issue, the body left to the executor; issues write, riding any stroke on the literal grants; the fences on the two cards, each accepted and refused — an issue on the repository, never a pull or a transferred card, the child free of any other parent or listed by this one; and the read-back's judgment by the child's id": 23,
  "the event file: the workflow carries client_payload in no step's env, and the payload is read from GITHUB_EVENT_PATH": 6,
  "the advisory rows: advisory_report, advisory_create, advisory_collaborators_add, advisory_versions and advisory_state — closed keys, a malformed id, package or versions entry refused before any request, a refusal that names the key and the byte count and never echoes a value, published reached by advisory_state alone, from draft alone and through the versions fence; one request each, the draft's and the versions' bodies naming no state and the two other PATCH bodies left to the executor; each a stroke of its own, repository-advisories write minted for it and EMPTY for every other; the bare collection reached by the draft's POST alone and every other security-advisories path refused; the fences, the transitions, the merge and the five read-backs, printing nothing of an answer but the id, the state, the logins and counts": 91,
  "advisory_read: ghsa_id and public_key alone — the key its own kind, an X25519 key in base64 SPKI DER; a malformed key or id refused before any request and never echoed; ONE GET of one advisory; a stroke of its own whose token alone carries repository-advisories READ; the seal opening byte for byte for its own read and key alone, the parts inside the runner's caps, the sender gate's one setting with every other closed, and the fences, printing no id, state or field": 28,
  "advisory_list: public_key alone — no state, page, cursor or query the caller can pass; a stroke of its own whose token alone carries repository-advisories READ under the read's sender gate; the listing page's one path shape per listed state; the next cursor taken only from one rel=next link on this API's collection and this state, in its closed shape; each page fenced; each advisory projected to five fields before the seal; the JSON padded to one constant sealed size, ten parts, whatever the count, and one more advisory than fits refused; the shared associated data, advisory_read's byte for byte; and no id, count, state or cursor in any sentence": 28,
  "dependabot_list: public_key alone — no state, page, cursor or query the caller can pass; a stroke of its own whose token alone carries vulnerability-alerts READ under the target-write sender gate, spelled permission_vulnerability_alerts=read and EMPTY on every other op's stroke, minted by the workflow from that output alone; the open state alone at 100 a page under a 3-page cap; the next cursor taken only from one rel=next link on this API's alerts collection and the open state; each page fenced; each alert projected to ten fields before the seal; the JSON padded to the listing's one sealed size; its own associated data; every other dependabot path refused; and no number, package, cursor or marker in any sentence": 23,
  "advisory_note: ghsa_id and sealed_note alone — the note its own kind, ciphertext of a capped length in canonical base64url, refused before any request and never echoed or opened here; ONE PATCH of one advisory whose body is the executor's; a stroke of its own minting repository-advisories write and marked advisory_note=yes, EMPTY for every other; the workflow handing the relay's note key to the execute step for that stroke alone, and no artifact; the seal opening for its own request, action, advisory and key alone and never as a read; the key judged against the committed half; the fences, the description, the read-back and the keyed digest, printing no byte of either text": 22,
  "advisory_rewrite: ghsa_id and sealed_note alone — the note's field, seal, key and mark, so the workflow hands it the relay's note key unchanged; ONE PATCH of one advisory whose fields are the executor's; alone; a payload carrying no plaintext and no file key; the rewrite's own associated data, so a note never opens as a rewrite; the fences refusing a published or withdrawn advisory; the text judged, an empty description refused; the read-back and the round-trip keyed digest over the stored text, printing no byte of either field": 14,
  "advisory_severity: ghsa_id and severity alone — severity the report's own quiet enum of GitHub's four, one copy; a missing or malformed id, a missing severity, a value outside the four and any other key each refused before any request, naming the key and echoing no value; ONE PATCH of one advisory whose body is exactly { severity }; alone; repository-advisories write minted for its stroke; the fences refusing a published or withdrawn advisory and one carrying a CVSS vector; the read-back landing only on the severity sent, and no sentence carrying the severity word": 17,
  [VERSION_PR_RUNS_TABLE_BATTERY.name]: VERSION_PR_RUNS_TABLE_BATTERY.cases,
  [DEAD_LETTER_TABLE_BATTERY.name]: DEAD_LETTER_TABLE_BATTERY.cases,
});
// Raised 11 → 12 with the run_rerun_failed battery, 12 → 13 with the hierarchy rows' battery, 13 → 15 with the event
// file's battery and the advisory rows' battery, 15 → 16 with advisory_read's, 16 → 17 with mailbox_branch_delete's,
// 17 → 18 with advisory_list's, 18 → 19 with pr_enqueue_front's: one battery, one row; 19 → 20 with the workflow
// table's repository key; 20 → 21 with advisory_note's; 21 → 22 with pr_dequeue's; 22 → 23 with advisory_rewrite's;
// 23 → 24 with advisory_severity's; 24 → 25 with dependabot_list's; 25 → 26 with version_pr_runs_approve's; 26 → 27
// with the dead-letter's (`dead-letter.mjs`).
const SELF_TEST_BATTERY_FLOOR = 27;
const UNATTRIBUTED_BATTERY = '(unattributed)';
const SEVERITY_BATTERY = "advisory_severity: ghsa_id and severity alone — severity the report's own quiet enum of GitHub's four, one copy; a missing or malformed id, a missing severity, a value outside the four and any other key each refused before any request, naming the key and echoing no value; ONE PATCH of one advisory whose body is exactly { severity }; alone; repository-advisories write minted for its stroke; the fences refusing a published or withdrawn advisory and one carrying a CVSS vector; the read-back landing only on the severity sent, and no sentence carrying the severity word";
const REWRITE_BATTERY = "advisory_rewrite: ghsa_id and sealed_note alone — the note's field, seal, key and mark, so the workflow hands it the relay's note key unchanged; ONE PATCH of one advisory whose fields are the executor's; alone; a payload carrying no plaintext and no file key; the rewrite's own associated data, so a note never opens as a rewrite; the fences refusing a published or withdrawn advisory; the text judged, an empty description refused; the read-back and the round-trip keyed digest over the stored text, printing no byte of either field";

const batteryCases = new Map();
let openBattery = null;
const battery = (name) => {
  openBattery = name;
};
let selfTestReachedVerdict = false;

/**
 * A payload every case starts from; each case mutates a copy.
 *
 * The target is spelled from `TARGET_OWNER`, not as one quoted slug: the
 * dispatch derivation reads every separator-bearing literal in this module's
 * body as a path this gate declares, and a slug names no tracked file, so a
 * bare `owner/name` here is a dead declaration `check:declared-population-live`
 * refuses. This gate's real population is the relay's five files, inherited
 * from `RELAY_FILES` in `ops.mjs` and checked on disk by the self-test below.
 */
export function fixturePayload(overrides = {}) {
  return {
    request_id: 'fw-20260922T090000Z-abc123',
    repo: `${TARGET_OWNER}/objectstack`,
    session: 'session_01ABCDEFGHJKMNPQRSTVWXYZ',
    actions: [{ op: 'comment', issue: 19701, body: 'Hello from the relay.' }],
    dispatched_at: '2026-09-22T09:00:00.000Z',
    ...overrides,
  };
}

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected = true, detail) => {
    const bucket = openBattery ?? UNATTRIBUTED_BATTERY;
    batteryCases.set(bucket, (batteryCases.get(bucket) ?? 0) + 1);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    cases.push({ name, ok, detail: ok ? '' : `${detail ? `${detail} — ` : ''}got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}` });
  };
  const refuses = (payload, needle) => {
    const v = validatePayload(payload);
    return !v.ok && v.errors.some((e) => e.includes(needle));
  };
  /** A full sha, as a seat reads one off `GET /pulls/{n}` — the only spelling `expected_head_sha` takes. */
  const SHA = '0123456789abcdef0123456789abcdef01234567';
  /** An advisory id in the shape GitHub spells one — a fixture, naming no real advisory. */
  const GHSA = 'GHSA-abcd-2345-wxyz';
  /** One versions entry in the row's spelling — a fixture, naming no real advisory's versions. */
  const VERSION = Object.freeze({ package: '@objectstack/rest', vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0' });
  const { generateKeyPairSync } = await import('node:crypto');
  /** A one-time X25519 key pair as the seat makes one per read; `spki` is the public half `public_key` carries. */
  const keyPair = () => {
    const k = generateKeyPairSync('x25519');
    return { publicKey: k.publicKey, privateKey: k.privateKey, spki: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
  };
  const READER = keyPair();
  /** A synthetic relay note key pair — ⛔ never the committed one, which only the maintainer makes — and one note sealed to it. */
  const RELAY = keyPair();
  const NOTE_TEXT = 'NOTE MARKER: a synthetic analysis line, never to be logged';
  const NOTE_SEALED = sealAdvisoryNote({ section: NOTE_TEXT, digestKey: Buffer.alloc(32, 7), publicKey: RELAY.spki, aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_note', ghsaId: GHSA }) });
  /** One rewrite sealed to the same synthetic relay key, through the note's own sealing path, under the rewrite's associated data. */
  const REWRITE_TEXT = advisoryRewriteText({ summary: 'REWRITE MARKER: a synthetic public summary', description: 'REWRITE MARKER: a synthetic public description,\nnever to be logged' });
  const REWRITE_SEALED = sealAdvisoryNote({ section: REWRITE_TEXT, digestKey: Buffer.alloc(32, 5), publicKey: RELAY.spki, aad: advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_rewrite', ghsaId: GHSA }) });
  /** One `$GITHUB_OUTPUT` line of a judged payload, by its name — the scoped grants are two lines, so none is read by position. */
  const outputLine = (payload, name) => githubOutputLines(payload).split('\n').find((l) => l.startsWith(`${name}=`)) ?? null;

  // ── the envelope ──────────────────────────────────────────────────────────
  battery('the envelope: five keys, every one required, nothing else admitted');
  {
    t('the fixture is valid', validatePayload(fixturePayload()).ok, true, validatePayload(fixturePayload()).errors.join(' | '));
    t('null is refused', refuses(null, 'must be a JSON object'));
    t('an array is refused', refuses([], 'must be a JSON object'));
    t('a string is refused', refuses('x', 'must be a JSON object'));
    t('an unknown top-level key is refused BY NAME', refuses(fixturePayload({ extra: 1 }), '"extra" is not part of the envelope'));
    t('a missing request_id is refused', refuses((() => { const p = fixturePayload(); delete p.request_id; return p; })(), '"request_id" is required'));
    t('a missing session is refused', refuses((() => { const p = fixturePayload(); delete p.session; return p; })(), '"session" is required'));
    t('a missing actions is refused', refuses((() => { const p = fixturePayload(); delete p.actions; return p; })(), '"actions" is required'));
    t('every refusal reason is reported, not only the first', validatePayload({ extra: 1 }).errors.length >= 5);
  }

  // ── the fields ────────────────────────────────────────────────────────────
  battery('the fields: request_id shape and cap, the one organization, the session id');
  {
    t('an empty request_id is refused', refuses(fixturePayload({ request_id: '' }), 'non-empty'));
    t('a request_id over 64 characters is refused', refuses(fixturePayload({ request_id: 'a'.repeat(65) }), 'over its cap of 64'));
    t('a request_id with a space or slash is refused', refuses(fixturePayload({ request_id: 'a b/c' }), 'must match'));
    t('a repo in another organization is refused', refuses(fixturePayload({ repo: 'someone-else/objectstack' }), 'objectstack-ai/<name>'));
    t('a repo with a path segment is refused', refuses(fixturePayload({ repo: 'objectstack-ai/a/b' }), 'objectstack-ai/<name>'));
    t('…and so is a dot-dot name', refuses(fixturePayload({ repo: 'objectstack-ai/..' }), 'objectstack-ai/<name>'));
    t('a session that is not session_… is refused', refuses(fixturePayload({ session: 'd589e4b7-cc75' }), 'session_'));
    t('another organization repo of the org passes the shape', validatePayload(fixturePayload({ repo: 'objectstack-ai/objectui' })).ok);
  }

  // ── the actions ───────────────────────────────────────────────────────────
  battery('the actions: count, the closed op list, closed keys per op, typed values');
  {
    const one = (action) => fixturePayload({ actions: [action] });
    t('zero actions is refused', refuses(fixturePayload({ actions: [] }), 'at least one'));
    t('twenty-one actions is refused', refuses(fixturePayload({ actions: Array.from({ length: 21 }, () => ({ op: 'comment', issue: 1, body: 'x' })) }), 'over the cap of 20'));
    t('twenty actions is accepted', validatePayload(fixturePayload({ actions: Array.from({ length: 20 }, () => ({ op: 'comment', issue: 1, body: 'x' })) })).ok);
    t('an action that is not an object is refused', refuses(fixturePayload({ actions: ['comment'] }), 'must be an object'));
    t('an op outside the closed list is refused, naming the list', refuses(one({ op: 'merge', pull: 1 }), 'not an op the relay executes'));
    t('⛔ a name every object inherits is no op: each is refused as an unknown op, never read as a row', ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'].map((op) => refuses(one({ op, pull: 1 }), `actions[0].op \"${op}\" is not an op the relay executes`)), [true, true, true, true, true]);
    t('…and a review op does not exist either', refuses(one({ op: 'review', pull: 1 }), 'not an op the relay executes'));
    t('a missing required key is refused', refuses(one({ op: 'comment', issue: 1 }), 'actions[0].body is required'));
    t('an unknown per-action key is refused BY NAME', refuses(one({ op: 'comment', issue: 1, body: 'x', title: 'no' }), 'actions[0].title is not a key `comment` takes'));
    t('a numeric string is refused where an integer is required', refuses(one({ op: 'comment', issue: '17', body: 'x' }), 'positive integer'));
    t('a float is refused too', refuses(one({ op: 'comment', issue: 1.5, body: 'x' }), 'positive integer'));
    t('zero is refused', refuses(one({ op: 'comment', issue: 0, body: 'x' }), 'positive integer'));
    t('a body over 60000 bytes is refused, in bytes', refuses(one({ op: 'comment', issue: 1, body: 'é'.repeat(30_001) }), 'over its cap of 60000'));
    t('a title over 256 bytes is refused', refuses(one({ op: 'issue_create', title: 'x'.repeat(257), body: 'b' }), 'over its cap of 256'));
    t('an empty string is refused', refuses(one({ op: 'comment', issue: 1, body: '' }), 'must not be empty'));
    t('labels must be an array of strings', refuses(one({ op: 'labels_add', issue: 1, labels: 'a,b' }), 'array of strings'));
    t('an empty labels list is refused', refuses(one({ op: 'labels_add', issue: 1, labels: [] }), 'at least one item'));
    t('a label over 50 bytes is refused', refuses(one({ op: 'labels_add', issue: 1, labels: ['x'.repeat(51)] }), 'per-item cap of 50'));
    t('a label named twice is refused', refuses(one({ op: 'labels_add', issue: 1, labels: ['a', 'a'] }), 'twice'));
    t('eleven assignees is refused', refuses(one({ op: 'assign', issue: 1, assignees: Array.from({ length: 11 }, (_, i) => `u${i}`) }), 'over its cap of 10'));
    t('an unknown state is refused', refuses(one({ op: 'issue_patch', issue: 1, state: 'archived' }), 'must be one of "open", "closed"'));
    t('issue_patch with nothing to change is refused', refuses(one({ op: 'issue_patch', issue: 1 }), 'at least one of title, body, state, state_reason, type'));
    t('issue_patch: a type is one of Bug, Feature, Task — alone or beside the other keys', [validatePayload(one({ op: 'issue_patch', issue: 1, type: 'Bug' })).ok, validatePayload(one({ op: 'issue_patch', issue: 1, type: 'Task', state: 'closed', state_reason: 'completed' })).ok, validatePayload(one({ op: 'issue_patch', issue: 1, type: 'Feature', title: 't' })).payload.actions[0]], [true, true, { op: 'issue_patch', issue: 1, title: 't', type: 'Feature' }]);
    t('⛔ …any other type is refused naming the three: another name, another case, empty, a number, an object', ['Epic', 'bug', 'BUG', '', 7, { name: 'Bug' }, null].map((type) => refuses(one({ op: 'issue_patch', issue: 1, type }), 'actions[0].type must be one of "Bug", "Feature", "Task"')), [true, true, true, true, true, true, true]);
    t('⛔ …and no other op takes a type: the key is unknown on a create and on a label write', [refuses(one({ op: 'issue_create', title: 't', body: 'b', type: 'Bug' }), 'type'), refuses(one({ op: 'labels_add', issue: 1, labels: ['a'], type: 'Bug' }), 'type')], [true, true]);
    t('pr_request_reviewers with neither list is refused', refuses(one({ op: 'pr_request_reviewers', pull: 1 }), 'at least one of reviewers, team_reviewers'));
    // pr_update_branch: the sha is judged HERE, before the dispatch — a short one never reaches the platform's 422.
    t('pr_update_branch: a short sha is refused before the dispatch, naming the full shape', refuses(one({ op: 'pr_update_branch', pull: 1, expected_head_sha: SHA.slice(0, 7) }), 'full 40-hex commit sha'));
    t('…and so are an uppercase, a non-hex and a 41-character spelling', [SHA.toUpperCase(), 'g'.repeat(40), `${SHA}0`].map((sha) => refuses(one({ op: 'pr_update_branch', pull: 1, expected_head_sha: sha }), 'full 40-hex commit sha')), [true, true, true]);
    t('…a missing expected_head_sha is refused — required, never defaulted to the current head', refuses(one({ op: 'pr_update_branch', pull: 1 }), 'actions[0].expected_head_sha is required'));
    t('…and the accepted shape is pull plus the full sha and nothing else', [validatePayload(one({ op: 'pr_update_branch', pull: 22002, expected_head_sha: SHA })).ok, refuses(one({ op: 'pr_update_branch', pull: 1, expected_head_sha: SHA, body: 'x' }), 'actions[0].body is not a key `pr_update_branch` takes')], [true, true]);
    // pr_create with assignees: the same typed list `assign` takes, judged HERE — never left to the platform.
    const opened = (assignees) => one({ op: 'pr_create', title: 't', head: 'h', base: 'main', assignees });
    t('pr_create: assignees that is not an array of strings is refused, naming the shape', [refuses(opened('u'), 'actions[0].assignees must be an array of strings'), refuses(opened({ login: 'u' }), 'actions[0].assignees must be an array of strings')], [true, true]);
    t('…and so is one carrying a non-string login, an empty list, a login named twice, or eleven logins', [[1], [], ['u', 'u'], Array.from({ length: 11 }, (_, i) => `u${i}`)].map((assignees) => refuses(opened(assignees), 'actions[0].assignees')), [true, true, true, true]);
    t('…a login over 39 characters is refused per item, at the platform\'s own cap', refuses(opened(['x'.repeat(40)]), 'per-item cap of 39'));
    t('…and the accepted shape is the create plus a list of logins, body optional either way', [validatePayload(opened(['marchtian'])).ok, validatePayload(one({ op: 'pr_create', title: 't', head: 'h', base: 'main', body: 'b', assignees: ['a', 'b'] })).ok], [true, true]);
    // pr_create with labels: the same typed list `labels_add` takes, judged HERE — a dev's `skip-changeset` rides the create.
    const labelled = (labels) => one({ op: 'pr_create', title: 't', head: 'h', base: 'main', labels });
    t('pr_create: labels that is not an array of strings is refused, naming the shape', [refuses(labelled('skip-changeset'), 'actions[0].labels must be an array of strings'), refuses(labelled({ name: 'skip-changeset' }), 'actions[0].labels must be an array of strings')], [true, true]);
    t('…and so is one carrying a non-string name, an empty list, a name named twice, or twenty-one names', [[1], [], ['a', 'a'], Array.from({ length: 21 }, (_, i) => `l${i}`)].map((labels) => refuses(labelled(labels), 'actions[0].labels')), [true, true, true, true]);
    t("…a name over 50 bytes is refused per item, at the platform's own cap", refuses(labelled(['x'.repeat(51)]), 'per-item cap of 50'));
    t('…and the accepted shape is the create plus a list of names, with or without assignees and body', [validatePayload(labelled(['skip-changeset'])).ok, validatePayload(one({ op: 'pr_create', title: 't', head: 'h', base: 'main', body: 'b', assignees: ['a'], labels: ['skip-changeset', 'documentation'] })).ok], [true, true]);
    // Every op's minimal valid shape is accepted — the table and the validator agree.
    const minimal = {
      comment: { issue: 1, body: 'b' },
      comment_edit: { comment_id: 1, body: 'b' },
      labels_add: { issue: 1, labels: ['a'] },
      labels_remove: { issue: 1, labels: ['a'] },
      assign: { issue: 1, assignees: ['u'] },
      unassign: { issue: 1, assignees: ['u'] },
      issue_patch: { issue: 1, state: 'closed', state_reason: 'completed', type: 'Bug' },
      issue_create: { title: 't', body: 'b', labels: ['l'], assignees: ['u'] },
      pr_create: { title: 't', head: 'h', base: 'main', body: 'b', assignees: ['u'], labels: ['l'] },
      pr_request_reviewers: { pull: 1, reviewers: ['u'] },
      pr_update_branch: { pull: 1, expected_head_sha: SHA },
      pr_ready: { pull: 1 },
      pr_draft: { pull: 1 },
      automerge_enable: { pull: 1 },
      automerge_disable: { pull: 1 },
      pr_enqueue_front: { pull: 1, expected_head_sha: SHA }, pr_dequeue: { pull: 1, expected_head_sha: SHA, cause: 'conflict', reason: 'r' },
      mailbox_branch_delete: { pull: 1, branch: 'claude/mailbox-ui-3' },
      transfer: { issue: 1, target_repo: `${TARGET_OWNER}/objectui` },
      sub_issue_add: { issue: 1, sub_issue: 2 },
      sub_issue_remove: { issue: 1, sub_issue: 2 },
      workflow_dispatch: { workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF },
      run_rerun_failed: { run_id: 1 }, version_pr_runs_approve: { pull: 1 },
      advisory_report: { summary: 's', description: 'd' },
      advisory_create: { summary: 's', description: 'd', packages: ['p'] },
      advisory_collaborators_add: { ghsa_id: GHSA, collaborators: ['u'] },
      advisory_versions: { ghsa_id: GHSA, versions: [VERSION] },
      advisory_state: { ghsa_id: GHSA, advisory_state: 'draft' },
      advisory_read: { ghsa_id: GHSA, public_key: READER.spki },
      advisory_list: { public_key: READER.spki },
      dependabot_list: { public_key: READER.spki },
      advisory_note: { ghsa_id: GHSA, sealed_note: NOTE_SEALED },
      advisory_rewrite: { ghsa_id: GHSA, sealed_note: REWRITE_SEALED },
      advisory_severity: { ghsa_id: GHSA, severity: 'high' },
    };
    t('every op in the table has a minimal shape this validator accepts', OP_NAMES.filter((op) => !validatePayload(one({ op, ...minimal[op] })).ok), []);
    t('…and the minimal-shape ledger names every op, no more and no less', Object.keys(minimal).sort(), [...OP_NAMES].sort());
  }

  // ── the platform ceilings ─────────────────────────────────────────────────
  battery('the platform ceilings: ten top-level properties and under 64KB, pinned with their source');
  {
    t('the top-level cap is the platform\'s ten', CLIENT_PAYLOAD_MAX_TOP_LEVEL, 10);
    t('the byte cap is the platform\'s 64KB', CLIENT_PAYLOAD_MAX_BYTES, 65536);
    t('the event_type cap is the platform\'s 100 characters, and ours is under it', [EVENT_TYPE_MAX_CHARS, RELAY_EVENT_TYPE.length <= EVENT_TYPE_MAX_CHARS], [100, true]);
    const opsSource = readFileSync(new URL('./ops.mjs', import.meta.url), 'utf8');
    t('the source of the ceilings is cited beside them', opsSource.includes('create-a-repository-dispatch-event') && opsSource.includes('rest-api-description'));
    // Two 60000-byte bodies fit one action's cap each and exceed the platform's payload cap together.
    const big = fixturePayload({ actions: [{ op: 'comment', issue: 1, body: 'x'.repeat(60_000) }, { op: 'comment', issue: 1, body: 'x'.repeat(60_000) }] });
    t('a payload at or over 64KB is refused with the split prescription', refuses(big, 'split the actions'));
    t('…while one 60000-byte body is accepted', validatePayload(fixturePayload({ actions: [{ op: 'comment', issue: 1, body: 'x'.repeat(60_000) }] })).ok);
  }

  // ── refused by construction ───────────────────────────────────────────────
  battery('refused by construction: no row reaches a merge, a review, a ref, contents, a workflow, a release or an org endpoint');
  {
    const sample = {
      issue: 7, pull: 7, comment_id: 7, body: 'b', title: 't', head: 'h', base: 'main', branch: 'claude/mailbox-ui-3', labels: ['a b'], assignees: ['u'], reviewers: ['u'], team_reviewers: ['t'], state: 'closed', state_reason: 'completed', expected_head_sha: SHA, target_repo: `${TARGET_OWNER}/objectui`,
      workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF, run_id: 7, sub_issue: 8, ghsa_id: GHSA, collaborators: ['u'],
      summary: 's', description: 'd', severity: 'low', cwe_ids: ['CWE-79'], advisory_state: 'closed', packages: ['p'], versions: [VERSION], public_key: READER.spki,
    };
    const everyRequest = OP_NAMES.flatMap((op) => {
      const spec = OPS[op];
      const a = { op };
      for (const k of [...spec.required, ...spec.optional]) a[k] = sample[k];
      return [
        ...spec.requests(a, 'objectstack-ai/objectstack').map((r) => ({ op, ...r })),
      ];
    });
    t('every op produces at least one request', everyRequest.length >= OP_NAMES.length);
    t("⛔ no row carries a follow-up: `governedReview` is on no row of the table — pr_ready and pr_create included (the ops.mjs header, \"`pr_ready` requests nobody\") — so every request the relay can send is one a row spells, and a person is asked only by the seat's own pr_request_reviewers", OP_NAMES.filter((op) => 'governedReview' in OPS[op]), []);
    t('…pr_ready is ONE request, its mutation, and pr_create with no legs is ONE, the create: the flip and the draft open ask nobody', [OPS.pr_ready.requests({ op: 'pr_ready', pull: 7 }, 'o/r').map((r) => [r.verb, r.path]), OPS.pr_create.requests({ op: 'pr_create', title: 't', head: 'h', base: 'b' }, 'o/r').length], [[['POST', '/graphql']], 1]);
    t('⛔ no request path reaches a refused family', everyRequest.filter((r) => REFUSED_PATH_FAMILIES.some((re) => re.test(r.path))).map((r) => `${r.op} ${r.path}`), []);
    t("⛔ the ONE request any row sends under /git/ is mailbox_branch_delete's DELETE of one claude/mailbox-* ref — no create, no move, no other ref", everyRequest.filter((r) => r.path.includes('/git/')).map((r) => [r.op, r.verb, r.path]), [['mailbox_branch_delete', 'DELETE', `/repos/${TARGET_OWNER}/objectstack/git/refs/heads/claude/mailbox-ui-3`]]);
    const gitTails = ['refs', 'refs/heads/main', 'refs/heads/claude/project-thread-x', 'refs/heads/mailbox/os-zhuang/triage-1', 'refs/heads/claude/mailbox-ui-3/x', 'refs/heads/claude/mailbox-', 'refs/heads/claude/mailbox-UI-3', 'refs/heads/claude/mailbox-a..b', 'refs/tags/claude/mailbox-ui-3', 'ref/heads/claude/mailbox-ui-3', 'matching-refs/heads/claude', 'trees', 'blobs', 'commits', 'tags'];
    t('positive control: every other /git/ path — a ref create, another or a nested ref, a tag, a tree, blob or commit — and /contents/ are still caught, while the one mailbox ref is caught by none', [gitTails.filter((tail) => !REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/o/r/git/${tail}`))), REFUSED_PATH_FAMILIES.some((re) => re.test('/repos/o/r/contents/a')), REFUSED_PATH_FAMILIES.filter((re) => re.test('/repos/o/r/git/refs/heads/claude/mailbox-ui-3')).length], [[], true, 0]);
    t('⛔ the table\'s one PUT is pr_update_branch\'s update-branch, an action endpoint — no PUT reaches /labels or /assignees, the whole-set replaces', [everyRequest.filter((r) => r.verb === 'PUT').map((r) => `${r.op} ${r.path}`), everyRequest.some((r) => r.verb === 'PUT' && /\/(labels|assignees)$/.test(r.path))], [[`pr_update_branch /repos/${TARGET_OWNER}/objectstack/pulls/7/update-branch`], false]);
    t("every verb is one of POST, PATCH, PUT, DELETE — but advisory_read's GET of one advisory, advisory_list's GET of the collection and dependabot_list's GET of the open Dependabot alerts, the three GETs any row sends, which write nothing", [everyRequest.filter((r) => r.verb !== 'GET').every((r) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(r.verb)), everyRequest.filter((r) => r.verb === 'GET').map((r) => `${r.op} ${r.path}`)], [true, [`advisory_read /repos/${TARGET_OWNER}/objectstack/security-advisories/${GHSA}`, `advisory_list /repos/${TARGET_OWNER}/objectstack/security-advisories`, `dependabot_list /repos/${TARGET_OWNER}/objectstack/dependabot/alerts`]]);
    t('pr_update_branch spends pull-requests — where GitHub\'s ledger lists update-branch, server-to-server, no additional permission — and carries the sha in its body', [OPS.pr_update_branch.permission, OPS.pr_update_branch.requests({ op: 'pr_update_branch', pull: 7, expected_head_sha: SHA }, 'o/r')[0].body], ['pull-requests', { expected_head_sha: SHA }]);
    t('every GraphQL descriptor names an allowed mutation and its query spells that name', everyRequest.filter((r) => r.graphql).every((r) => ALLOWED_MUTATIONS.includes(r.graphql.mutation) && r.graphql.query.includes(r.graphql.mutation)));
    t('pr_create forces draft: true whatever the action said', OPS.pr_create.requests({ op: 'pr_create', title: 't', head: 'h', base: 'b' }, 'o/r')[0].body.draft, true);
    // The legs that read an earlier answer — pr_create's assignees and labels (the ops.mjs header): pinned to those two descriptors.
    const legs = everyRequest.filter((r) => r.fromAnswer !== undefined);
    t("⛔ exactly TWO descriptors read an earlier answer — pr_create's assignees leg, then its labels leg: a POST to the created pull's issue-assignees path and one to its issue-labels path, each at the placeholder the executor fills from the create's number, each carrying what its answer must list", legs.map((r) => [r.op, r.verb, r.path, r.fromAnswer, r.body, r.assigned ?? null, r.labelled ?? null]), [['pr_create', 'POST', `/repos/${TARGET_OWNER}/objectstack/issues/${answerPlaceholder('number')}/assignees`, 'number', { assignees: ['u'] }, ['u'], null], ['pr_create', 'POST', `/repos/${TARGET_OWNER}/objectstack/issues/${answerPlaceholder('number')}/labels`, 'number', { labels: ['a b'] }, null, ['a b']]]);
    t('…and neither is the FIRST request of its action — the answer they read exists before either is sent', OP_NAMES.filter((op) => { const a = { op }; for (const k of [...OPS[op].required, ...OPS[op].optional]) a[k] = sample[k]; return OPS[op].requests(a, 'o/r')[0].fromAnswer !== undefined; }), []);
    t('…every such leg is a POST to the one additive issue endpoint for its list — never a PATCH or PUT, the whole-set replaces', legs.map((r) => [r.verb, /\/(assignees|labels)$/.test(r.path)]), [['POST', true], ['POST', true]]);
    t('…their placeholder is the one spelling the executor fills, spelled once, and no path without fromAnswer carries a brace — but version_pr_runs_approve\'s run slot, the same spelling, which the executor fills once per run it fenced (version-pr-runs.mjs)', [answerPlaceholder('number'), answerPlaceholder('run_id') === VERSION_PR_RUNS_RUN_SLOT, everyRequest.filter((r) => r.fromAnswer === undefined && /[{}]/.test(r.path) && !(r.versionPrRuns && r.path.split(VERSION_PR_RUNS_RUN_SLOT).length === 2 && !/[{}]/.test(r.path.replace(VERSION_PR_RUNS_RUN_SLOT, '')))).map((r) => `${r.op} ${r.path}`)], ['{number}', true, []]);
    t('every grant a row ALSO spends is a literal mint input of PERMISSIONS, never a stroke-scoped one — so the mint widens nothing for it; pr_create\'s issues write (its assignees and labels legs), automerge_enable\'s workflows write, pr_enqueue_front\'s contents and workflows write (the two literal grants an enqueue spends) and pr_dequeue\'s contents, issues and pull-requests write (the auto-merge rows\' grant, and two for its ONE audit comment on a pull) are the four such rows — pr_ready spends pull-requests alone since it requests nobody', [OP_NAMES.flatMap((op) => OPS[op].alsoSpends ?? []).every((name) => name in PERMISSIONS && !STROKE_SCOPED_PERMISSIONS.includes(name)), OP_NAMES.filter((op) => OPS[op].alsoSpends).map((op) => [op, [...OPS[op].alsoSpends]])], [true, [['pr_create', ['issues']], ['automerge_enable', ['workflows']], ['pr_enqueue_front', ['contents', 'workflows']], ['pr_dequeue', ['contents', 'issues', 'pull-requests']]]]);
    t('pr_create without assignees or labels is the one create request it always was — no later leg', OPS.pr_create.requests({ op: 'pr_create', title: 't', head: 'h', base: 'b' }, 'o/r').length, 1);
    t('…with labels alone, the create then the labels leg; with assignees alone, the create then the assignees leg', [OPS.pr_create.requests({ op: 'pr_create', title: 't', head: 'h', base: 'b', labels: ['skip-changeset'] }, 'o/r').map((r) => r.labelled ?? r.assigned ?? 'create'), OPS.pr_create.requests({ op: 'pr_create', title: 't', head: 'h', base: 'b', assignees: ['u'] }, 'o/r').map((r) => r.labelled ?? r.assigned ?? 'create')], [['create', ['skip-changeset']], ['create', ['u']]]);
    t('labels_remove is one directed DELETE per name, URL-encoded, idempotent on 404', OPS.labels_remove.requests({ op: 'labels_remove', issue: 1, labels: ['a b', 'c'] }, 'o/r').map((r) => [r.verb, r.path, r.idempotent404]), [['DELETE', '/repos/o/r/issues/1/labels/a%20b', true], ['DELETE', '/repos/o/r/issues/1/labels/c', true]]);
    t('every op names a permission the token is narrowed to', OP_NAMES.every((op) => OPS[op].permission in PERMISSIONS));
    // The permission map, pinned entry by entry: the auto-merge mutations need `contents: write` on the
    // App token (measured live: without it, "Resource not accessible by integration"), and beside them only
    // mailbox_branch_delete's one ref DELETE spends it (comment 6674408912) — no file write. `workflows: write`
    // is the maintainer's ruling (comment 6104822731): a literal grant on every stroke, spent by the
    // `automerge_enable` row alone (`alsoSpends`) when the pull it arms changes a workflow file.
    t('the map is exactly issues/pull-requests/contents/workflows/actions/repository-advisories/merge-queues write and metadata and vulnerability-alerts read', PERMISSIONS, { issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', actions: 'write', 'repository-advisories': 'write', 'merge-queues': 'write', 'vulnerability-alerts': 'read' });
    t('workflows is spent by the two enqueuing rows alone, automerge_enable and pr_enqueue_front, as alsoSpends, and is no row\'s permission', [OP_NAMES.filter((op) => (OPS[op].alsoSpends ?? []).includes('workflows')), OP_NAMES.filter((op) => OPS[op].permission === 'workflows')], [['automerge_enable', 'pr_enqueue_front'], []]);
    t('nothing wider: every PERMISSIONS key but metadata (the sender gate\'s read) is spent by some row as its permission or an alsoSpends, and the two sets are exactly actions/contents/issues/merge-queues/pull-requests/repository-advisories/vulnerability-alerts/workflows', [Object.keys(PERMISSIONS).filter((name) => name !== 'metadata').sort(), [...new Set(OP_NAMES.flatMap((op) => [OPS[op].permission, ...(OPS[op].alsoSpends ?? [])]))].sort()], [['actions', 'contents', 'issues', 'merge-queues', 'pull-requests', 'repository-advisories', 'vulnerability-alerts', 'workflows'], ['actions', 'contents', 'issues', 'merge-queues', 'pull-requests', 'repository-advisories', 'vulnerability-alerts', 'workflows']]);
    t('the two auto-merge rows spend contents', [OPS.automerge_enable.permission, OPS.automerge_disable.permission], ['contents', 'contents']);
    t('⛔ …and beside them mailbox_branch_delete alone: contents reaches the two auto-merge mutations and one ref DELETE', OP_NAMES.filter((op) => OPS[op].permission === 'contents').sort(), ['automerge_disable', 'automerge_enable', 'mailbox_branch_delete']);
    t('every row spending contents is a GraphQL auto-merge mutation but mailbox_branch_delete, whose one REST request is a DELETE of a head ref', OP_NAMES.filter((op) => OPS[op].permission === 'contents').map((op) => OPS[op].requests({ op, pull: 1, branch: 'claude/mailbox-x' }, 'o/r').map((r) => (r.graphql ? /PullRequestAutoMerge$/.test(r.graphql.mutation) : `${r.verb} ${r.path}`))), [[true], [true], ['DELETE /repos/o/r/git/refs/heads/claude/mailbox-x']]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    t('the relay files the table declares are on disk, repo-relative, and this file is one of them', [RELAY_FILES.filter((f) => !existsSync(resolve(repoRoot, f))), RELAY_FILES.includes('scripts/pm/fleet-write/validate.mjs')], [[], true]);
    // The workflow's mint step declares the SAME map: every grant outside `STROKE_SCOPED_PERMISSIONS` as a literal
    // `permission-<name>: <level>` input, and every stroke-scoped grant as an input reading the validator's
    // `permission_<name>` output — both read from the file on disk, so a grant added on one side without the
    // other, or a scoped grant spelled as a literal (minted for every stroke), reds here.
    const workflowPath = resolve(repoRoot, '.github/workflows/fleet-write.yml');
    const workflowText = existsSync(workflowPath) ? readFileSync(workflowPath, 'utf8') : '';
    const declared = existsSync(workflowPath) ? Object.fromEntries([...workflowText.matchAll(/^\s+permission-([a-z-]+):\s*(read|write)\s*$/gm)].map((m) => [m[1], m[2]])) : null;
    const literal = Object.fromEntries(Object.entries(PERMISSIONS).filter(([name]) => !STROKE_SCOPED_PERMISSIONS.includes(name)));
    t('the workflow mint step declares exactly the non-scoped grants of PERMISSIONS as literal permission-* inputs', declared, literal);
    const scopedInputs = [...workflowText.matchAll(/^\s+permission-([a-z-]+):\s*\$\{\{\s*steps\.validate\.outputs\.permission_([a-z_]+)\s*\}\}\s*$/gm)].map((m) => [m[1], m[2]]);
    t('…and each stroke-scoped grant as an input reading the validator\'s permission_<name> output, and nothing else that way', scopedInputs, STROKE_SCOPED_PERMISSIONS.map((name) => [name, name.replace(/-/g, '_')]));
  }

  // ── the mailbox_branch_delete row ─────────────────────────────────────────
  battery("the mailbox_branch_delete row: pull and a claude/mailbox-* branch and nothing else, any other name refused before the dispatch and never echoed; ONE bodiless DELETE of that one ref, carrying the pull and the branch to the executor's fences; contents write, a literal grant, so the mint widens nothing; and it rides the close stroke");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const drop = (branch, extra = {}) => fixturePayload({ actions: [{ op: 'mailbox_branch_delete', pull: 30141, branch, ...extra }] });
    t('the shape is claude/mailbox- and a lower-case slug, and the label is pm:mailbox', [MAILBOX_BRANCH_SHAPE.source, MAILBOX_LABEL], ['^claude\\/mailbox-[a-z0-9]+(?:[._-][a-z0-9]+)*$', 'pm:mailbox']);
    t('a claude/mailbox-* branch is accepted — a seat slug with a dot among them', [validatePayload(drop('claude/mailbox-ui-3')).ok, validatePayload(drop('claude/mailbox-repo-www.objectos.ai-2')).ok], [true, true]);
    const outside = ['claude/project-thread-mvsts5', 'mailbox/os-zhuang/triage-1', 'claude/mailbox-', 'claude/mailbox-UI-3', 'claude/mailbox-ui/3', 'claude/mailbox-a..b', 'claude/mailbox-ui-3/', 'claude/mailbox-ui-3.', ' claude/mailbox-ui-3', 'main', 'refs/heads/claude/mailbox-ui-3', 'claude/mailbox-x/../../contents/a'];
    t("⛔ every other name is refused before the dispatch, naming the shape and never echoing the value: another thread's branch, a local seat's mailbox/ branch, an empty slug, upper case, a slash, a dot pair, a trailing slash or dot, a space, main, a qualified ref, a path escape", outside.filter((b) => validatePayload(drop(b)).errors?.join() !== `actions[0].branch must be ${FIELDS.branch.what}, got a string of ${b.length} character(s) that is not one — not echoed`), []);
    t('closed keys: pull and branch both required, a non-integer pull and any other key refused', [refuses(fixturePayload({ actions: [{ op: 'mailbox_branch_delete', branch: 'claude/mailbox-ui-3' }] }), 'pull'), refuses(fixturePayload({ actions: [{ op: 'mailbox_branch_delete', pull: 1 }] }), 'branch'), refuses(drop('claude/mailbox-ui-3', { pull: '1' }), 'positive integer'), refuses(drop('claude/mailbox-ui-3', { sha: SHA }), 'actions[0].sha is not a key `mailbox_branch_delete` takes')], [true, true, true, true]);
    const req = OPS.mailbox_branch_delete.requests({ op: 'mailbox_branch_delete', pull: 30141, branch: 'claude/mailbox-ui-3' }, REPO);
    t("ONE DELETE of that one ref, no body, carrying the pull and the branch to the executor's fences — and no refused family reaches it", [req.length, req[0].verb, req[0].path, 'body' in req[0], req[0].mailboxBranch, REFUSED_PATH_FAMILIES.filter((re) => re.test(req[0].path)).length], [1, 'DELETE', `/repos/${REPO}/git/refs/heads/claude/mailbox-ui-3`, false, { pull: 30141, branch: 'claude/mailbox-ui-3' }, 0]);
    const close = validatePayload(fixturePayload({ actions: [{ op: 'comment', issue: 30141, body: 'b' }, { op: 'issue_patch', issue: 30141, state: 'closed' }, { op: 'mailbox_branch_delete', pull: 30141, branch: 'claude/mailbox-ui-3' }] }));
    t('contents write, a literal grant, no alsoSpends, not alone: the close stroke — comment, close, delete — is accepted and its token is the five literal grants, nothing stroke-scoped', [OPS.mailbox_branch_delete.permission, STROKE_SCOPED_PERMISSIONS.includes('contents'), OPS.mailbox_branch_delete.alsoSpends ?? null, OPS.mailbox_branch_delete.alone ?? false, close.ok, close.ok ? tokenPermissionsOf(close.payload) : null, close.ok ? outputLine(close.payload, 'permission_actions') : null], ['contents', false, null, false, true, { issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read' }, 'permission_actions=']);
  }

  // ── the normalised payload ────────────────────────────────────────────────
  battery('the normalised payload: only judged keys travel');
  {
    const v = validatePayload(fixturePayload({ actions: [{ op: 'issue_patch', issue: 3, state: 'closed' }] }));
    t('the normalised action carries op and the judged keys only', v.payload.actions[0], { op: 'issue_patch', issue: 3, state: 'closed' });
    t('the envelope order is fixed — the optional declared limit last, present only when sent', [Object.keys(v.payload), Object.keys(validatePayload({ ...fixturePayload(), dead_letter_ms: 360_000 }).payload)], [PAYLOAD_KEYS.filter((k) => k !== 'dead_letter_ms'), [...PAYLOAD_KEYS]]);
    const p = fixturePayload({ actions: [{ op: 'labels_add', issue: 1, labels: ['a'] }] });
    const out = validatePayload(p).payload;
    out.actions[0].labels.push('b');
    t('the normalised copy shares no array with the input', p.actions[0].labels, ['a']);
  }

  // ── the CLI ───────────────────────────────────────────────────────────────
  battery('the CLI: a file, the event file, GitHub outputs, and the exit ladder');
  {
    const good = JSON.stringify(fixturePayload());
    const files = { 'good.json': good, 'bad.json': JSON.stringify(fixturePayload({ repo: 'x/y' })), 'notjson.json': '{' };
    const read = (p) => {
      if (!(p in files)) throw new Error('ENOENT');
      return files[p];
    };
    const drive = async (argv, env = {}) => {
      const out = [];
      const err = [];
      const appended = [];
      // The runner's clock 15 s after the fixture's stamp: a fresh run (the dead-letter has its own battery).
      const code = await main(argv, { env, read, stdout: (l) => out.push(l), stderr: (l) => err.push(l), append: (file, text) => appended.push({ file, text }), now: () => Date.parse(fixturePayload().dispatched_at) + 15_000 });
      return { code, out: out.join('\n'), err: err.join('\n'), appended };
    };
    t('no source is usage', (await drive([])).code, EXIT_REFUSED);
    t('an unknown flag is usage, never ignored', (await drive(['--file', 'good.json', '--verbose'])).code, EXIT_REFUSED);
    const ok = await drive(['--file', 'good.json']);
    t('a valid file is exit 0 and the OK line names request, target, session and the ops', [ok.code, ok.out.includes('fw-20260922T090000Z-abc123') && ok.out.includes('objectstack-ai/objectstack') && ok.out.includes('comment')], [EXIT_OK, true]);
    const bad = await drive(['--file', 'bad.json'], { GITHUB_STEP_SUMMARY: '/summary.md' });
    t('a refused file is exit 2, the reasons on stderr, and the step summary says zero writes', [bad.code, bad.err.includes('REFUSED'), bad.appended[0]?.file, bad.appended[0]?.text.includes('zero writes')], [EXIT_REFUSED, true, '/summary.md', true]);
    t('an unreadable file is exit 3, NOT MEASURED', (await drive(['--file', 'missing.json'])).code, EXIT_PREREQUISITE);
    t('a file that is not JSON is exit 3', (await drive(['--file', 'notjson.json'])).code, EXIT_PREREQUISITE);
    // The runner's event file: the payload is its client_payload, never a step's env (header).
    files['event.json'] = JSON.stringify({ action: 'fleet-write', client_payload: fixturePayload(), sender: { login: 'os-dev-a' } });
    files['event-no-payload.json'] = JSON.stringify({ action: 'fleet-write' });
    files['event-list.json'] = JSON.stringify({ client_payload: [] });
    const absent = await drive(['--from-event'], {});
    t('--from-event with GITHUB_EVENT_PATH absent is exit 3 naming the variable', [absent.code, absent.err.includes(EVENT_PATH_ENV)], [EXIT_PREREQUISITE, true]);
    const unfit = [];
    for (const f of ['missing.json', 'notjson.json', 'event-no-payload.json', 'event-list.json']) unfit.push((await drive(['--from-event'], { [EVENT_PATH_ENV]: f })).code);
    t('--from-event on an unreadable event file, one that is not JSON, one with no client_payload and one whose client_payload is not an object: each exit 3', unfit, [EXIT_PREREQUISITE, EXIT_PREREQUISITE, EXIT_PREREQUISITE, EXIT_PREREQUISITE]);
    const env = await drive(['--from-event', '--github-output'], { [EVENT_PATH_ENV]: 'event.json', GITHUB_OUTPUT: '/out.txt' });
    t('--from-event --github-output judges the event file\'s client_payload and writes repositories, request_id, action_count, session and an EMPTY permission_actions, permission_repository_advisories, permission_merge_queues, permission_vulnerability_alerts and advisory_note to $GITHUB_OUTPUT for a comment', [env.code, env.appended[0]?.file, env.appended[0]?.text], [EXIT_OK, '/out.txt', 'repositories=objectstack\nrequest_id=fw-20260922T090000Z-abc123\naction_count=1\nsession=session_01ABCDEFGHJKMNPQRSTVWXYZ\npermission_actions=\npermission_repository_advisories=\npermission_merge_queues=\npermission_vulnerability_alerts=\nadvisory_note=\n']);
    t('--github-output without GITHUB_OUTPUT is exit 3', (await drive(['--from-event', '--github-output'], { [EVENT_PATH_ENV]: 'event.json' })).code, EXIT_PREREQUISITE);
    t('⛔ --from-env, the old route through a step\'s logged env, is gone: an unknown flag, usage, nothing judged', [(await drive(['--from-env'], { FLEET_WRITE_PAYLOAD: good })).code, KNOWN_FLAGS.includes('--from-env')], [EXIT_REFUSED, false]);
    t('--json prints the normalised payload as one line after the OK line', JSON.parse((await drive(['--file', 'good.json', '--json'])).out.split('\n')[1]).request_id, 'fw-20260922T090000Z-abc123');
  }

  // ── the transfer row ──────────────────────────────────────────────────────
  battery('the transfer row: an issue never a pull, a target from the governed roster never the source, a stroke of its own to one target, labels never created');
  {
    const UI = `${TARGET_OWNER}/objectui`;
    const move = (issue, target = UI) => ({ op: 'transfer', issue, target_repo: target });
    const spec = OPS.transfer;
    t('the transfer row: issue and target_repo required, nothing optional, spending issues, reaching a second repository through target_repo', [spec.required, spec.optional, spec.permission, spec.secondRepo], [['issue', 'target_repo'], [], 'issues', 'target_repo']);
    const req = spec.requests(move(7), 'objectstack-ai/objectstack');
    t('…and its one request is the transferIssue mutation, carrying the issue and the target the executor resolves to node ids', [req.length, req[0].verb, req[0].path, req[0].graphql.mutation, req[0].graphql.issue, req[0].graphql.target_repo], [1, 'POST', '/graphql', 'transferIssue', 7, UI]);
    t('the query takes both node ids as variables and asks for the new number, url and repository', ['$issueId: ID!', '$repositoryId: ID!', 'issueId: $issueId', 'repositoryId: $repositoryId', 'number url repository { nameWithOwner }'].every((needle) => req[0].graphql.query.includes(needle)));
    t('⛔ the mutation never sets createLabelsIfMissing — a label the target lacks is dropped, never created there', req[0].graphql.query.includes('createLabelsIfMissing'), false);
    t('the target roster IS the governed-repository roster — reused, never a second list', [...TRANSFER_TARGETS], GOVERNED_REPOS.map((r) => r.slug));
    t('…every entry of which is in the one organization', TRANSFER_TARGETS.every((r) => TARGET_REPO_SHAPE.test(r)) && TRANSFER_TARGETS.length >= 2);
    t('a target outside the roster is refused, naming the roster', refuses(fixturePayload({ actions: [move(7, `${TARGET_OWNER}/not-a-fleet-repo`)] }), `actions[0].target_repo must be one of "${TRANSFER_TARGETS[0]}"`));
    t('…and so is one in another organization', refuses(fixturePayload({ actions: [move(7, 'someone-else/objectui')] }), 'target_repo must be one of'));
    t('the source itself is refused as a target', refuses(fixturePayload({ actions: [move(7, `${TARGET_OWNER}/objectstack`)] }), 'the stroke\'s own repository'));
    const pull = validatePayload(fixturePayload({ actions: [{ op: 'transfer', pull: 7, target_repo: UI }] }));
    t('⛔ a pull is refused: transfer takes no pull key, and its issue is required', [pull.ok, pull.errors.some((e) => e.includes('actions[0].pull is not a key `transfer` takes')), pull.errors.some((e) => e.includes('actions[0].issue is required'))], [false, true, true]);
    t('a transfer beside any other op is refused — the stroke carries transfers alone', refuses(fixturePayload({ actions: [move(7), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `transfer`'));
    t('two targets in one stroke are refused, as is one card named twice; four cards to one target (the consumer\'s shape) pass', [
      refuses(fixturePayload({ actions: [move(7), move(8, `${TARGET_OWNER}/cloud`)] }), 'one stroke reaches ONE second repository'),
      refuses(fixturePayload({ actions: [move(7), move(7)] }), 'named twice'),
      validatePayload(fixturePayload({ actions: [move(1), move(2), move(3), move(4)] })).ok,
    ], [true, true, true]);
  }

  // ── the token scope ───────────────────────────────────────────────────────
  battery('the token scope: ONE repository for every op but transfer, source + target for a transfer stroke, and the workflow mints from that list');
  {
    const one = (action) => fixturePayload({ actions: [action] });
    const minimal = {
      comment: { issue: 1, body: 'b' }, comment_edit: { comment_id: 1, body: 'b' }, labels_add: { issue: 1, labels: ['a'] }, labels_remove: { issue: 1, labels: ['a'] },
      assign: { issue: 1, assignees: ['u'] }, unassign: { issue: 1, assignees: ['u'] }, issue_patch: { issue: 1, state: 'closed' }, issue_create: { title: 't', body: 'b' },
      pr_create: { title: 't', head: 'h', base: 'main' }, pr_request_reviewers: { pull: 1, reviewers: ['u'] }, pr_update_branch: { pull: 1, expected_head_sha: SHA }, pr_ready: { pull: 1 }, pr_draft: { pull: 1 },
      automerge_enable: { pull: 1 }, automerge_disable: { pull: 1 }, pr_enqueue_front: { pull: 1, expected_head_sha: SHA }, pr_dequeue: { pull: 1, expected_head_sha: SHA, cause: 'conflict', reason: 'r' }, mailbox_branch_delete: { pull: 1, branch: 'claude/mailbox-ui-3' }, workflow_dispatch: { workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF },
      run_rerun_failed: { run_id: 1 }, version_pr_runs_approve: { pull: 1 }, sub_issue_add: { issue: 1, sub_issue: 2 }, sub_issue_remove: { issue: 1, sub_issue: 2 },
      advisory_report: { summary: 's', description: 'd' }, advisory_create: { summary: 's', description: 'd', packages: ['p'] }, advisory_collaborators_add: { ghsa_id: GHSA, collaborators: ['u'] }, advisory_versions: { ghsa_id: GHSA, versions: [VERSION] }, advisory_state: { ghsa_id: GHSA, advisory_state: 'draft' },
      advisory_read: { ghsa_id: GHSA, public_key: READER.spki },
      advisory_list: { public_key: READER.spki },
      dependabot_list: { public_key: READER.spki },
      advisory_note: { ghsa_id: GHSA, sealed_note: NOTE_SEALED },
      advisory_rewrite: { ghsa_id: GHSA, sealed_note: REWRITE_SEALED },
      advisory_severity: { ghsa_id: GHSA, severity: 'high' },
    };
    const narrow = OP_NAMES.filter((op) => !OPS[op].secondRepo);
    t('transfer is the ONLY row that reaches a second repository', OP_NAMES.filter((op) => OPS[op].secondRepo), ['transfer']);
    t('…and every other op is exercised here, no more and no less', Object.keys(minimal).sort(), [...narrow].sort());
    t('⛔ every other op\'s stroke mints for exactly ONE repository — the payload\'s own', narrow.map((op) => tokenRepositoriesOf(validatePayload(one({ op, ...minimal[op] })).payload)).filter((list) => list.length !== 1 || list[0] !== `${TARGET_OWNER}/objectstack`), []);
    t('…and so does a mixed stroke of them all (but the one row that travels alone)', tokenRepositoriesOf(validatePayload(fixturePayload({ actions: narrow.filter((op) => !OPS[op].alone).map((op) => ({ op, ...minimal[op] })) })).payload), [`${TARGET_OWNER}/objectstack`]);
    const moves = validatePayload(fixturePayload({ actions: [{ op: 'transfer', issue: 1, target_repo: `${TARGET_OWNER}/objectui` }, { op: 'transfer', issue: 2, target_repo: `${TARGET_OWNER}/objectui` }] })).payload;
    t('a transfer stroke mints for its source and its one target — two, never more', tokenRepositoriesOf(moves), [`${TARGET_OWNER}/objectstack`, `${TARGET_OWNER}/objectui`]);
    t('the GitHub output spells that list as names: one for a comment, two for a transfer', [githubOutputLines(fixturePayload()).split('\n')[0], githubOutputLines(moves).split('\n')[0]], ['repositories=objectstack', 'repositories=objectstack,objectui']);
    const workflow = readFileSync(resolve(SELF_PATH, '../../../..', '.github/workflows/fleet-write.yml'), 'utf8');
    const repoInputs = [...workflow.matchAll(/^\s+repositories:\s*(.*?)\s*$/gm)].map((m) => m[1]);
    t('the workflow\'s mint reads that list — the validate step\'s output, never the payload — and nothing else names one', repoInputs, ['${{ steps.validate.outputs.repositories }}']);
    t('…under the one organization, as owner', /^\s+owner:\s*objectstack-ai\s*$/m.test(workflow) && TARGET_OWNER === 'objectstack-ai');
  }

  // ── the workflow_dispatch row ─────────────────────────────────────────────
  battery('the workflow_dispatch row: a closed allowlist of files matched whole, each with its closed inputs, ref main alone, a stroke of exactly that one action, actions write minted for that stroke alone, and the dispatch call and the failed-jobs re-run the ONLY actions paths any row reaches');
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const FILE = WORKFLOW_DISPATCH_ALLOWLIST[0];
    const start = (extra = {}) => ({ op: 'workflow_dispatch', workflow: FILE, ref: WORKFLOW_DISPATCH_REF, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const spec = OPS.workflow_dispatch;
    t('the row: workflow and ref required, inputs the one optional key and judged against the per-repository closed table, spending actions, travelling alone, reaching no second repository', [spec.required, spec.optional, spec.closedInputs === WORKFLOW_DISPATCH_BY_REPO, spec.permission, spec.alone, spec.secondRepo ?? null], [['workflow', 'ref'], ['inputs'], true, 'actions', true, null]);
    t('this repository\'s entry is exactly the shard-timings refresh and the release workflow, the allowlist (the field enum) every file any repository lists, and the ref is exactly main', [Object.keys(WORKFLOW_DISPATCH_INPUTS), [...WORKFLOW_DISPATCH_ALLOWLIST], WORKFLOW_DISPATCH_REF, FIELDS.workflow.values, FIELDS.ref.values], [['shard-timings-refresh.yml', 'release.yml'], ['shard-timings-refresh.yml', 'release.yml', 'deploy-staging.yml', 'test.yml'], 'main', ['shard-timings-refresh.yml', 'release.yml', 'deploy-staging.yml', 'test.yml'], ['main']]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const onDisk = Object.keys(WORKFLOW_DISPATCH_INPUTS).map((f) => {
      const p = resolve(repoRoot, '.github/workflows', f);
      return [f, existsSync(p) && /^\s*workflow_dispatch:/m.test(readFileSync(p, 'utf8')), /^[A-Za-z0-9._-]+\.ya?ml$/.test(f)];
    });
    t('every entry this repository lists is a bare file name of a workflow on disk under .github/workflows/ that declares a workflow_dispatch trigger', onDisk, Object.keys(WORKFLOW_DISPATCH_INPUTS).map((f) => [f, true, true]));
    const req = spec.requests(start(), REPO);
    t('its one request is POST /repos/{repo}/actions/workflows/{file}/dispatches with the body { ref: main } and NO inputs for a file whose entry is null', [WORKFLOW_DISPATCH_INPUTS[FILE], req.length, req[0].verb, req[0].path, req[0].body, 'inputs' in req[0].body], [null, 1, 'POST', `/repos/${REPO}/actions/workflows/${FILE}/dispatches`, { ref: 'main' }, false]);
    t('…a path the dispatch shape names, and the only actions path the whole table reaches', [WORKFLOW_DISPATCH_PATH_SHAPE.test(req[0].path), REFUSED_PATH_FAMILIES.some((re) => re.test(req[0].path))], [true, false]);
    t('the minimal stroke is accepted', validatePayload(one(start())).ok, true, validatePayload(one(start())).errors.join(' | '));
    t('a workflow outside the allowlist is refused, naming the list — the docker publish lane among them', refuses(one(start({ workflow: 'docker-publish.yml' })), `actions[0].workflow must be one of "${FILE}"`));
    t('…and so are a path, a dot-dot path and a glob that would name the same file', [`.github/workflows/${FILE}`, `../${FILE}`, 'shard-timings-*.yml'].every((workflow) => refuses(one(start({ workflow })), 'actions[0].workflow must be one of')));
    t('a ref other than main is refused, naming main', [refuses(one(start({ ref: 'develop' })), 'actions[0].ref must be one of "main"'), refuses(one(start({ ref: 'refs/heads/main' })), 'actions[0].ref must be one of "main"')], [true, true]);
    t('a missing ref is refused — the ref is spelled on every request, never defaulted', refuses(one({ op: 'workflow_dispatch', workflow: FILE }), 'actions[0].ref is required'));
    t('an inputs key on a file whose entry is null is refused BY NAME — the relay sends none there', refuses(one(start({ inputs: { reason: true } })), `actions[0].inputs: ${FILE} declares no inputs`));
    t('⛔ a workflow_dispatch beside any other op is refused — the stroke carries that one action alone', refuses(fixturePayload({ actions: [start(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `workflow_dispatch`'));
    t('⛔ two workflow_dispatch in one stroke are refused too', refuses(fixturePayload({ actions: [start(), start()] }), 'a stroke carries exactly ONE `workflow_dispatch` and nothing else'));
    t('the only rows that travel alone or widen the token: pr_enqueue_front, pr_dequeue, workflow_dispatch, run_rerun_failed, version_pr_runs_approve, the ten advisory rows and dependabot_list (alone) and transfer (second repository)', [OP_NAMES.filter((op) => OPS[op].alone), OP_NAMES.filter((op) => OPS[op].secondRepo)], [['pr_enqueue_front', 'pr_dequeue', 'workflow_dispatch', 'run_rerun_failed', 'version_pr_runs_approve', 'advisory_report', 'advisory_create', 'advisory_collaborators_add', 'advisory_versions', 'advisory_state', 'advisory_read', 'advisory_list', 'dependabot_list', 'advisory_note', 'advisory_rewrite', 'advisory_severity'], ['transfer']]);
    t('…and actions is spent by the workflow_dispatch, run_rerun_failed and version_pr_runs_approve rows and NOTHING else — each of them alone in its stroke, and no row spends it beside another permission (alsoSpends)', [OP_NAMES.filter((op) => OPS[op].permission === 'actions'), OP_NAMES.filter((op) => OPS[op].permission === 'actions').every((op) => OPS[op].alone === true), OP_NAMES.filter((op) => (OPS[op].alsoSpends ?? []).includes('actions'))], [['workflow_dispatch', 'run_rerun_failed', 'version_pr_runs_approve'], true, []]);
    const plain = validatePayload(fixturePayload()).payload;
    const run = validatePayload(one(start())).payload;
    t('the token grants: a comment stroke carries the five literal grants and no actions; a workflow_dispatch stroke adds actions write', [tokenPermissionsOf(plain), tokenPermissionsOf(run)], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read' }, { issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', actions: 'write' }]);
    t('…and the GitHub output spells that as permission_actions=write for the run stroke, EMPTY for every other — the mint action skips an empty input', [outputLine(run, 'permission_actions'), outputLine(plain, 'permission_actions'), [...STROKE_SCOPED_PERMISSIONS]], ['permission_actions=write', 'permission_actions=', ['actions', 'repository-advisories', 'merge-queues', 'vulnerability-alerts']]);
    // The fence on the grant: every path every row can spell, against the actions families — the dispatch call is the ONE
    // actions path reached; and a POSITIVE CONTROL that the families would catch what actions: write otherwise reaches.
    const filled = { issue: 7, pull: 7, comment_id: 7, body: 'b', title: 't', head: 'h', base: 'main', labels: ['a'], assignees: ['u'], reviewers: ['u'], team_reviewers: ['t'], state: 'closed', state_reason: 'completed', expected_head_sha: SHA, target_repo: `${TARGET_OWNER}/objectui`, workflow: FILE, ref: WORKFLOW_DISPATCH_REF, run_id: 7, sub_issue: 8, ghsa_id: GHSA, collaborators: ['u'], summary: 's', description: 'd', severity: 'low', cwe_ids: ['CWE-79'], advisory_state: 'closed', packages: ['p'], versions: [VERSION] };
    const everyPath = OP_NAMES.flatMap((op) => {
      const a = { op };
      for (const k of [...OPS[op].required, ...OPS[op].optional]) a[k] = filled[k];
      return OPS[op].requests(a, REPO).map((r) => r.path);
    });
    const actionsPaths = everyPath.filter((p) => p.includes('/actions/'));
    t('⛔ the ONLY actions/* paths any row reaches are the dispatch call on an allowlisted file, the failed-jobs re-run of a run named by its id and the Version Packages runs approval at its run slot', [actionsPaths, actionsPaths.every((p) => WORKFLOW_DISPATCH_PATH_SHAPE.test(p) || RERUN_FAILED_PATH_SHAPE.test(p) || VERSION_PR_RUNS_APPROVE_PATH_SHAPE.test(p))], [[`/repos/${REPO}/actions/workflows/${FILE}/dispatches`, `/repos/${REPO}/actions/runs/7/rerun-failed-jobs`, `/repos/${REPO}/actions/runs/${VERSION_PR_RUNS_RUN_SLOT}/approve`], true]);
    const forbidden = ['runs/1/cancel', 'runs/1/force-cancel', 'runs/1/rerun', 'runs/1/rerun-failed-jobs/x', 'runs/x/rerun-failed-jobs', 'runs/1/attempts/1/rerun-failed-jobs', 'runs/1', 'runs/1/logs', 'runs/1/approve/x', 'runs/x/approve', 'runs/1/attempts/1/approve', 'runs/{run_id}/approve/x', 'runs/1/pending_deployments', 'runs/1/deployment_protection_rule', 'jobs/1/rerun', 'caches', 'caches/1', 'artifacts/1', `workflows/${FILE}/enable`, `workflows/${FILE}/disable`, `workflows/${FILE}`, 'secrets/X', 'variables/X', 'permissions', 'runners/1', `workflows/${FILE}/dispatches/x`];
    t('positive control: every cancel / whole-run or job re-run / delete / log / approve path but runs/{digits}/approve / deployment review / cache / artifact / enable / disable / secret / variable / runner path under actions/* — and a re-run path with anything around its run id — is caught by a refused family', forbidden.filter((tail) => !REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/${REPO}/actions/${tail}`))), []);
  }

  // ── the release.yml entry ────────────────────────────────────────────────
  battery("the release.yml entry: refresh_version_pr true and nothing beside it — force, false, absent, a string or any other input refused by name; the wire spells the table's value as a string; every entry's inputs declared on disk; and the file's own guards, evaluated, start the bookkeeping lane alone");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const RELEASE = 'release.yml';
    const REFRESH = { refresh_version_pr: true };
    const refresh = (inputs) => ({ op: 'workflow_dispatch', workflow: RELEASE, ref: WORKFLOW_DISPATCH_REF, ...(inputs === undefined ? {} : { inputs }) });
    const one = (action) => fixturePayload({ actions: [action] });
    const reasons = (action) => validatePayload(one(action)).errors;
    t('the closed table: the shard-timings refresh carries no inputs, the release workflow exactly refresh_version_pr true', JSON.parse(JSON.stringify(WORKFLOW_DISPATCH_INPUTS)), { 'shard-timings-refresh.yml': null, 'release.yml': { refresh_version_pr: true } });
    t('the release refresh is accepted, and its normalised action carries the inputs as a copy, never the caller\'s object', (() => {
      const action = refresh({ ...REFRESH });
      const v = validatePayload(one(action));
      return [v.ok, v.payload?.actions[0], v.payload?.actions[0].inputs !== action.inputs];
    })(), [true, { op: 'workflow_dispatch', workflow: RELEASE, ref: 'main', inputs: { refresh_version_pr: true } }, true]);
    const req = OPS.workflow_dispatch.requests(refresh(REFRESH), REPO);
    t('its one request is the dispatch call on release.yml with { ref: main, inputs: { refresh_version_pr: "true" } } — the value a STRING on the wire, the measured spelling', [req.length, req[0].verb, req[0].path, req[0].body], [1, 'POST', `/repos/${REPO}/actions/workflows/${RELEASE}/dispatches`, { ref: 'main', inputs: { refresh_version_pr: 'true' } }]);
    t('…a path the dispatch shape names and no refused family reaches — release.yml is not caught by the releases family, and is not a release', [WORKFLOW_DISPATCH_PATH_SHAPE.test(req[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(req[0].path)).map(String)], [true, []]);
    t('⛔ the wire is built from the TABLE, never from the action: an unjudged action naming force and false still sends refresh_version_pr "true" alone', OPS.workflow_dispatch.requests(refresh({ refresh_version_pr: false, force: true }), REPO)[0].body, { ref: 'main', inputs: { refresh_version_pr: 'true' } });
    t('dispatchInputsOnTheWire spells every value as a string and a null entry as no inputs', [dispatchInputsOnTheWire({ a: true, b: false }), dispatchInputsOnTheWire(null)], [{ a: 'true', b: 'false' }, null]);
    t('⛔ absent inputs on release.yml are refused, naming the one object the relay sends — the publish-repair lane is a dispatch WITHOUT the input', reasons(refresh()), [`actions[0].inputs is required when workflow is "release.yml": exactly {"refresh_version_pr":true} — the one lane the relay may start there`]);
    t('⛔ refresh_version_pr false is refused by name, naming the value it must be', reasons(refresh({ refresh_version_pr: false })), ['actions[0].inputs.refresh_version_pr must be true when workflow is "release.yml", got false — the relay sends exactly {"refresh_version_pr":true}']);
    t('⛔ force beside the refresh is refused by name — true or false, it is not an input the relay sends', [true, false].map((force) => reasons(refresh({ refresh_version_pr: true, force }))), [true, false].map(() => ['actions[0].inputs.force is not an input the relay sends to release.yml — it sends exactly {"refresh_version_pr":true}']));
    t('⛔ force alone is refused for both reasons in one pass: force is not sent, and refresh_version_pr is required', reasons(refresh({ force: true })), ['actions[0].inputs.force is not an input the relay sends to release.yml — it sends exactly {"refresh_version_pr":true}', 'actions[0].inputs.refresh_version_pr is required when workflow is "release.yml": exactly {"refresh_version_pr":true}']);
    t('⛔ any other input is refused by name, beside the refresh or instead of it', [reasons(refresh({ refresh_version_pr: true, dry_run: true })).some((e) => e.includes('actions[0].inputs.dry_run is not an input the relay sends to release.yml')), refuses(one(refresh({ version: true })), 'actions[0].inputs.version is not an input')], [true, true]);
    t('⛔ the string "true" is refused ONCE, naming the JSON boolean — one spelling in the payload, the string only on the wire', reasons(refresh({ refresh_version_pr: 'true' })), ['actions[0].inputs.refresh_version_pr must be a JSON boolean, got "true"']);
    t('⛔ an empty object, an array, null and a string are refused as the inputs kind, each once', [{}, [], null, 'refresh_version_pr'].map((inputs) => reasons(refresh(inputs)).length === 1 && reasons(refresh(inputs))[0].startsWith('actions[0].inputs must')), [true, true, true, true]);
    t('⛔ a release refresh beside any other op is refused — the stroke carries that one action alone, its token carrying actions write', refuses(fixturePayload({ actions: [refresh(REFRESH), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `workflow_dispatch`'));
    const run = validatePayload(one(refresh(REFRESH))).payload;
    t('…and its stroke mints actions write for ONE repository, as the shard-timings stroke does', run ? [tokenRepositoriesOf(run), tokenPermissionsOf(run).actions, outputLine(run, 'permission_actions')] : 'the refresh stroke was refused', [[REPO], 'write', 'permission_actions=write']);
    // The entries against their files on disk: every key declared under the file's `workflow_dispatch` trigger, with the type
    // its value has; a null entry's file declares none (the platform refuses inputs there). The reader is pinned first.
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const releaseText = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');
    const declared = declaredDispatchInputs(releaseText);
    t('the reader reads release.yml\'s dispatch inputs off disk — force, refresh_version_pr and snapshot_next, all boolean, all defaulting to false — so force and snapshot_next are declared there and left out here on purpose', declared, { force: { type: 'boolean', default: 'false' }, refresh_version_pr: { type: 'boolean', default: 'false' }, snapshot_next: { type: 'boolean', default: 'false' } });
    t('every input an entry of this repository names is declared by its file with the type its value has, and a null entry\'s file declares none', Object.keys(WORKFLOW_DISPATCH_INPUTS).map((file) => {
      const onDisk = declaredDispatchInputs(readFileSync(resolve(repoRoot, '.github/workflows', file), 'utf8'));
      const entry = WORKFLOW_DISPATCH_INPUTS[file];
      if (entry === null) return [file, onDisk !== null && Object.keys(onDisk).length === 0];
      return [file, onDisk !== null && Object.entries(entry).every(([name, value]) => onDisk[name]?.type === typeof value)];
    }), Object.keys(WORKFLOW_DISPATCH_INPUTS).map((file) => [file, true]));
    // The lane claim, measured: release.yml's own job guards evaluated for the relay's dispatch. The reader is pinned to
    // read all eleven jobs and to tell the lanes apart (the two schedules, push and the repair dispatch are its controls),
    // and a guard mutated in memory must change the answer — so the pin can fail, and a job added there is judged by its
    // guard.
    const started = (text, event, sent, schedule = null) => jobsStartedBy(text, { event, inputs: dispatchRunInputs(declaredDispatchInputs(text), sent), schedule });
    const relayRun = started(releaseText, 'workflow_dispatch', WORKFLOW_DISPATCH_INPUTS[RELEASE]);
    t('the reader reads every job of release.yml, each with a guard it can evaluate', [Object.keys(workflowJobs(releaseText)).sort(), relayRun.unread], [['docker', 'downstream-smoke', 'full-battery', 'publish', 'release-integrity', 'snapshot-next', 'snapshot-next-card', 'snapshot-next-preflight', 'snapshot-next-supersede', 'stale-prompts', 'version-pr'], []]);
    t('⭐ the relay\'s dispatch starts version-pr ALONE — release-integrity, stale-prompts, full-battery, downstream-smoke, publish, docker and the four snapshot jobs are skipped, none undecided (measured live: runs 38351525685 and 38357219168, before the snapshot lane existed)', [relayRun.runs, relayRun.mayRun, [...relayRun.skipped].sort()], [['version-pr'], [], ['docker', 'downstream-smoke', 'full-battery', 'publish', 'release-integrity', 'snapshot-next', 'snapshot-next-card', 'snapshot-next-preflight', 'snapshot-next-supersede', 'stale-prompts']]);
    const repair = started(releaseText, 'workflow_dispatch', { refresh_version_pr: false });
    t('control: the repair dispatch the entry refuses (refresh_version_pr false) starts the audit and MAY reach publish — the reader tells the lanes apart', [repair.runs.includes('release-integrity'), repair.runs.includes('version-pr'), repair.mayRun.includes('publish')], [true, false, true]);
    // release.yml carries TWO crons (the 6-hourly bookkeeping refresh and the daily `next` snapshot proposal), told
    // apart by `github.event.schedule` in each scheduled job's `if:`. Neither cron is spelled here: both are read off
    // the file and classified by what each starts, so the hour can move in release.yml alone.
    const crons = [...releaseText.matchAll(/^ {4}- cron: '([^']+)'\s*$/gm)].map((m) => m[1]);
    const byCron = Object.fromEntries(crons.map((cron) => [cron, started(releaseText, 'schedule', {}, cron)]));
    const bookkeepingCron = crons.find((cron) => byCron[cron].runs.includes('version-pr'));
    const snapshotCron = crons.find((cron) => byCron[cron].runs.includes('snapshot-next-preflight'));
    t('control: release.yml declares two crons, and the reader told which one fired reads the bookkeeping cron as version-pr ALONE, none undecided', [crons.length, bookkeepingCron !== undefined && bookkeepingCron !== snapshotCron, bookkeepingCron ? [byCron[bookkeepingCron].runs, byCron[bookkeepingCron].mayRun] : null], [2, true, [['version-pr'], []]]);
    t('control: the daily snapshot cron starts the snapshot preflight ALONE — the snapshot job, its supersede and its card may run behind it (each reads the preflight\'s result or outputs), and version-pr, release-integrity, stale-prompts, full-battery, downstream-smoke, publish and docker are skipped', snapshotCron ? [byCron[snapshotCron].runs, [...byCron[snapshotCron].mayRun].sort(), [...byCron[snapshotCron].skipped].sort()] : null, [['snapshot-next-preflight'], ['snapshot-next', 'snapshot-next-card', 'snapshot-next-supersede'], ['docker', 'downstream-smoke', 'full-battery', 'publish', 'release-integrity', 'stale-prompts', 'version-pr']]);
    const unnamedClock = started(releaseText, 'schedule', {});
    t('control: a schedule run whose cron is NOT named leaves version-pr and the snapshot preflight undecided (MAY run), never skipped and never started — the reader does not guess which clock fired', [unnamedClock.runs, unnamedClock.mayRun.includes('version-pr') && unnamedClock.mayRun.includes('snapshot-next-preflight'), unnamedClock.unread], [[], true, []]);
    t('control: push starts the audit and never version-pr nor a snapshot job', [started(releaseText, 'push', {}).runs.includes('release-integrity'), started(releaseText, 'push', {}).runs.includes('version-pr'), [...started(releaseText, 'push', {}).runs, ...started(releaseText, 'push', {}).mayRun].some((j) => j.startsWith('snapshot-next'))], [true, false, false]);
    const unguarded = releaseText.replace("(github.event_name == 'workflow_dispatch' && !inputs.refresh_version_pr && !inputs.snapshot_next)", "(github.event_name == 'workflow_dispatch' && inputs.refresh_version_pr && !inputs.snapshot_next)");
    const added = `${releaseText.replace(/\n+$/u, '')}\n\n  extra-lane:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`;
    t('⛔ the pin can fail: a release-integrity guard that lost its negation, or a twelfth job with no guard, is started by the relay\'s dispatch', [unguarded !== releaseText && started(unguarded, 'workflow_dispatch', REFRESH).runs.includes('release-integrity'), started(added, 'workflow_dispatch', REFRESH).runs.includes('extra-lane')], [true, true]);
  }

  // ── the workflow table keyed by repository ───────────────────────────────
  battery("the workflow table keyed by repository: cloud's deploy-staging.yml dispatchable on cloud alone with apps affected alone and its test.yml with force_tests true alone, on main alone; a file judged against the stroke's own repository, so a name one repository lists is refused on every other and a repository with no entry starts nothing; the token minted for that ONE repository; and this repository's entries unchanged");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const CLOUD = `${TARGET_OWNER}/cloud`;
    const UI = `${TARGET_OWNER}/objectui`;
    const STAGING = 'deploy-staging.yml';
    const AFFECTED = { apps: 'affected' };
    const on = (repo, action) => fixturePayload({ repo, actions: [action] });
    const deploy = (extra = {}) => ({ op: 'workflow_dispatch', workflow: STAGING, ref: WORKFLOW_DISPATCH_REF, inputs: { ...AFFECTED }, ...extra });
    const reasons = (payload) => validatePayload(payload).errors;
    t('the table: exactly this repository and cloud, each in the fleet\'s governed roster; cloud lists deploy-staging.yml with apps affected alone and test.yml with force_tests true alone', [Object.keys(WORKFLOW_DISPATCH_BY_REPO), Object.keys(WORKFLOW_DISPATCH_BY_REPO).every((r) => TRANSFER_TARGETS.includes(r)), WORKFLOW_DISPATCH_BY_REPO[REPO] === WORKFLOW_DISPATCH_INPUTS, JSON.parse(JSON.stringify(CLOUD_WORKFLOW_DISPATCH_INPUTS)), WORKFLOW_DISPATCH_BY_REPO[CLOUD] === CLOUD_WORKFLOW_DISPATCH_INPUTS], [[REPO, CLOUD], true, true, { [STAGING]: AFFECTED, 'test.yml': { force_tests: true } }, true]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const names = Object.values(WORKFLOW_DISPATCH_BY_REPO).flatMap((table) => Object.keys(table));
    t('no file name is listed by two repositories, and this repository has no deploy-staging.yml or test.yml of its own — the names collide with nothing here', [names.length === new Set(names).size, existsSync(resolve(repoRoot, '.github/workflows', STAGING)), existsSync(resolve(repoRoot, '.github/workflows', 'test.yml'))], [true, false, false]);
    t('workflowDispatchEntry: listed with its inputs only on the repository that lists it — unlisted on another, on a repository with no entry, and for a name no one lists', [workflowDispatchEntry(CLOUD, STAGING), workflowDispatchEntry(REPO, STAGING), workflowDispatchEntry(UI, STAGING), workflowDispatchEntry(CLOUD, 'release.yml'), workflowDispatchEntry(REPO, 'release.yml').listed], [{ listed: true, inputs: AFFECTED }, { listed: false, inputs: null }, { listed: false, inputs: null }, { listed: false, inputs: null }, true]);
    const v = validatePayload(on(CLOUD, deploy()));
    t('⭐ the cloud staging deploy is accepted on cloud, on main, with apps affected, and its normalised action carries exactly that', [v.ok, v.payload?.repo, v.payload?.actions[0]], [true, CLOUD, { op: 'workflow_dispatch', workflow: STAGING, ref: 'main', inputs: AFFECTED }], v.errors.join(' | '));
    const req = OPS.workflow_dispatch.requests(deploy(), CLOUD);
    t('its one request is the dispatch call on CLOUD\'s deploy-staging.yml with { ref: main, inputs: { apps: "affected" } }, a path the dispatch shape names and no refused family reaches', [req.length, req[0].verb, req[0].path, req[0].body, WORKFLOW_DISPATCH_PATH_SHAPE.test(req[0].path), REFUSED_PATH_FAMILIES.some((re) => re.test(req[0].path))], [1, 'POST', `/repos/${CLOUD}/actions/workflows/${STAGING}/dispatches`, { ref: 'main', inputs: { apps: 'affected' } }, true, false]);
    t('⛔ the wire is built from the TABLE: an unjudged action naming apps all still sends apps affected alone', OPS.workflow_dispatch.requests(deploy({ inputs: { apps: 'all', force: true } }), CLOUD)[0].body, { ref: 'main', inputs: { apps: 'affected' } });
    t('its stroke mints actions write for ONE repository — cloud, the payload\'s own, no second repository', v.payload ? [tokenRepositoriesOf(v.payload), tokenPermissionsOf(v.payload).actions, outputLine(v.payload, 'repositories'), outputLine(v.payload, 'permission_actions')] : 'refused', [[CLOUD], 'write', 'repositories=cloud', 'permission_actions=write']);
    t('⛔ a non-default apps — all, a named app list, the empty string — is refused by name, naming the one value', ['all', 'web,api', ''].map((apps) => reasons(on(CLOUD, deploy({ inputs: { apps } })))), ['all', 'web,api', ''].map((apps) => [`actions[0].inputs.apps must be "affected" when workflow is "deploy-staging.yml", got ${JSON.stringify(apps)} — the relay sends exactly {"apps":"affected"}`]));
    t('⛔ absent inputs, another input beside apps, and apps as a JSON boolean are each refused by name', [reasons(on(CLOUD, { op: 'workflow_dispatch', workflow: STAGING, ref: 'main' })), reasons(on(CLOUD, deploy({ inputs: { apps: 'affected', environment: 'production' } }))), reasons(on(CLOUD, deploy({ inputs: { apps: true } })))], [['actions[0].inputs is required when workflow is "deploy-staging.yml": exactly {"apps":"affected"} — the one lane the relay may start there'], ['actions[0].inputs.environment is not an input the relay sends to deploy-staging.yml — it sends exactly {"apps":"affected"}'], ['actions[0].inputs.apps must be a JSON string, got true']]);
    const forcedRun = (extra = {}) => ({ op: 'workflow_dispatch', workflow: 'test.yml', ref: WORKFLOW_DISPATCH_REF, inputs: { force_tests: true }, ...extra });
    const forced = validatePayload(on(CLOUD, forcedRun()));
    t('⭐ cloud\'s forced full battery is accepted on cloud, on main, with force_tests true, and its one request sends exactly that to test.yml', [forced.ok, forced.payload?.actions[0], OPS.workflow_dispatch.requests(forcedRun(), CLOUD).map((r) => [r.verb, r.path, r.body])], [true, forcedRun(), [['POST', `/repos/${CLOUD}/actions/workflows/test.yml/dispatches`, { ref: 'main', inputs: { force_tests: 'true' } }]]], forced.errors.join(' | '));
    t('⛔ test.yml without inputs, with force_tests false or a string, with another input, on another ref, or on this repository is refused', [on(CLOUD, { op: 'workflow_dispatch', workflow: 'test.yml', ref: 'main' }), on(CLOUD, forcedRun({ inputs: { force_tests: false } })), on(CLOUD, forcedRun({ inputs: { force_tests: 'true' } })), on(CLOUD, forcedRun({ inputs: { force_tests: true, apps: 'affected' } })), on(CLOUD, forcedRun({ ref: 'release-candidate' })), on(REPO, forcedRun())].map((p) => validatePayload(p).ok), [false, false, false, false, false, false]);
    t('⛔ a ref other than main is refused on cloud too, naming main', ['develop', 'staging', 'refs/heads/main'].every((ref) => refuses(on(CLOUD, deploy({ ref })), 'actions[0].ref must be one of "main"')));
    t('⛔ a file outside the allowlist is refused on cloud by the enum, naming the list', [refuses(on(CLOUD, deploy({ workflow: 'deploy-cloud-prod.yml' })), 'actions[0].workflow must be one of'), refuses(on(CLOUD, deploy({ workflow: '.github/workflows/deploy-staging.yml' })), 'actions[0].workflow must be one of')], [true, true]);
    t('⛔ the wrong repository: deploy-staging.yml on THIS repository is refused by name, naming what this repository starts', reasons(on(REPO, deploy())), ['actions[0].workflow "deploy-staging.yml" is not a workflow the relay starts on "objectstack-ai/objectstack" — there it starts "shard-timings-refresh.yml", "release.yml"; each file is dispatchable only on the repository whose entry lists it']);
    t('⛔ …and on a repository with no entry it is refused, naming that it starts nothing there', reasons(on(UI, deploy())), ['actions[0].workflow "deploy-staging.yml" is not a workflow the relay starts on "objectstack-ai/objectui" — it starts no workflow there; each file is dispatchable only on the repository whose entry lists it']);
    t('⛔ the hole the key closes: release.yml\'s refresh and the shard-timings refresh — each accepted on this repository — are refused on cloud and on objectui', [[CLOUD, UI].every((r) => refuses(on(r, { op: 'workflow_dispatch', workflow: 'release.yml', ref: 'main', inputs: { refresh_version_pr: true } }), 'is not a workflow the relay starts on')), [CLOUD, UI].every((r) => refuses(on(r, { op: 'workflow_dispatch', workflow: 'shard-timings-refresh.yml', ref: 'main' }), 'is not a workflow the relay starts on'))], [true, true]);
    t('…each refused ONCE — the inputs of a file the repository does not list are not judged beside it', reasons(on(CLOUD, { op: 'workflow_dispatch', workflow: 'release.yml', ref: 'main', inputs: { refresh_version_pr: false } })).length, 1);
    t('⛔ the cloud deploy beside any other op is refused — the stroke carries that one action alone', refuses(fixturePayload({ repo: CLOUD, actions: [deploy(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `workflow_dispatch`'));
    const keep = [{ op: 'workflow_dispatch', workflow: 'shard-timings-refresh.yml', ref: 'main' }, { op: 'workflow_dispatch', workflow: 'release.yml', ref: 'main', inputs: { refresh_version_pr: true } }];
    t('this repository\'s two entries are unchanged: each accepted on this repository, its one request the body it sent before the key', keep.map((a) => [validatePayload(on(REPO, a)).ok, OPS.workflow_dispatch.requests(a, REPO)[0].body]), [[true, { ref: 'main' }], [true, { ref: 'main', inputs: { refresh_version_pr: 'true' } }]]);
    t('…and their refusals word as before: the string "true" on release.yml names the JSON boolean, once', reasons(on(REPO, { ...keep[1], inputs: { refresh_version_pr: 'true' } })), ['actions[0].inputs.refresh_version_pr must be a JSON boolean, got "true"']);
  }

  // ── the run_rerun_failed row ──────────────────────────────────────────────
  battery("the run_rerun_failed row: run_id alone, a positive integer, nothing that widens it; one bodiless POST to the run's rerun-failed-jobs; a stroke of exactly that one action; actions write minted for that stroke and EMPTY for every other, through the workflow's existing input; the five fences on the run and its pull, each accepted and refused — the head by the pull's own answer, never the run's embedded copy, and a run naming no pull refused by name; the read-back's judgment; and every other actions path still refused");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const RUN = 39713789453;
    const spec = OPS.run_rerun_failed;
    const rerun = (extra = {}) => ({ op: 'run_rerun_failed', run_id: RUN, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    // The row and its one request.
    t('the row: run_id required and nothing optional, an integer field, spending actions, travelling alone, reaching no second repository, with no closed inputs', [spec.required, spec.optional, FIELDS.run_id, spec.permission, spec.alone, spec.secondRepo ?? null, spec.closedInputs ?? null], [['run_id'], [], { kind: 'int' }, 'actions', true, null, null]);
    const req = spec.requests(rerun(), REPO);
    t("its one request is POST /repos/{repo}/actions/runs/{run_id}/rerun-failed-jobs with NO body — the platform's debug-logging flag is never sent — carrying the run the executor fences and reads back", [req.length, req[0].verb, req[0].path, 'body' in req[0], req[0].rerunFailed], [1, 'POST', `/repos/${REPO}/actions/runs/${RUN}/rerun-failed-jobs`, false, { runId: RUN }]);
    t('…a path the re-run shape names and no refused family reaches', [RERUN_FAILED_PATH_SHAPE.test(req[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(req[0].path)).map(String)], [true, []]);
    // Accepted, and refused by value and by key — the validator's half of "nothing widens it".
    const ok = validatePayload(one(rerun()));
    t('accepted: the minimal stroke, whose normalised action is op and run_id alone', [ok.ok, ok.payload?.actions[0]], [true, { op: 'run_rerun_failed', run_id: RUN }], ok.errors.join(' | '));
    t('⛔ refused: run_id as a numeric string, zero, a negative, a float or an object — the integer kind, judged here', [String(RUN), 0, -1, 1.5, { id: 1 }].map((run_id) => refuses(one(rerun({ run_id })), 'actions[0].run_id must be a positive integer')), [true, true, true, true, true]);
    t('⛔ refused: a missing run_id — the run is named on every request, never defaulted', refuses(one({ op: 'run_rerun_failed' }), 'actions[0].run_id is required by `run_rerun_failed`'));
    t('⛔ refused BY NAME: a workflow, an attempt, a job, an event, a ref or the debug-logging flag beside run_id — no request-time key widens the fences', ['workflow', 'run_attempt', 'job_id', 'event', 'ref', 'enable_debug_logging'].map((key) => refuses(one(rerun({ [key]: key === 'workflow' ? 'ci.yml' : 1 })), `actions[0].${key} is not a key \`run_rerun_failed\` takes (it takes run_id)`)), [true, true, true, true, true, true]);
    // Fence: alone in its stroke.
    t('⛔ fence alone, refused: beside a comment, beside a workflow_dispatch, and two of them — each stroke refused naming the action that does not belong', [
      refuses(fixturePayload({ actions: [rerun(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `run_rerun_failed`'),
      refuses(fixturePayload({ actions: [rerun(), { op: 'workflow_dispatch', workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF }] }), 'actions[1] is `workflow_dispatch` in a stroke that carries a `run_rerun_failed`'),
      refuses(fixturePayload({ actions: [rerun(), rerun({ run_id: 2 })] }), 'a stroke carries exactly ONE `run_rerun_failed` and nothing else'),
    ], [true, true, true]);
    t('fence alone, accepted: the stroke of that one action passes the stroke rules', strokeErrors(REPO, [rerun()]), []);
    // Fence: the stroke-scoped grant — ruling 3, carried by the existing input with no workflow edit.
    const stroke = ok.payload;
    t('fence grant, accepted side: its stroke mints the five literal grants plus actions write, for ONE repository', stroke ? [tokenPermissionsOf(stroke), tokenRepositoriesOf(stroke)] : 'refused', [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', actions: 'write' }, [REPO]]);
    t('⭐ …and the GitHub output spells permission_actions=write for its stroke, exactly as for a workflow_dispatch stroke', stroke ? [outputLine(stroke, 'permission_actions'), outputLine(validatePayload(one({ op: 'workflow_dispatch', workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF })).payload, 'permission_actions')] : 'refused', ['permission_actions=write', 'permission_actions=write']);
    const minimalOf = {
      comment: { issue: 1, body: 'b' }, comment_edit: { comment_id: 1, body: 'b' }, labels_add: { issue: 1, labels: ['a'] }, labels_remove: { issue: 1, labels: ['a'] },
      assign: { issue: 1, assignees: ['u'] }, unassign: { issue: 1, assignees: ['u'] }, issue_patch: { issue: 1, state: 'closed' }, issue_create: { title: 't', body: 'b' },
      pr_create: { title: 't', head: 'h', base: 'main' }, pr_request_reviewers: { pull: 1, reviewers: ['u'] }, pr_update_branch: { pull: 1, expected_head_sha: SHA }, pr_ready: { pull: 1 }, pr_draft: { pull: 1 },
      automerge_enable: { pull: 1 }, automerge_disable: { pull: 1 }, pr_enqueue_front: { pull: 1, expected_head_sha: SHA }, pr_dequeue: { pull: 1, expected_head_sha: SHA, cause: 'conflict', reason: 'r' }, mailbox_branch_delete: { pull: 1, branch: 'claude/mailbox-ui-3' }, transfer: { issue: 1, target_repo: `${TARGET_OWNER}/objectui` },
      sub_issue_add: { issue: 1, sub_issue: 2 }, sub_issue_remove: { issue: 1, sub_issue: 2 },
      advisory_report: { summary: 's', description: 'd' }, advisory_create: { summary: 's', description: 'd', packages: ['p'] }, advisory_collaborators_add: { ghsa_id: GHSA, collaborators: ['u'] }, advisory_versions: { ghsa_id: GHSA, versions: [VERSION] }, advisory_state: { ghsa_id: GHSA, advisory_state: 'draft' },
      advisory_read: { ghsa_id: GHSA, public_key: READER.spki },
      advisory_list: { public_key: READER.spki },
      dependabot_list: { public_key: READER.spki },
      advisory_note: { ghsa_id: GHSA, sealed_note: NOTE_SEALED },
      advisory_rewrite: { ghsa_id: GHSA, sealed_note: REWRITE_SEALED },
      advisory_severity: { ghsa_id: GHSA, severity: 'high' },
    };
    const spendsNoActions = OP_NAMES.filter((op) => OPS[op].permission !== 'actions');
    t('…the ledger of ops spending no actions grant is every op but the two that do, no more and no less', [Object.keys(minimalOf).sort(), [...spendsNoActions].sort()], [[...spendsNoActions].sort(), [...spendsNoActions].sort()]);
    const scopedLine = (actions) => {
      const v = validatePayload(fixturePayload({ actions }));
      return v.ok ? outputLine(v.payload, 'permission_actions') : `refused: ${v.errors.join(' | ')}`;
    };
    t('⛔ fence grant, refused side: every op spending no actions grant writes an EMPTY permission_actions — each alone in its stroke, and the stroke of them all that shares one token', [spendsNoActions.filter((op) => scopedLine([{ op, ...minimalOf[op] }]) !== 'permission_actions='), scopedLine(spendsNoActions.filter((op) => !OPS[op].secondRepo && !OPS[op].alone).map((op) => ({ op, ...minimalOf[op] })))], [[], 'permission_actions=']);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const workflowText = readFileSync(resolve(repoRoot, '.github/workflows/fleet-write.yml'), 'utf8');
    const mintsFromOutput = [...workflowText.matchAll(/^\s+permission-actions:\s*\$\{\{\s*steps\.validate\.outputs\.permission_actions\s*\}\}\s*$/gm)].length;
    t('⭐ ruling 3, no workflow edit: fleet-write.yml mints permission-actions from the validator\'s permission_actions output — the one input this row rides — and names neither this op nor its path', [mintsFromOutput, workflowText.includes('run_rerun_failed'), workflowText.includes('rerun-failed-jobs')], [1, false, false]);
    // The five fences on the run and its pull — the closed values, then each accepted and refused on the run's and the pull's own answers.
    const HOTCRM = `${TARGET_OWNER}/hotcrm`;
    t('the fences on the run: the reviewed workflow table is exactly objectstack ci.yml and check-links.yml and hotcrm link-check.yml, frozen at every level; the event pull_request; the attempt 1; completed with failure; and the read-back accepts queued and in_progress alone', [Object.entries(RERUN_FAILED_WORKFLOWS_BY_REPO).map(([r, ps]) => [r, [...ps]]), Object.isFrozen(RERUN_FAILED_WORKFLOWS_BY_REPO) && Object.values(RERUN_FAILED_WORKFLOWS_BY_REPO).every(Object.isFrozen), RERUN_FAILED_EVENT, RERUN_FAILED_ATTEMPT, RERUN_FAILED_STATUS, RERUN_FAILED_CONCLUSION, [...RERUN_FAILED_RERUN_STATES], RERUN_FAILED_FENCES.map((f) => f.fence)], [[[REPO, ['.github/workflows/ci.yml', '.github/workflows/check-links.yml']], [HOTCRM, ['.github/workflows/link-check.yml']]], true, 'pull_request', 1, 'completed', 'failure', ['queued', 'in_progress'], ['workflow', 'event', 'once', 'failed', 'head']]);
    t('every repository the table keys is in the governed-repository roster, and one it does not key lists nothing', [Object.keys(RERUN_FAILED_WORKFLOWS_BY_REPO).filter((r) => !GOVERNED_REPOS.some((g) => g.slug === r)), [...rerunFailedWorkflows(`${TARGET_OWNER}/objectui`)], [...rerunFailedWorkflows(undefined)], [...rerunFailedWorkflows('__proto__')]], [[], [], [], []]);
    const OWN_WORKFLOWS = rerunFailedWorkflows(REPO);
    const runsOnPull = (text) => /^ {2}pull_request:/m.test(text);
    t('every workflow this repository lists is a file on its disk that runs on pull_request — so the list names a run the fences can accept', OWN_WORKFLOWS.map((p) => [p, existsSync(resolve(repoRoot, p)) && runsOnPull(readFileSync(resolve(repoRoot, p), 'utf8'))]), OWN_WORKFLOWS.map((p) => [p, true]));
    // The read-only definition, read from each file after ci.yml (the op's own workflow): no secret but GITHUB_TOKEN, no
    // environment (no deploy), and a token that is read-only for every job — a top-level permissions block or one on each
    // job, and no write scope anywhere. Full-line comments are dropped first, so prose naming a scope is not read as one.
    const readOnlyBreachesOf = (source) => {
      const lines = source.split('\n').filter((l) => !/^\s*#/.test(l));
      const text = lines.join('\n');
      const jobsAt = lines.findIndex((l) => /^jobs:\s*$/.test(l));
      const jobLines = jobsAt < 0 ? [] : lines.slice(jobsAt + 1);
      const jobs = jobLines.filter((l) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l)).length;
      const jobPermissions = jobLines.filter((l) => /^ {4}permissions:/.test(l)).length;
      return [
        ...new Set([...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]).filter((n) => n !== 'GITHUB_TOKEN').map((n) => `secrets.${n}`)),
        /^\s+environment:/m.test(text) && 'an environment (a deploy)',
        /:\s*write\b|write-all/.test(text) && 'a write scope',
        !(/^permissions:/m.test(text) || (jobs > 0 && jobPermissions === jobs)) && 'a job whose token no permissions block covers',
      ].filter(Boolean);
    };
    const readOnlyBreaches = (p) => readOnlyBreachesOf(readFileSync(resolve(repoRoot, p), 'utf8'));
    t('every workflow this repository lists after ci.yml is READ-ONLY by its own file: no secret but GITHUB_TOKEN, no environment, a permissions block covering every job, no write scope', OWN_WORKFLOWS.slice(1).map((p) => [p, readOnlyBreaches(p)]), OWN_WORKFLOWS.slice(1).map((p) => [p, []]));
    // Another repository's workflow is not on this disk. Its entry is admitted on a RECORDED copy of the file, vendored
    // under scripts/fixtures/rerun-failed/ (a .txt, so no workflow or yml scanner reads it as this repository's), whose git blob id must equal the one read on that repository when it was admitted (the
    // ops.mjs table names it). The copy is judged by the same definition. This proves the file AS ADMITTED — a later
    // edit on that repository changes its blob and is not seen here; re-reading it is the reviewer's, on the next PR
    // that touches the entry.
    const RECORDED = {
      [HOTCRM]: { '.github/workflows/link-check.yml': { copy: 'scripts/fixtures/rerun-failed/hotcrm.link-check.yml.txt', blob: 'f1e13112314af2d768ac9918915bf355a483704e' } },
    };
    const gitBlobId = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
    const recordedRead = (repo, p) => {
      const rec = RECORDED[repo]?.[p];
      if (!rec) return { path: p, recorded: false };
      const buf = readFileSync(resolve(repoRoot, rec.copy));
      const text = buf.toString('utf8');
      return { path: p, recorded: true, blob: gitBlobId(buf) === rec.blob, pullRequest: runsOnPull(text), breaches: readOnlyBreachesOf(text) };
    };
    const otherRepos = Object.keys(RERUN_FAILED_WORKFLOWS_BY_REPO).filter((r) => r !== REPO);
    t("every workflow another repository lists has a recorded copy whose git blob id is the one admitted, runs on pull_request, and is READ-ONLY by the same definition", otherRepos.map((r) => [r, rerunFailedWorkflows(r).map((p) => recordedRead(r, p))]), otherRepos.map((r) => [r, rerunFailedWorkflows(r).map((p) => ({ path: p, recorded: true, blob: true, pullRequest: true, breaches: [] }))]));
    t('…the recorded copy can fail: its blob id moves with one byte, and the definition reads a write scope or a secret into it', [gitBlobId(Buffer.concat([readFileSync(resolve(repoRoot, RECORDED[HOTCRM]['.github/workflows/link-check.yml'].copy)), Buffer.from(' ')])) === RECORDED[HOTCRM]['.github/workflows/link-check.yml'].blob, readOnlyBreachesOf(readFileSync(resolve(repoRoot, RECORDED[HOTCRM]['.github/workflows/link-check.yml'].copy), 'utf8').replace('contents: read', 'contents: write')), readOnlyBreachesOf(readFileSync(resolve(repoRoot, RECORDED[HOTCRM]['.github/workflows/link-check.yml'].copy), 'utf8').replace("base-branch: 'main'", "base-branch: ${{ secrets.PAT }}"))], [false, ['a write scope'], ['secrets.PAT']]);
    t('…the blob id is git\'s: the empty blob reads as git hash-object answers it', gitBlobId(Buffer.alloc(0)), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    t('…the definition can fail: ci.yml (turbo cache secrets), validate-deps.yml (issues write) and release.yml each breach it', ['.github/workflows/ci.yml', '.github/workflows/validate-deps.yml', '.github/workflows/release.yml'].map((p) => readOnlyBreaches(p).length > 0), [true, true, true]);
    // The measured run as its attempt 1 read before the maintainer re-ran it (run 39713789453; fields as the run endpoint answers them).
    // It ran on pull #25155's head; PULL is that pull's OWN answer (GET /pulls/25155), which the head fence reads — never the copy the run embeds.
    const HEAD = '25b3a6c4bff905d462d4ff44030e5465c342254a';
    const MOVED = '9f0e1d2c3b4a59687766554433221100ffeeddcc';
    const MEASURED = { id: RUN, name: 'CI', path: '.github/workflows/ci.yml', event: 'pull_request', run_attempt: 1, status: 'completed', conclusion: 'failure', head_sha: HEAD, pull_requests: [{ number: 25155, head: { sha: HEAD } }] };
    const PULL = { number: 25155, state: 'open', head: { sha: HEAD } };
    // `fenced` takes ONE argument — it is passed to Array.map, whose index would otherwise land in the pull's place.
    // What was read beside the run: no cancelled job, and no later run on its head.
    const ALONE = { causes: [], later: [] };
    const fencedOn = (repo, patch, pull) => rerunFailedFenceFailures({ ...MEASURED, ...patch }, pull, repo, ALONE).map((f) => f.fence);
    const fencedWith = (patch, pull) => fencedOn(REPO, patch, pull);
    const fenced = (patch) => fencedWith(patch, PULL);
    t('accepted: the measured run passes all five fences — its head_sha is the current head of the pull it names, by that pull\'s own answer', [rerunFailedPullNumber(MEASURED), rerunFailedFenceFailures(MEASURED, PULL, REPO, ALONE)], [25155, []]);
    t('⛔ fence head, refused: a stale head (the pull was pushed to since), an answer for another pull, a run with no head_sha, and no pull answer at all — each naming the head fence alone', [fencedWith({}, { ...PULL, head: { sha: MOVED } }), fencedWith({}, { ...PULL, number: 25156 }), fenced({ head_sha: undefined }), fencedWith({}, null)], [['head'], ['head'], ['head'], ['head']]);
    t("⛔ fence head, refused: the run's EMBEDDED copy of the pull is never read — it agrees with head_sha, and the pull's own answer that moved on still refuses", [MEASURED.pull_requests[0].head.sha === MEASURED.head_sha, fencedWith({}, { ...PULL, head: { sha: MOVED } })], [true, ['head']]);
    t("⛔ fence head, refused by name: a run naming no pull request — pull_requests empty (a fork pull request's run), absent, or an entry with no number — and the sentence says so", [[], undefined, [{ head: { sha: HEAD } }]].map((pull_requests) => [rerunFailedPullNumber({ ...MEASURED, pull_requests }), fencedWith({ pull_requests }, null)]).concat([rerunFailedFenceText(rerunFailedFenceFailures({ ...MEASURED, pull_requests: [] }, null)).includes('fence `head`: the run reads "no pull_requests entry')]), [[null, ['head']], [null, ['head']], [null, ['head']], true]);
    const LISTED = Object.entries(RERUN_FAILED_WORKFLOWS_BY_REPO).flatMap(([repo, paths]) => paths.map((path) => [repo, path]));
    t('accepted: a run of each listed workflow passes all five fences on the repository that lists it — check-links.yml and hotcrm link-check.yml among them', LISTED.map(([repo, path]) => [repo, path, rerunFailedFenceFailures({ ...MEASURED, path }, PULL, repo, ALONE)]), LISTED.map(([repo, path]) => [repo, path, []]));
    t('⛔ fence workflow, refused across repositories: objectstack\'s ci.yml and check-links.yml on hotcrm, hotcrm\'s link-check.yml on objectstack, ci.yml on a repository with no entry, and a run judged with no repository — each naming the workflow fence alone', [fencedOn(HOTCRM, { path: '.github/workflows/ci.yml' }, PULL), fencedOn(HOTCRM, { path: '.github/workflows/check-links.yml' }, PULL), fencedOn(REPO, { path: '.github/workflows/link-check.yml' }, PULL), fencedOn(`${TARGET_OWNER}/objectui`, {}, PULL), fencedOn(undefined, {}, PULL)], [['workflow'], ['workflow'], ['workflow'], ['workflow'], ['workflow']]);
    t('…the workflow refusal quotes the path and the repository it was read on, and names the per-repository lists', [rerunFailedFenceText(rerunFailedFenceFailures({ ...MEASURED }, PULL, HOTCRM)).includes('".github/workflows/ci.yml on objectstack-ai/hotcrm"'), rerunFailedFenceText(rerunFailedFenceFailures({ ...MEASURED }, PULL, HOTCRM)).includes('objectstack-ai/hotcrm: .github/workflows/link-check.yml')], [true, true]);
    t('⛔ fence workflow, refused: another workflow, the bare file name, a ref-suffixed path, a missing path — each naming the workflow fence alone', [{ path: '.github/workflows/lint.yml' }, { path: 'ci.yml' }, { path: '.github/workflows/ci.yml@refs/heads/main' }, { path: undefined }].map(fenced), [['workflow'], ['workflow'], ['workflow'], ['workflow']]);
    t('⛔ fence event, refused: push, merge_group, schedule, release, workflow_dispatch and pull_request_target runs — each naming the event fence alone', ['push', 'merge_group', 'schedule', 'release', 'workflow_dispatch', 'pull_request_target'].map((event) => fenced({ event })), [['event'], ['event'], ['event'], ['event'], ['event'], ['event']]);
    t('⛔ fence once, refused: attempt 2, attempt 3, the string "1" and a missing attempt — each naming the once fence alone', [{ run_attempt: 2 }, { run_attempt: 3 }, { run_attempt: '1' }, { run_attempt: undefined }].map(fenced), [['once'], ['once'], ['once'], ['once']]);
    t('⛔ fence failed, refused: still in progress, completed with success, completed cancelled, completed with no conclusion — each naming the failed fence alone', [{ status: 'in_progress', conclusion: null }, { conclusion: 'success' }, { conclusion: 'cancelled' }, { conclusion: null }].map(fenced), [['failed'], ['failed'], ['failed'], ['failed']]);
    const all = rerunFailedFenceFailures({ path: '.github/workflows/release.yml', event: 'push', run_attempt: 2, status: 'completed', conclusion: 'success' });
    t('every failing fence is named in ONE pass, and the sentence quotes what the run read beside what the relay re-runs', [all.map((f) => f.fence), rerunFailedFenceText(all).includes('fence `once`: the run reads 2'), rerunFailedFenceText(all).includes('"push"'), rerunFailedFenceText(all).split('; ').length], [['workflow', 'event', 'once', 'failed', 'head'], true, true, 5]);
    // The read-back's judgment, on the measured attempts (jobs by name and state, as the attempts endpoint lists them).
    const attempt1 = [
      { id: 119611140808, name: 'Test Core (3/6)', run_attempt: 1, status: 'completed', conclusion: 'failure' },
      { id: 119611140839, name: 'Test Core (1/6)', run_attempt: 1, status: 'completed', conclusion: 'success' },
      { id: 119611142366, name: 'Console Pin Gate', run_attempt: 1, status: 'completed', conclusion: 'skipped' },
      { id: 119617410962, name: 'Test Core', run_attempt: 1, status: 'completed', conclusion: 'failure' },
    ];
    const failed = failedJobNames(attempt1);
    t('the baseline: the jobs attempt 1 failed, by name — the shard and the aggregate that needs it; a pass or a skip is not one', failed, ['Test Core (3/6)', 'Test Core']);
    // A run GitHub calls `cancelled`: what it wrote on the cancelled jobs' check runs, as the annotations endpoint answers it.
    const said = (...messages) => messages.map((message) => ({ path: '.github', annotation_level: 'failure', message }));
    const LIMIT = 'The job has exceeded the maximum execution time of 30m0s';
    const REPLACED = 'Canceling since a higher priority waiting request for ci-CI-pull_request-47463 exists';
    const PERSON = 'The run was canceled by @octocat.';
    const STOPPED = 'The operation was canceled.';
    t('what ended a cancelled job: its time limit with the machine lost (run 53187290245) and alive (53157802495); a newer run (52994602797); a person; no annotation; a text that only quotes the limit', [said(LIMIT), said(LIMIT, STOPPED), said(REPLACED, STOPPED), said(PERSON), [], said(`log: ${LIMIT}`)].map(rerunCancelKind), ['limit', 'limit', 'replaced', 'person', 'unexplained', 'unexplained']);
    t('⛔ …a job that names its limit AND a newer run or a person is not at its limit, in either order', [said(LIMIT, REPLACED), said(REPLACED, LIMIT), said(LIMIT, PERSON)].map(rerunCancelKind), ['replaced', 'replaced', 'person']);
    const LIMITED = { id: 164710927415, name: 'Test UI (10/16)', kind: 'limit' };
    const causesOf = (...kinds) => kinds.map((kind, i) => ({ id: i + 1, name: `job ${i + 1}`, kind }));
    const cancelledWith = (causes, patch = {}, pull = PULL, later = []) => rerunFailedFenceFailures({ ...MEASURED, conclusion: 'cancelled', ...patch }, pull, REPO, causes && { causes, later });
    t('fence failed, accepted: a run that reads cancelled where its one cancelled job, or every one of them, was ended by its own time limit', [cancelledWith([LIMITED]), cancelledWith(causesOf('limit', 'limit', 'limit'))], [[], []]);
    t('⛔ fence failed, refused: cancelled by a newer run, by a person, for no reason on record; a limit beside any of them; no cancelled job; the causes not read — each naming the failed fence alone', [causesOf('replaced'), causesOf('person'), causesOf('unexplained'), causesOf('limit', 'replaced'), causesOf('person', 'limit'), causesOf('limit', 'unexplained'), [], null].map((causes) => cancelledWith(causes).map((f) => f.fence)), Array(8).fill(['failed']));
    t('…the refusal says which kind of cancel it saw, and on which job', [rerunFailedFenceText(cancelledWith([{ ...LIMITED }, { id: 2, name: 'Lint UI', kind: 'replaced' }])).includes('conclusion cancelled: 1 job(s) ended by its own time limit (Test UI (10/16)) and 1 job(s) replaced by a newer run (Lint UI)'), rerunFailedFenceText(cancelledWith(causesOf('person'))).includes('cancelled by a person (job 1)'), rerunFailedFenceText(cancelledWith(null)).includes('conclusion cancelled: why was not read')], [true, true, true]);
    t('⛔ …and a time limit opens no other fence, nor another conclusion: attempt 2, a push run, a stale head, a run still going, one that succeeded', [cancelledWith([LIMITED], { run_attempt: 2 }), cancelledWith([LIMITED], { event: 'push' }), cancelledWith([LIMITED], {}, { ...PULL, head: { sha: MOVED } }), cancelledWith([LIMITED], { status: 'in_progress' }), cancelledWith([LIMITED], { conclusion: 'success' })].map((fs) => fs.map((f) => f.fence)), [['once'], ['event'], ['head'], ['failed'], ['failed']]);
    t('⛔ …refused as well where a later run stands on the head, named, and where that was not read', [[8], null].map((later) => cancelledWith([LIMITED], {}, PULL, later).map((f) => [f.fence, f.got.includes('and a later run on its head (8)')])), [[['failed', true]], [['failed', false]]]);
    const failedWith = (cancel) => rerunFailedFenceFailures(MEASURED, PULL, REPO, cancel).map((f) => [f.fence, f.got]);
    t('⛔ …a run that reads failure is refused for both as well, and passes where no later run stands there', [failedWith({ causes: [], later: [8] }), failedWith(null), failedWith(ALONE)], [[['failed', 'status completed, conclusion failure, and a later run on its head (8)']], [['failed', 'status completed, conclusion failure, and whether a later run stands on its head was not read']], []]);
    const cutJobs = [{ id: LIMITED.id, name: LIMITED.name, status: 'completed', conclusion: 'cancelled' }, { id: 5, name: 'Test UI', status: 'completed', conclusion: 'failure' }, { id: 6, name: 'Lint UI', status: 'completed', conclusion: 'cancelled' }, { id: 7, name: 'Build Core', status: 'completed', conclusion: 'success' }];
    t('the baseline counts a job at its limit beside one that failed, and no job cancelled for another reason', [failedJobNames(cutJobs, [LIMITED, { id: 6, name: 'Lint UI', kind: 'replaced' }]), failedJobNames(cutJobs)], [['Test UI (10/16)', 'Test UI'], ['Test UI']]);
    const causesRead = [];
    const reader = (answers) => async (path) => { causesRead.push(path); return { detail: '', ...(answers[Number(/check-runs\/(\d+)\//.exec(path)[1])] ?? { status: 404, json: null }) }; };
    const read = await rerunCancelCauses(REPO, cutJobs, reader({ [LIMITED.id]: { status: 200, json: said(LIMIT) }, 6: { status: 200, json: said(REPLACED) } }));
    t("why each cancelled job ended is read on that job's own check run, one read each, and on no other job", [read, causesRead], [{ causes: [LIMITED, { id: 6, name: 'Lint UI', kind: 'replaced' }] }, [LIMITED.id, 6].map((id) => `/repos/${REPO}/check-runs/${id}/annotations?per_page=100`)]);
    const unreadable = [];
    for (const answer of [{ status: 403, json: { message: 'Resource not accessible by integration' } }, { status: 0, json: null }, { status: 200, json: null }, { status: 200, json: Array(100).fill(said(LIMIT)[0]) }]) unreadable.push(await rerunCancelCauses(REPO, [cutJobs[0]], reader({ [LIMITED.id]: answer })));
    t('⛔ annotations that are refused, never answered, malformed or a full page are a failed read naming the job, never a cause', unreadable.map((r) => ['causes' in r, r.fail?.includes('why `Test UI (10/16)` was cancelled could not be read')]), Array(4).fill([false, true]));
    // The runs on one head, as the workflow's run list answers them: run 53212721342 and the earlier 53207869854 beside it.
    const OURS = { id: 53212721342, workflow_id: 224644133, head_sha: HEAD, conclusion: 'cancelled', run_started_at: '2027-01-01T22:57:01Z' };
    const startedAt = (id, run_started_at) => ({ id, run_started_at });
    const listOf = (...runs) => ({ status: 200, json: { total_count: runs.length, workflow_runs: runs } });
    const asked = [];
    const later = (answer, run = OURS) => rerunLaterRuns(REPO, run, async (path) => { asked.push(path); return { detail: '', ...answer }; });
    t('the later runs on the head: none, an earlier one, a newer one, an OLDER one re-run since, one started in the same second', [await later(listOf(OURS)), await later(listOf(OURS, startedAt(53207869854, '2027-01-01T22:15:17Z'))), await later(listOf(startedAt(8, '2027-01-02T00:29:24Z'), OURS)), await later(listOf(OURS, startedAt(53207869854, '2027-01-01T23:30:00Z'))), await later(listOf(OURS, startedAt(9, OURS.run_started_at)))], [{ later: [] }, { later: [] }, { later: [8] }, { later: [53207869854] }, { later: [9] }]);
    t('…asked once each, of the run\'s own workflow, pull request runs on its head alone', [...new Set(asked)], [`/repos/${REPO}/actions/workflows/224644133/runs?event=pull_request&head_sha=${HEAD}&per_page=100`]);
    t('⛔ a list refused, never answered, malformed, cut short, without the run itself, or with no start time is a failed read, never "none"', (await Promise.all([{ status: 403, json: { message: 'Forbidden' } }, { status: 0, json: null }, { status: 200, json: {} }, { status: 200, json: { total_count: 2, workflow_runs: [OURS] } }, listOf(startedAt(7, '2027-01-01T20:00:00Z')), listOf(OURS, { id: 7 })].map((a) => later(a)))).map((r) => ['later' in r, r.fail?.includes('whether a later run stands on head 25b3a6c4bf could not be read')]), Array(6).fill([false, true]));
    const both = reader({ [LIMITED.id]: { status: 200, json: said(LIMIT) } });
    const whole = async (path) => (path.includes('/check-runs/') ? both(path) : { detail: '', ...listOf(OURS) });
    t('the whole reading: the causes and the later runs, on a run that reads cancelled and on one that reads failure; a failed read of either is the answer', [await rerunCancelReading(REPO, OURS, [cutJobs[0]], whole), await rerunCancelReading(REPO, { ...OURS, conclusion: 'failure' }, [cutJobs[0]], whole), Object.keys(await rerunCancelReading(REPO, OURS, [cutJobs[0]], reader({}))), Object.keys(await rerunCancelReading(REPO, { ...OURS, conclusion: 'failure' }, [], async () => ({ status: 403, json: null, detail: '' })))], [{ causes: [LIMITED], later: [] }, { causes: [LIMITED], later: [] }, ['fail'], ['fail']]);
    const rerunMoment = [
      { id: 119642047246, name: 'Test Core (3/6)', run_attempt: 2, status: 'queued', conclusion: null },
      { id: 119642048282, name: 'Test Core (1/6)', run_attempt: 2, status: 'completed', conclusion: 'success' },
    ];
    const landed = rerunFailedReadBack({ failed, run: { run_attempt: 2 }, jobs: rerunMoment });
    t('⭐ lands: attempt 2, the failed shard queued, the aggregate not listed yet — NAMED, never failed; the line names the new attempt and its job id', [landed.ok, landed.pending, landed.notListed, rerunFailedLandedText(landed)], [true, false, ['Test Core'], 'attempt 2 · re-run: `Test Core (3/6)` job 119642047246 queued · not listed yet: `Test Core` (a job is listed when its needs finish)']);
    t('…and in_progress lands as queued does', rerunFailedReadBack({ failed, run: { run_attempt: 2 }, jobs: [{ ...rerunMoment[0], status: 'in_progress' }] }).ok, true);
    const notYet = rerunFailedReadBack({ failed, run: { run_attempt: 1 }, jobs: rerunMoment });
    t('⛔ a read that does not see attempt 2 is not a landing — pending inside the window, and its reason names the attempt read', [notYet.ok, notYet.pending, notYet.why.includes('run_attempt 1, not 2')], [false, true, true]);
    const carried = rerunFailedReadBack({ failed, run: { run_attempt: 2 }, jobs: [{ ...rerunMoment[0], status: 'completed', conclusion: 'failure' }] });
    t('⛔ a failed job listed completed in attempt 2 was not re-run as asked — not a landing and not pending: a FAILED action naming the job', [carried.ok, carried.pending, carried.why.includes('`Test Core (3/6)` (job 119642047246) completed failure')], [false, false, true]);
    t('…a failed job still waiting, or none of them listed yet, is pending — re-read, never landed early', [rerunFailedReadBack({ failed, run: { run_attempt: 2 }, jobs: [{ ...rerunMoment[0], status: 'waiting' }] }), rerunFailedReadBack({ failed, run: { run_attempt: 2 }, jobs: [rerunMoment[1]] })].map((v) => [v.ok, v.pending]), [[false, true], [false, true]]);
    // Every other actions path stays refused, by no row reachable, and a payload naming one as an op writes nothing.
    const others = ['runs/7/rerun', 'jobs/7/rerun', 'runs/7/cancel', 'runs/7/force-cancel', 'runs/7', 'runs/7/logs', 'runs/7/attempts/1/logs', 'runs/7/rerun-failed-jobs/x', 'runs/x/rerun-failed-jobs', 'caches', 'caches/7', 'artifacts', 'artifacts/7', 'secrets/X', 'secrets/public-key', 'variables', 'variables/X'];
    t('⛔ still refused: the whole-run re-run, a job re-run, cancel, force-cancel, delete, logs, caches, artifacts, secrets and variables — each caught by a refused family', others.filter((tail) => !REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/${REPO}/actions/${tail}`))), []);
    t('⛔ …with zero writes: a payload naming any of them as an op is refused as no op the relay executes', ['run_rerun', 'job_rerun', 'run_cancel', 'run_delete', 'cache_delete', 'artifact_delete', 'secret_set', 'variable_set'].map((op) => refuses(one({ op, run_id: 7 }), 'is not an op the relay executes')), [true, true, true, true, true, true, true, true]);
  }

  // ── the version_pr_runs_approve row — `version-pr-runs.mjs`'s battery ───────
  versionPrRunsTableBattery({ t, battery, OPS, REFUSED_PATH_FAMILIES, validatePayload, tokenPermissionsOf, outputLine, refuses, fixturePayload });

  // ── the dead-letter — `dead-letter.mjs`'s battery ─────────────────────────
  await deadLetterTableBattery({ t, battery, validatePayload, fixturePayload, refuses, main, EXIT_OK, EXIT_REFUSED });

  // ── the pr_enqueue_front row ──────────────────────────────────────────────
  battery("the pr_enqueue_front row: pull and expected_head_sha, a full sha, and nothing that widens them; ONE enqueuePullRequest mutation with jump true and the expected head, the pull's node id read first; a stroke of exactly that one action; merge-queues write minted for that stroke and EMPTY for every other, through the workflow's own input; contents and workflows its literal alsoSpends; the fences on the pull and its queue named and left to the executor");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const spec = OPS.pr_enqueue_front;
    const jump = (extra = {}) => ({ op: 'pr_enqueue_front', pull: 3686, expected_head_sha: SHA, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    t('the row: pull and expected_head_sha required, approval_comment the one optional key (the SIZE lift\'s carried approval), spending merge-queues, contents and workflows its alsoSpends, travelling alone, reaching no second repository', [spec.required, spec.optional, spec.permission, spec.alsoSpends, spec.alone, spec.secondRepo ?? null], [['pull', 'expected_head_sha'], ['approval_comment'], 'merge-queues', ['contents', 'workflows'], true, null]);
    const req = spec.requests(jump(), REPO);
    t('its one request is the enqueuePullRequest mutation with jump true and expectedHeadOid, behind the pull\'s node id, carrying the pull and head the executor fences and reads back — and no landed state, since the answer is a queue entry', [req.length, req[0].verb, req[0].path, req[0].graphql.mutation, req[0].graphql.query === ENQUEUE_FRONT_MUTATION, ENQUEUE_FRONT_MUTATION.includes('jump: true'), ENQUEUE_FRONT_MUTATION.includes('expectedHeadOid: $head'), req[0].graphql.pull, req[0].graphql.landed ?? null, req[0].enqueueFront, spec.requests(jump({ approval_comment: 77 }), REPO)[0].enqueueFront.approvalComment], [1, 'POST', '/graphql', 'enqueuePullRequest', true, true, true, 3686, null, { pull: 3686, expectedHeadSha: SHA, approvalComment: null }, 77]);
    const ok = validatePayload(one(jump()));
    t('accepted: the minimal stroke, whose normalised action is op, pull and expected_head_sha alone', [ok.ok, ok.payload?.actions[0]], [true, { op: 'pr_enqueue_front', pull: 3686, expected_head_sha: SHA }], ok.errors.join(' | '));
    t('⛔ refused: a missing expected_head_sha or pull — the head the seat accepted is named on every request, never defaulted', [refuses(one({ op: 'pr_enqueue_front', pull: 1 }), 'actions[0].expected_head_sha is required by `pr_enqueue_front`'), refuses(one({ op: 'pr_enqueue_front', expected_head_sha: SHA }), 'actions[0].pull is required by `pr_enqueue_front`')], [true, true]);
    t('⛔ refused: a short or upper-case head — a full lowercase sha, judged here before the dispatch', [refuses(one(jump({ expected_head_sha: SHA.slice(0, 7) })), 'actions[0].expected_head_sha'), refuses(one(jump({ expected_head_sha: SHA.toUpperCase() })), 'actions[0].expected_head_sha')], [true, true]);
    t('⛔ refused BY NAME: jump, position, solo, branch or a second pull beside them — no request-time key widens the fences', ['jump', 'position', 'solo', 'branch', 'pulls'].map((key) => refuses(one(jump({ [key]: 1 })), `actions[0].${key} is not a key \`pr_enqueue_front\` takes`)), [true, true, true, true, true]);
    t('⛔ fence alone, refused: beside the landing pair and two of them — each stroke refused naming the action that does not belong', [
      refuses(fixturePayload({ actions: [{ op: 'pr_ready', pull: 3686 }, jump()] }), 'actions[0] is `pr_ready` in a stroke that carries a `pr_enqueue_front`'),
      refuses(fixturePayload({ actions: [jump(), { op: 'automerge_enable', pull: 3686 }] }), 'actions[1] is `automerge_enable` in a stroke that carries a `pr_enqueue_front`'),
      refuses(fixturePayload({ actions: [jump(), jump({ pull: 3730 })] }), 'a stroke carries exactly ONE `pr_enqueue_front` and nothing else'),
    ], [true, true, true]);
    const stroke = ok.payload;
    t('fence grant, accepted side: its stroke mints the five literal grants plus merge-queues write, for ONE repository, and the GitHub output says so', stroke ? [tokenPermissionsOf(stroke), tokenRepositoriesOf(stroke), outputLine(stroke, 'permission_merge_queues'), outputLine(stroke, 'permission_actions')] : 'refused', [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'merge-queues': 'write' }, [REPO], 'permission_merge_queues=write', 'permission_actions=']);
    const plain = validatePayload(fixturePayload()).payload;
    const landing = validatePayload(fixturePayload({ actions: [{ op: 'pr_ready', pull: 1 }, { op: 'automerge_enable', pull: 1 }] })).payload;
    t('⛔ fence grant, refused side: a comment stroke and the back-of-queue landing pair write an EMPTY permission_merge_queues — the grant is this row\'s and the dequeue\'s alone', [outputLine(plain, 'permission_merge_queues'), outputLine(landing, 'permission_merge_queues'), OP_NAMES.filter((op) => OPS[op].permission === 'merge-queues')], ['permission_merge_queues=', 'permission_merge_queues=', ['pr_enqueue_front', 'pr_dequeue']]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const workflowText = readFileSync(resolve(repoRoot, '.github/workflows/fleet-write.yml'), 'utf8');
    t('fleet-write.yml mints permission-merge-queues from the validator\'s permission_merge_queues output, once, and never as a literal', [[...workflowText.matchAll(/^\s+permission-merge-queues:\s*\$\{\{\s*steps\.validate\.outputs\.permission_merge_queues\s*\}\}\s*$/gm)].length, /^\s+permission-merge-queues:\s*write\s*$/m.test(workflowText)], [1, false]);
    t('the fences this file cannot see are the executor\'s, named once in the op table: open, ready, head, release, governed, size, queue, one-jump', ENQUEUE_FRONT_FENCES.map((f) => f.fence), ['open', 'ready', 'head', 'release', 'governed', 'size', 'queue', 'one-jump']);
  }

  // ── the pr_dequeue row ────────────────────────────────────────────────────
  battery("the pr_dequeue row: pull, expected_head_sha, a cause from the closed three and a bounded reason, and nothing that widens them; ONE dequeuePullRequest mutation behind the pull's node id; a stroke of exactly that one action; merge-queues write minted for that stroke, EMPTY for every other; contents, issues and pull-requests its literal alsoSpends; the fences on the pull, its queue and the cause named and left to the executor");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const spec = OPS.pr_dequeue;
    const out = (extra = {}) => ({ op: 'pr_dequeue', pull: 3591, expected_head_sha: SHA, cause: 'conflict', reason: 'conflicts with main at the shared changeset', ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    t('the row: pull, expected_head_sha, cause and reason required, nothing optional, spending merge-queues, contents, issues and pull-requests its alsoSpends, travelling alone, reaching no second repository', [spec.required, spec.optional, spec.permission, spec.alsoSpends, spec.alone, spec.secondRepo ?? null], [['pull', 'expected_head_sha', 'cause', 'reason'], [], 'merge-queues', ['contents', 'issues', 'pull-requests'], true, null]);
    const req = spec.requests(out(), REPO);
    t('its one request is the dequeuePullRequest mutation behind the pull\'s node id, carrying the pull, head, cause and reason the executor fences, writes into the audit comment and reads back — no landed state, the answer is a queue entry', [req.length, req[0].verb, req[0].path, req[0].graphql.mutation, req[0].graphql.query === DEQUEUE_MUTATION, DEQUEUE_MUTATION.includes('dequeuePullRequest(input: { id: $id })'), req[0].graphql.pull, req[0].graphql.landed ?? null, req[0].dequeue], [1, 'POST', '/graphql', 'dequeuePullRequest', true, true, 3591, null, { pull: 3591, expectedHeadSha: SHA, cause: 'conflict', reason: 'conflicts with main at the shared changeset' }]);
    const ok = validatePayload(one(out()));
    t('accepted: each of the three causes, the normalised action carrying exactly the four keys', [...DEQUEUE_CAUSES.map((cause) => validatePayload(one(out({ cause }))).ok), Object.keys(ok.payload?.actions[0] ?? {})], [true, true, true, ['op', 'pull', 'expected_head_sha', 'cause', 'reason']], ok.errors.join(' | '));
    t('the causes are the queue card\'s three, closed', [...DEQUEUE_CAUSES], ['conflict', 'own-failure', 'seat-asks']);
    t('⛔ refused: a cause outside the three — a flake, a speed-up, a free word or `stopped-job`, which only its workflow names, never dequeues', ['flake', 'faster', 'other', '', 'stopped-job'].map((cause) => refuses(one(out({ cause })), 'actions[0].cause')), [true, true, true, true, true]);
    t('⛔ refused: a missing cause, reason, head or pull — each named', ['cause', 'reason', 'expected_head_sha', 'pull'].map((key) => { const a = out(); delete a[key]; return refuses(one(a), `actions[0].${key} is required by \`pr_dequeue\``); }), [true, true, true, true]);
    t('⛔ refused: a reason over its bound, a short head', [refuses(one(out({ reason: 'x'.repeat(MAX_DEQUEUE_REASON_BYTES + 1) })), 'actions[0].reason'), refuses(one(out({ expected_head_sha: SHA.slice(0, 7) })), 'actions[0].expected_head_sha')], [true, true]);
    t('⛔ refused BY NAME: jump, branch, body or a second pull — no request-time key widens the fences', ['jump', 'branch', 'body', 'pulls'].map((key) => refuses(one(out({ [key]: 1 })), `actions[0].${key} is not a key \`pr_dequeue\` takes`)), [true, true, true, true]);
    t('⛔ alone, refused: beside a comment, beside the jump and two of them', [
      refuses(fixturePayload({ actions: [{ op: 'comment', issue: 3591, body: 'x' }, out()] }), 'actions[0] is `comment` in a stroke that carries a `pr_dequeue`'),
      refuses(fixturePayload({ actions: [out(), { op: 'pr_enqueue_front', pull: 3591, expected_head_sha: SHA }] }), 'pr_enqueue_front'),
      refuses(fixturePayload({ actions: [out(), out({ pull: 3592 })] }), 'a stroke carries exactly ONE `pr_dequeue` and nothing else'),
    ], [true, true, true]);
    const stroke = ok.payload;
    t('grant, accepted side: its stroke mints the five literal grants plus merge-queues write, for ONE repository', stroke ? [tokenPermissionsOf(stroke), tokenRepositoriesOf(stroke), outputLine(stroke, 'permission_merge_queues')] : 'refused', [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'merge-queues': 'write' }, [REPO], 'permission_merge_queues=write']);
    t('the fences this file cannot see are the executor\'s, named once in the op table: open, head, release, queue, queued, cause', DEQUEUE_FENCES.map((f) => f.fence), ['open', 'head', 'release', 'queue', 'queued', 'cause']);
  }

  // ── the hierarchy rows ────────────────────────────────────────────────────
  battery("the hierarchy rows: sub_issue_add and sub_issue_remove name a parent and a child by NUMBER — two different positive integers and nothing that widens them; one POST to the parent's sub_issues and one DELETE to its sub_issue, the body left to the executor; issues write, riding any stroke on the literal grants; the fences on the two cards, each accepted and refused — an issue on the repository, never a pull or a transferred card, the child free of any other parent or listed by this one; and the read-back's judgment by the child's id");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const one = (action) => fixturePayload({ actions: [action] });
    // The measured parent and child (2026-10-29, read-only): #26709 answered to #27293, which listed it by its REST id.
    const PARENT = 27293;
    const CHILD = 26709;
    const CHILD_ID = 6060227467;
    const add = (extra = {}) => ({ op: 'sub_issue_add', issue: PARENT, sub_issue: CHILD, ...extra });
    const remove = (extra = {}) => ({ op: 'sub_issue_remove', issue: PARENT, sub_issue: CHILD, ...extra });
    // The row and its one request, for each of the two.
    t('the rows: issue and sub_issue required and nothing optional, both integer fields, distinct, spending issues as their permission and nothing beside it, never alone, reaching no second repository, with no closed inputs', ['sub_issue_add', 'sub_issue_remove'].map((op) => [OPS[op].required, OPS[op].optional, OPS[op].distinct, OPS[op].permission, OPS[op].alsoSpends ?? null, OPS[op].alone ?? false, OPS[op].secondRepo ?? null, OPS[op].closedInputs ?? null]).concat([[FIELDS.issue, FIELDS.sub_issue]]), [[['issue', 'sub_issue'], [], ['issue', 'sub_issue'], 'issues', null, false, null, null], [['issue', 'sub_issue'], [], ['issue', 'sub_issue'], 'issues', null, false, null, null], [{ kind: 'int' }, { kind: 'int' }]]);
    const addReq = OPS.sub_issue_add.requests(add(), REPO);
    const removeReq = OPS.sub_issue_remove.requests(remove(), REPO);
    t("sub_issue_add's one request is POST /repos/{repo}/issues/{parent}/sub_issues carrying NO body of the payload's — the executor sends { sub_issue_id } from the child's own answer — and the parent and child it fences and reads back", [addReq.length, addReq[0].verb, addReq[0].path, 'body' in addReq[0], addReq[0].subIssue], [1, 'POST', `/repos/${REPO}/issues/${PARENT}/sub_issues`, false, { mode: 'add', parent: PARENT, child: CHILD }]);
    t("sub_issue_remove's one request is DELETE /repos/{repo}/issues/{parent}/sub_issue — the platform's singular path — the same way", [removeReq.length, removeReq[0].verb, removeReq[0].path, 'body' in removeReq[0], removeReq[0].subIssue], [1, 'DELETE', `/repos/${REPO}/issues/${PARENT}/sub_issue`, false, { mode: 'remove', parent: PARENT, child: CHILD }]);
    t('…neither path reaches a refused family, reads an earlier answer or carries a placeholder brace, and the two modes are exactly add and remove', [[...addReq, ...removeReq].filter((r) => REFUSED_PATH_FAMILIES.some((re) => re.test(r.path)) || r.fromAnswer !== undefined || /[{}]/.test(r.path)).map((r) => r.path), [...SUB_ISSUE_MODES]], [[], ['add', 'remove']]);
    // Accepted, and refused by value and by key.
    const ok = [validatePayload(one(add())), validatePayload(one(remove()))];
    t('accepted: the minimal strokes, whose normalised actions are op, issue and sub_issue alone', ok.map((v) => [v.ok, v.payload?.actions[0]]), [[true, add()], [true, remove()]], ok.flatMap((v) => v.errors).join(' | '));
    t('⛔ refused: sub_issue as a numeric string, zero, a negative, a float or an object — the integer kind, judged here', [String(CHILD), 0, -1, 1.5, { number: CHILD }].map((sub_issue) => refuses(one(add({ sub_issue })), 'actions[0].sub_issue must be a positive integer')), [true, true, true, true, true]);
    t('⛔ refused: a missing sub_issue or a missing issue, on either row — both are named on every request, never defaulted', [refuses(one({ op: 'sub_issue_add', issue: PARENT }), 'actions[0].sub_issue is required by `sub_issue_add`'), refuses(one({ op: 'sub_issue_remove', sub_issue: CHILD }), 'actions[0].issue is required by `sub_issue_remove`')], [true, true]);
    t('⛔ refused BY NAME: a sub_issue_id, the replace_parent flag, a pull or a body beside the two numbers — no request-time key carries an id or moves a child', ['sub_issue_id', 'replace_parent', 'pull', 'body'].map((key) => refuses(one(add({ [key]: key === 'replace_parent' ? true : key === 'body' ? 'b' : 1 })), `actions[0].${key} is not a key \`sub_issue_add\` takes (it takes issue, sub_issue)`)), [true, true, true, true]);
    t('⛔ refused: one issue as both parent and child, on either row, naming the two keys', [refuses(one(add({ sub_issue: PARENT })), 'actions[0].sub_issue is 27293, the same as issue — `sub_issue_add` links two different issues'), refuses(one(remove({ sub_issue: PARENT })), 'actions[0].sub_issue is 27293, the same as issue — `sub_issue_remove` links two different issues')], [true, true]);
    t('…and a pair the field kind already refused is not judged twice: "7" and "7" read as two kind errors, no sameness sentence', validatePayload(one(add({ issue: '7', sub_issue: '7' }))).errors.map((e) => e.includes('the same as')), [false, false]);
    // The grant: issues write, the literal one — the rows ride any stroke, and the mint widens nothing.
    const mixed = validatePayload(fixturePayload({ actions: [{ op: 'comment', issue: PARENT, body: 'b' }, add(), remove({ sub_issue: 26702 }), { op: 'labels_add', issue: PARENT, labels: ['epic'] }] }));
    t('a stroke carrying both rows beside a comment and a label is accepted — no alone — and mints the five literal grants for ONE repository, permission_actions EMPTY', [mixed.ok, mixed.payload ? tokenPermissionsOf(mixed.payload) : null, mixed.payload ? tokenRepositoriesOf(mixed.payload) : null, mixed.payload ? outputLine(mixed.payload, 'permission_actions') : null], [true, { issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read' }, [REPO], 'permission_actions='], mixed.errors.join(' | '));
    // The fences on the two cards — the roster, then each accepted and refused on the executor's reads.
    t('the fences: parent and child on both rows, free on the add alone, listed on the remove alone', SUB_ISSUE_FENCES.map((f) => [f.fence, [...f.modes]]), [['parent', ['add', 'remove']], ['child', ['add', 'remove']], ['free', ['add']], ['listed', ['remove']]]);
    const card = (number, extra = {}) => ({ status: 200, json: { id: number === CHILD ? CHILD_ID : 6081407279, number, repository_url: `https://api.github.com/repos/${REPO}`, ...extra } });
    const NO_PARENT = { status: 404, json: { message: 'No parent issue found' } };
    const listOf = (...ids) => ({ items: ids.map((id) => ({ id })) });
    const ctx = (mode, patch = {}) => ({ mode, repo: REPO, parentNumber: PARENT, childNumber: CHILD, parent: card(PARENT), child: card(CHILD), ...(mode === 'add' ? { childParent: NO_PARENT } : { list: listOf(6060051871, CHILD_ID) }), ...patch });
    const fenced = (c) => subIssueFenceFailures(c).map((f) => f.fence);
    t('accepted: an add whose child answers 404 to its parent read, and a remove whose child the parent lists by id — every fence holds', [fenced(ctx('add')), fenced(ctx('remove'))], [[], []]);
    t('⛔ fence parent and child, refused: a pull request, a transferred card and an unread one — each naming its own fence alone', [fenced(ctx('add', { parent: card(PARENT, { pull_request: { url: 'x' } }) })), fenced(ctx('add', { parent: card(PARENT, { repository_url: `https://api.github.com/repos/${TARGET_OWNER}/cloud` }) })), fenced(ctx('add', { child: { status: 404, json: { message: 'Not Found' } } })), fenced(ctx('add', { child: card(CHILD, { id: '6060227467' }) }))], [['parent'], ['parent'], ['child'], ['child']]);
    t('…and the sentences say why: a pull request, the repository it answers from now, an id that cannot be sent', [subIssueCardFailure(card(PARENT, { pull_request: {} }), REPO, PARENT), subIssueCardFailure(card(PARENT, { repository_url: `https://api.github.com/repos/${TARGET_OWNER}/cloud`, number: 41 }), REPO, PARENT), subIssueCardFailure(card(CHILD, { id: null }), REPO, CHILD)], [`#${PARENT} is a pull request — only an issue is a parent or a sub-issue`, `#${PARENT} no longer answers from ${REPO}: it answers from ${TARGET_OWNER}/cloud as #41 — transferred`, `#${CHILD} answers with no integer id, so no sub_issue_id can be sent for it`]);
    const here = { status: 200, json: { id: 6081407279, number: PARENT, repository_url: `https://api.github.com/repos/${REPO}` } };
    const elsewhere = { status: 200, json: { id: 1, number: 27000, repository_url: `https://api.github.com/repos/${REPO}` } };
    t('fence free: a child already under THIS parent holds — the measured no-op — and is the one shape subIssueAlreadyHere answers true', [fenced(ctx('add', { childParent: here })), subIssueAlreadyHere(ctx('add', { childParent: here })), subIssueAlreadyHere(ctx('add')), subIssueAlreadyHere(ctx('add', { childParent: elsewhere }))], [[], true, false, false]);
    t('⛔ fence free, refused: a child under ANOTHER parent (named, never moved), a parent read that answers neither a parent nor 404, and one not taken', [subIssueFenceFailures(ctx('add', { childParent: elsewhere }))[0]?.got, fenced(ctx('add', { childParent: { status: 503, json: { message: 'down' } } })), fenced(ctx('add', { childParent: undefined }))], [`#${CHILD} is already a sub-issue of ${REPO}#27000 — remove it there first (a sub_issue_remove), the relay never moves it`, ['free'], ['free']]);
    t('⛔ fence listed, refused: a child the parent does not list, a list that could not be read whole, and a list not taken', [subIssueFenceFailures(ctx('remove', { list: listOf(6060051871) }))[0]?.got, subIssueFenceFailures(ctx('remove', { list: { fail: 'the list hit its cap' } }))[0]?.got, fenced(ctx('remove', { list: undefined }))], [`#${PARENT}'s sub-issue list (1) does not list #${CHILD} (id ${CHILD_ID})`, 'the list hit its cap', ['listed']]);
    t('each mode judges its own fence alone: an add never reads the list, a remove never reads the parent of its child', [fenced({ ...ctx('add'), list: { fail: 'x' } }), fenced({ ...ctx('remove'), childParent: elsewhere })], [[], []]);
    const all = subIssueFenceFailures(ctx('add', { parent: card(PARENT, { pull_request: {} }), child: { status: 404, json: {} }, childParent: undefined }));
    t('every failing fence is named in ONE pass, and the sentence quotes what was read beside what the relay links', [all.map((f) => f.fence), subIssueFenceText(all).split('; ').length, subIssueFenceText(all).startsWith(`fence \`parent\`: #${PARENT} is a pull request`)], [['parent', 'child', 'free'], 3, true]);
    // The read-back's judgment, on the measured list.
    const listed = listOf(6060227467, 6060051871, 6060244604).items;
    t('⭐ the read-back: an add lands when the list lists the child\'s id, a remove when it no longer does — and each is pending otherwise, naming the id', [subIssueReadBack({ mode: 'add', childId: CHILD_ID, items: listed }).ok, subIssueReadBack({ mode: 'add', childId: CHILD_ID, items: listed.slice(1) }), subIssueReadBack({ mode: 'remove', childId: CHILD_ID, items: listed.slice(1) }).ok, subIssueReadBack({ mode: 'remove', childId: CHILD_ID, items: listed }).why], [true, { ok: false, listed: false, count: 2, why: `the parent's sub-issue list (2) does not list the child's id ${CHILD_ID}` }, true, `the parent's sub-issue list (3) still lists the child's id ${CHILD_ID}`]);
    t('…judged by the REST id, never the number, and never for a mode it does not know', [subIssueReadBack({ mode: 'add', childId: CHILD_ID, items: [{ id: 1, number: CHILD }] }).ok, subIssueReadBack({ mode: 'move', childId: CHILD_ID, items: listed }).ok], [false, false]);
    t('the landed rows name the link as the list reads it back, a no-op saying nothing was sent', [subIssueLandedText({ mode: 'add', parentNumber: PARENT, childNumber: CHILD, childId: CHILD_ID, count: 3 }), subIssueLandedText({ mode: 'add', parentNumber: PARENT, childNumber: CHILD, childId: CHILD_ID, count: 3, noop: true }).startsWith('no-op, nothing sent: '), subIssueLandedText({ mode: 'remove', parentNumber: PARENT, childNumber: CHILD, childId: CHILD_ID, count: 2 })], [`#${CHILD} (id ${CHILD_ID}) is a sub-issue of #${PARENT} · its list reads 3 sub-issue(s)`, true, `#${CHILD} (id ${CHILD_ID}) is no longer a sub-issue of #${PARENT} · its list reads 2 sub-issue(s)`]);
  }

  // ── the event file ────────────────────────────────────────────────────────
  battery("the event file: the workflow carries client_payload in no step's env, and the payload is read from GITHUB_EVENT_PATH");
  {
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const workflowText = readFileSync(resolve(repoRoot, '.github/workflows/fleet-write.yml'), 'utf8');
    t('⛔ no step env of fleet-write.yml carries client_payload — GitHub prints a step\'s env into the public run log', payloadInStepEnv(workflowText), []);
    const OLD = ['      - name: Validate', '        env:', '          FLEET_WRITE_PAYLOAD: ${{ toJSON(github.event.client_payload) }}', '        run: node x.mjs', '      - name: Execute', '        env: { P: "${{ github.event.client_payload.actions }}" }'].join('\n');
    t('positive control: the reader finds the old step env and an inline one — so the empty list above is a measurement', payloadInStepEnv(OLD), ['          FLEET_WRITE_PAYLOAD: ${{ toJSON(github.event.client_payload) }}', '        env: { P: "${{ github.event.client_payload.actions }}" }']);
    const named = workflowText.split('\n').filter((l) => !/^\s*#/.test(l) && /client_payload|FLEET_WRITE_PAYLOAD/.test(l));
    t('…and the one live line that names client_payload is the run name, reading the request id alone', named, ["run-name: 'fleet-write ${{ github.event.client_payload.request_id }}'"]);
    const runs = [...workflowText.matchAll(/^\s+run:\s*(.*?)\s*$/gm)].map((m) => m[1]);
    t('the validate step reads the event file and the execute step reads it too, with no payload flag beside it', runs, ['node scripts/pm/fleet-write/validate.mjs --from-event --github-output', 'node scripts/pm/fleet-write/execute.mjs']);
    const event = { action: 'fleet-write', client_payload: fixturePayload(), sender: { login: 'os-dev-a' } };
    t('readEventPayload returns the event\'s client_payload, as the runner wrote it', readEventPayload({ [EVENT_PATH_ENV]: '/e.json' }, () => JSON.stringify(event)), fixturePayload());
    const SECRET = 'EVENT TEXT MARKER, never quoted';
    const unread = [() => '{', () => JSON.stringify({ x: SECRET }), () => JSON.stringify({ client_payload: SECRET })].map((read) => {
      try {
        readEventPayload({ [EVENT_PATH_ENV]: '/e.json' }, read);
        return 'read';
      } catch (e) {
        return e.message.includes(SECRET) || e.message.includes('{') ? 'quoted' : 'refused';
      }
    });
    t('⛔ a file that is not JSON, an event with no client_payload and one whose client_payload is not an object are refused — the sentence quotes none of the file', unread, ['refused', 'refused', 'refused']);
  }

  // ── the advisory rows ─────────────────────────────────────────────────────
  battery("the advisory rows: advisory_report, advisory_create, advisory_collaborators_add, advisory_versions and advisory_state — closed keys, a malformed id, package or versions entry refused before any request, a refusal that names the key and the byte count and never echoes a value, published reached by advisory_state alone, from draft alone and through the versions fence; one request each, the draft's and the versions' bodies naming no state and the two other PATCH bodies left to the executor; each a stroke of its own, repository-advisories write minted for it and EMPTY for every other; the bare collection reached by the draft's POST alone and every other security-advisories path refused; the fences, the transitions, the merge and the five read-backs, printing nothing of an answer but the id, the state, the logins and counts");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    // The ten rows spending repository-advisories: the five that write here, the two that read, the two sealed to the relay's note key and the severity (their own batteries below).
    const ADVISORY_OPS = ['advisory_report', 'advisory_create', 'advisory_collaborators_add', 'advisory_versions', 'advisory_state', 'advisory_read', 'advisory_list', 'advisory_note', 'advisory_rewrite', 'advisory_severity'];
    const report = (extra = {}) => ({ op: 'advisory_report', summary: 'A short summary.', description: 'What, where, how to reproduce.', ...extra });
    const draft = (extra = {}) => ({ op: 'advisory_create', summary: 'A short summary.', description: 'What, where, how to reproduce.', packages: ['@objectstack/rest'], ...extra });
    const add = (extra = {}) => ({ op: 'advisory_collaborators_add', ghsa_id: GHSA, collaborators: ['os-dev-a'], ...extra });
    const move = (to = 'draft', extra = {}) => ({ op: 'advisory_state', ghsa_id: GHSA, advisory_state: to, ...extra });
    const setv = (extra = {}) => ({ op: 'advisory_versions', ghsa_id: GHSA, versions: [VERSION], ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const errorsOf = (action) => validatePayload(one(action)).errors;
    // Spaces and punctuation: prose, never a login's, an id's, a state's or a weakness id's shape.
    const PROSE = 'ADVISORY PROSE MARKER, in the wrong key';
    /** A second release line of the same package — a package may take one entry per line it was fixed on. */
    const LINE_17 = Object.freeze({ package: '@objectstack/rest', vulnerable_version_range: '>= 17.0.0, < 17.9.4', patched_versions: '17.9.4' });
    // The rows and their requests.
    t('the rows: report takes summary and description, optionally severity and cwe_ids; the draft the same plus packages; the other three take ghsa_id with collaborators, versions — optionally drop — or advisory_state, the read ghsa_id with public_key — optionally page — the listing public_key alone, the note and the rewrite ghsa_id with sealed_note, and the severity ghsa_id with severity; all ten spend repository-advisories alone — the eight that write at write, the two that read at read — travel alone, reach no second repository and close no inputs', ADVISORY_OPS.map((op) => [OPS[op].required, OPS[op].optional, OPS[op].permission, OPS[op].grant ?? null, OPS[op].alsoSpends ?? null, OPS[op].alone, OPS[op].secondRepo ?? null, OPS[op].closedInputs ?? null]), [[['summary', 'description'], ['severity', 'cwe_ids'], 'repository-advisories', null, null, true, null, null], [['summary', 'description', 'packages'], ['severity', 'cwe_ids'], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'collaborators'], [], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'versions'], ['drop'], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'advisory_state'], [], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'public_key'], ['page'], 'repository-advisories', 'read', null, true, null, null], [['public_key'], [], 'repository-advisories', 'read', null, true, null, null], [['ghsa_id', 'sealed_note'], [], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'sealed_note'], [], 'repository-advisories', null, null, true, null, null], [['ghsa_id', 'severity'], [], 'repository-advisories', null, null, true, null, null]]);
    t('the fields: summary and description byte-capped strings — 1024 and the body cap; severity GitHub\'s four, quiet; cwe_ids a quiet capped list of CWE ids; ghsa_id its own kind; collaborators a quiet login list capped like assignees; advisory_state a quiet enum of draft, closed and published — by the maintainer\'s ruling no state is refused by name any more', [FIELDS.summary, FIELDS.description.max === FIELDS.body.max, [...FIELDS.severity.values], FIELDS.severity.quiet, [FIELDS.cwe_ids.kind, FIELDS.cwe_ids.max, FIELDS.cwe_ids.shape === CWE_ID_SHAPE, FIELDS.cwe_ids.quiet], FIELDS.ghsa_id, [FIELDS.collaborators.max === FIELDS.assignees.max, FIELDS.collaborators.itemMax === FIELDS.assignees.itemMax, FIELDS.collaborators.shape === LOGIN_SHAPE, FIELDS.collaborators.quiet], [[...FIELDS.advisory_state.values], FIELDS.advisory_state.quiet, Object.keys(FIELDS.advisory_state.named)]], [{ kind: 'str', max: MAX_ADVISORY_SUMMARY_BYTES }, true, ['critical', 'high', 'medium', 'low'], true, ['list', 10, true, true], { kind: 'ghsa' }, [true, true, true, true], [['draft', 'closed', 'published'], true, []]]);
    const filed = OPS.advisory_report.requests(report(), REPO);
    const filedFull = OPS.advisory_report.requests(report({ severity: 'high', cwe_ids: ['CWE-79', 'CWE-352'] }), REPO);
    t('advisory_report is ONE POST to the reports endpoint whose body is the summary and description, plus severity and cwe_ids when sent — and no other key', [filed.length, filed[0].verb, filed[0].path, filed[0].body, Object.keys(filedFull[0].body), ADVISORY_REPORTS_PATH_SHAPE.test(filed[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(filed[0].path)).map(String)], [1, 'POST', `/repos/${REPO}/security-advisories/reports`, { summary: 'A short summary.', description: 'What, where, how to reproduce.' }, ['summary', 'description', 'severity', 'cwe_ids'], true, []]);
    t('the packages field: a quiet list of npm package names, capped at ten and at the registry\'s 214 characters, shaped by NPM_PACKAGE_SHAPE; the ecosystem the draft names is npm alone', [FIELDS.packages.kind, FIELDS.packages.max, MAX_ADVISORY_PACKAGES, FIELDS.packages.itemMax, MAX_NPM_PACKAGE_CHARS, FIELDS.packages.shape === NPM_PACKAGE_SHAPE, FIELDS.packages.quiet, ADVISORY_CREATE_ECOSYSTEM], ['list', 10, 10, 214, 214, true, true, 'npm']);
    const created = OPS.advisory_create.requests(draft(), REPO);
    const createdFull = OPS.advisory_create.requests(draft({ packages: ['@objectstack/rest', 'hotcrm'], severity: 'high', cwe_ids: ['CWE-79'] }), REPO);
    t('⭐ advisory_create is ONE POST to the bare collection — the create of a DRAFT — whose body is the summary, the description and one vulnerabilities entry per package naming the npm ecosystem and the name alone, plus severity and cwe_ids when sent; no state, no version range, no credit, no CVSS vector, no CVE id and no private fork', [created.length, created[0].verb, created[0].path, created[0].body, Object.keys(createdFull[0].body), createdFull[0].body.vulnerabilities, created[0].advisoryCreate, ADVISORY_CREATE_PATH_SHAPE.test(created[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(created[0].path)).map(String)], [1, 'POST', `/repos/${REPO}/security-advisories`, { summary: 'A short summary.', description: 'What, where, how to reproduce.', vulnerabilities: [{ package: { ecosystem: 'npm', name: '@objectstack/rest' } }] }, ['summary', 'description', 'vulnerabilities', 'severity', 'cwe_ids'], [{ package: { ecosystem: 'npm', name: '@objectstack/rest' } }, { package: { ecosystem: 'npm', name: 'hotcrm' } }], true, true, []]);
    t('…the collection shape is the bare path alone: a trailing slash, a query, an advisory\'s path, the reports endpoint and a path under a second segment are not it', ['/repos/o/r/security-advisories/', '/repos/o/r/security-advisories?state=draft', `/repos/o/r/security-advisories/${GHSA}`, '/repos/o/r/security-advisories/reports', '/repos/o/r/x/security-advisories', '/orgs/o/security-advisories'].filter((path) => ADVISORY_CREATE_PATH_SHAPE.test(path)), []);
    const patched = OPS.advisory_collaborators_add.requests(add({ collaborators: ['a', 'B'] }), REPO);
    const moved = OPS.advisory_state.requests(move('closed'), REPO);
    t("the two id rows are ONE PATCH of one advisory's path each, carrying NO body of the payload's — the executor sends { collaborating_users } or { state } after its own GET — and the id with the logins or the state asked for", [patched.length, patched[0].verb, patched[0].path, 'body' in patched[0], patched[0].advisoryCollaborators, moved.length, moved[0].verb, moved[0].path, 'body' in moved[0], moved[0].advisoryState], [1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, false, { ghsaId: GHSA, add: ['a', 'B'] }, 1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, false, { ghsaId: GHSA, to: 'closed' }]);
    t('the versions field: its own kind, quiet, at most ten entries — a package may take one per release line — each exactly package, vulnerable_version_range and patched_versions, a patched list of at most five', [FIELDS.versions, MAX_ADVISORY_VERSION_ENTRIES, [...ADVISORY_VERSION_KEYS], MAX_ADVISORY_PATCHED_VERSIONS], [{ kind: 'versions', max: 10, quiet: true }, 10, ['package', 'vulnerable_version_range', 'patched_versions'], 5]);
    t('the drop field: a quiet list of npm package names capped like a draft\'s packages, shaped by NPM_PACKAGE_SHAPE; the versions row alone takes it, and holds it disjoint from the packages its versions set; no other row declares disjointPackages', [FIELDS.drop.kind, FIELDS.drop.max === MAX_ADVISORY_PACKAGES, FIELDS.drop.itemMax === MAX_NPM_PACKAGE_CHARS, FIELDS.drop.shape === NPM_PACKAGE_SHAPE, FIELDS.drop.quiet, OP_NAMES.filter((op) => OPS[op].optional.includes('drop') || OPS[op].required.includes('drop')), OP_NAMES.filter((op) => OPS[op].disjointPackages).map((op) => [op, [...OPS[op].disjointPackages]])], ['list', true, true, true, true, ['advisory_versions'], [['advisory_versions', ['drop', 'versions']]]]);
    const dropping = OPS.advisory_versions.requests(setv({ versions: [VERSION], drop: ['hotcrm', '@objectstack/client'] }), REPO);
    t("⭐ a drop NEVER reaches the body: the PATCH is still { vulnerabilities } of the entries alone, and the drop rides the descriptor, a copy, for the executor's fence and read-back", [dropping.length, Object.keys(dropping[0].body), dropping[0].body.vulnerabilities.length, JSON.stringify(dropping[0].body).includes('hotcrm'), dropping[0].advisoryVersions], [1, ['vulnerabilities'], 1, false, { ghsaId: GHSA, versions: [VERSION], drop: ['hotcrm', '@objectstack/client'] }]);
    const versioned = OPS.advisory_versions.requests(setv({ versions: [VERSION, LINE_17] }), REPO);
    t("⭐ advisory_versions is ONE PATCH of one advisory's path whose body is { vulnerabilities } and NOTHING else — per entry the npm ecosystem, the name, the range and the patched versions, no vulnerable function, no state, no summary or description — and the id with the entries for the executor's fences and read-back", [versioned.length, versioned[0].verb, versioned[0].path, Object.keys(versioned[0].body), versioned[0].body.vulnerabilities, versioned[0].body.vulnerabilities.map((v) => [Object.keys(v), Object.keys(v.package)]), versioned[0].advisoryVersions, REFUSED_PATH_FAMILIES.filter((re) => re.test(versioned[0].path)).length], [1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, ['vulnerabilities'], [{ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0' }, { package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: '>= 17.0.0, < 17.9.4', patched_versions: '17.9.4' }], [0, 1].map(() => [['package', 'vulnerable_version_range', 'patched_versions'], ['ecosystem', 'name']]), { ghsaId: GHSA, versions: [VERSION, LINE_17] }, 0]);
    t("…and the publish is advisory_state's ONE PATCH, its body left to the executor like every state's: the descriptor names the id and published", OPS.advisory_state.requests(move('published'), REPO).map((r) => [r.verb, r.path, 'body' in r, r.advisoryState]), [['PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, false, { ghsaId: GHSA, to: 'published' }]]);
    // Accepted.
    const acceptedActions = [report(), report({ severity: 'low', cwe_ids: ['CWE-79'] }), draft(), draft({ packages: ['@objectstack/rest', 'hotcrm', 'create-objectstack'], severity: 'critical', cwe_ids: ['CWE-863'] }), add(), setv(), setv({ versions: [VERSION, LINE_17, { package: 'hotcrm', vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0' }] }), setv({ drop: ['hotcrm'] }), setv({ versions: [VERSION, { package: 'hotcrm', vulnerable_version_range: '>= 17.0.0-rc.6, < 18.6.0', patched_versions: '18.6.0' }], drop: ['@objectstack/client', 'create-objectstack'] }), move('draft'), move('closed'), move('published')];
    const accepted = acceptedActions.map((a) => validatePayload(one(a)));
    t('accepted: a report and a draft with and without their optional keys, the collaborators, versions for one entry and for two lines of one package beside another package, versions with a drop of one package and of two beside a pre-release bound, and each of the three states — each normalised to exactly what was sent', accepted.map((v) => [v.ok, v.payload?.actions[0]]), acceptedActions.map((a) => [true, a]), accepted.flatMap((v) => v.errors).join(' | '));
    const sentEntry = { ...VERSION };
    const normalised = validatePayload(one(setv({ versions: [sentEntry] }))).payload;
    t('…and a normalised entry is a copy: the payload that travels shares no object with the action it judged', [normalised?.actions[0].versions[0] === sentEntry, normalised?.actions[0].versions[0]], [false, VERSION]);
    // The versions entries, judged by value — each refusal naming the entry and the key, ⛔ never the value.
    const spelled = (range, patched) => validatePayload(one(setv({ versions: [{ package: '@objectstack/rest', vulnerable_version_range: range, patched_versions: patched }] }))).ok;
    const goodSpellings = [['< 1.0.1', '1.0.1'], ['<= 18.2.0', '18.3.0'], ['= 1.0.0', '1.0.1'], ['> 2.0.0', '1.9.9'], ['>= 3.0.0', '2.9.0'], ['>= 1.0.0, < 1.0.1', '1.0.1'], ['> 0.9.0, <= 1.0.0', '1.0.1, 2.0.0'], ['>= 1.0.0, < 999999.0.0', '0.9.0, 999999.0.0'], ['>= 17.0.0-rc.6, < 18.6.0', '18.6.0'], ['>= 3.4.0-rc.0, <= 3.4.9', '3.4.10'], ['< 19.0.0-next.1', '19.0.0'], ['= 16.0.0-rc-1', '16.0.0'], ['>= 1.0.0-alpha, < 1.0.0', '1.0.0'], ['>= 1.0.0-rc.2, < 1.0.0-rc.10', '1.0.0'], ['> 2.0.0-beta.1.x-y.0, <= 2.0.0-beta.2', '2.0.0']];
    t("⭐ accepted spellings: one comparator of each operator, a lower bound then an upper bound — GitHub's own example spelling among them — and one or more patched versions outside the range; a pre-release as either bound or as one comparator — rc, next, a hyphenated rc-1, a bare word, a numeric run compared as a number (rc.2 below rc.10), four identifiers — GitHub's own guide's example among them", goodSpellings.filter(([r, p]) => !spelled(r, p)), []);
    const badRanges = ['>=1.0.0', '>=  1.0.0', 'v1.0.0', '< v1.0.0', '1.0.0', '^1.0.0', '~1.0.0', '< 1.0', '< 1.0.0+build', '< 1.0.0-rc.1+build', '< 1.0.0-', '< 1.0.0-rc.', '< 1.0.0-rc..1', '< 1.0.0-01', '< 1.0.0-rc.01', '< 1.0.0-rc_1', '< 1.0.0-rc 1', '< 1.0.0-a.b.c.d.e', `< 1.0.0-${'a'.repeat(21)}`, '< 1.0.0-rc.1234567', '< 01.0.0', '< 1.0.0 ', ' < 1.0.0', '<= 1.0.0, >= 0.5.0', '>= 1.0.0,< 2.0.0', '>= 1.0.0 < 2.0.0', '>= 1.0.0, < 2.0.0, < 3.0.0', '= 1.0.0, < 2.0.0', '< 1.0.0 || > 2.0.0', '< 1234567.0.0', '', 7, null, ['< 1.0.0']];
    t('⛔ ranges refused, naming vulnerable_version_range: no space or two, a v prefix, a bare version, a caret or tilde, two parts, a build tag on a release or a pre-release, a pre-release that is empty, ends on a dot, has an empty identifier, a leading zero in a numeric identifier, an underscore or a space, five identifiers, a 21-character identifier or a seven-digit number, a leading zero, stray spaces, an upper bound first, a missing space or comma, three comparators, an equality in a pair, an or-range, a seven-digit part, empty, a number, null and an array', badRanges.filter((range) => !refuses(one(setv({ versions: [{ ...VERSION, vulnerable_version_range: range }] })), 'actions[0].versions[0].vulnerable_version_range must be one comparator')).map(String), []);
    t('⛔ …and a pair whose bounds do not rise — equal, or falling — is refused naming it, by semver precedence: a release above its own pre-release, rc.10 above rc.2 as numbers, equal pre-releases, and rc above beta as words', [['>= 2.0.0, < 1.0.0', '2.1.0'], ['>= 1.0.0, <= 1.0.0', '1.0.1'], ['>= 18.0.0, < 18.0.0-rc.1', '18.0.1'], ['>= 1.0.0-rc.10, < 1.0.0-rc.2', '1.0.0'], ['>= 1.0.0-rc.1, < 1.0.0-rc.1', '1.0.0'], ['>= 1.0.0-rc, < 1.0.0-beta', '1.0.0']].map(([r, p]) => errorsOf(setv({ versions: [{ ...VERSION, vulnerable_version_range: r, patched_versions: p }] }))), [0, 1, 2, 3, 4, 5].map(() => ['actions[0].versions[0].vulnerable_version_range has a lower bound that is not below its upper bound']));
    const badPatched = ['>= 18.3.0', '18.3', 'v18.3.0', '18.3.0,18.4.0', '18.3.0 , 18.4.0', '18.3.0-rc.1', '18.3.0, 18.4.0, 18.5.0, 18.6.0, 18.7.0, 18.8.0', '', 18, null];
    t('⛔ patched versions refused, naming patched_versions: an operator, two parts, a v prefix, a missing space or a stray one, a pre-release, six versions, empty, a number and null', badPatched.filter((patched) => !refuses(one(setv({ versions: [{ ...VERSION, patched_versions: patched }] })), 'actions[0].versions[0].patched_versions must be one to 5 release versions')).map(String), []);
    t('⛔ …a pre-release patched version is refused saying so by name — a pre-release is a range bound only — and a release patched version inside a range with a pre-release lower bound is refused as inside it, by precedence, while one at its exclusive upper bound passes', [errorsOf(setv({ versions: [{ ...VERSION, patched_versions: '18.3.0-rc.1' }] }))[0]?.includes('a pre-release is a range bound only, never a patched version'), errorsOf(setv({ versions: [{ ...VERSION, vulnerable_version_range: '>= 17.0.0-rc.6, < 18.6.0', patched_versions: '17.0.0' }] })), errorsOf(setv({ versions: [{ ...VERSION, vulnerable_version_range: '>= 17.0.0-rc.6, < 17.0.0', patched_versions: '17.0.0' }] }))], [true, ["actions[0].versions[0].patched_versions names 1 version(s) inside the entry's own vulnerable_version_range — a patched version is never a vulnerable one"], []]);
    t('⛔ …a version named twice, and a patched version INSIDE its own range — the classic swap — refused naming it, the version never', [errorsOf(setv({ versions: [{ ...VERSION, patched_versions: '18.3.0, 18.3.0' }] })), errorsOf(setv({ versions: [{ ...VERSION, patched_versions: '18.2.0' }] })), errorsOf(setv({ versions: [{ ...VERSION, vulnerable_version_range: '>= 18.0.0, < 18.3.0', patched_versions: '17.9.4, 18.3.0, 18.2.9' }] }))], [['actions[0].versions[0].patched_versions names a version twice'], ["actions[0].versions[0].patched_versions names 1 version(s) inside the entry's own vulnerable_version_range — a patched version is never a vulnerable one"], ["actions[0].versions[0].patched_versions names 1 version(s) inside the entry's own vulnerable_version_range — a patched version is never a vulnerable one"]]);
    t('⛔ entries refused: none, eleven, one twice, an entry that is a string, an array or null, one missing each key, one carrying vulnerable_functions, an ecosystem or a state, and a package that is no npm name — a name with a version after it, an uppercase name, a URL', [[], Array.from({ length: 11 }, (_, i) => ({ ...VERSION, vulnerable_version_range: `< ${i + 1}.0.0`, patched_versions: `${i + 1}.0.0` })), [VERSION, { ...VERSION }], ['x'], [[VERSION]], [null], [{ package: VERSION.package, patched_versions: '18.3.0' }], [{ package: VERSION.package, vulnerable_version_range: '<= 18.2.0' }], [{ vulnerable_version_range: '<= 18.2.0', patched_versions: '18.3.0' }], [{ ...VERSION, vulnerable_functions: ['f'] }], [{ ...VERSION, ecosystem: 'npm' }], [{ ...VERSION, state: 'published' }], [{ ...VERSION, package: 'hotcrm@1.0.0' }], [{ ...VERSION, package: 'React' }], [{ ...VERSION, package: 'https://npmjs.com/hotcrm' }]].filter((versions) => !refuses(one(setv({ versions })), 'actions[0].versions')).length, 0);
    t('…each refusal names WHAT is wrong in its own words: the cap, the duplicate, an entry that is no object, a missing key, a key no entry takes, a package that is no npm name', [errorsOf(setv({ versions: Array.from({ length: 11 }, () => VERSION) })), errorsOf(setv({ versions: [VERSION, { ...VERSION }] })), errorsOf(setv({ versions: ['x'] })), errorsOf(setv({ versions: [{ package: VERSION.package, patched_versions: '18.3.0' }] })), errorsOf(setv({ versions: [{ ...VERSION, vulnerable_functions: ['f'] }] })), errorsOf(setv({ versions: [{ ...VERSION, package: 'React' }] }))], [['actions[0].versions names 11 entries, over its cap of 10'], ['actions[0].versions names an entry twice'], ['actions[0].versions[0] must be an object of package, vulnerable_version_range, patched_versions, got a string of 1 byte(s)'], ['actions[0].versions[0] has no vulnerable_version_range — an entry carries all three'], ['actions[0].versions[0] carries vulnerable_functions — an entry is exactly package, vulnerable_version_range, patched_versions'], ['actions[0].versions[0].package must be an npm package name, got a string of 5 byte(s) that is not one — not echoed']]);
    t('the release versions compare by number, part by part, and a range holds a version only when every comparator does', [compareAdvisoryVersions('18.10.0', '18.9.9') > 0, compareAdvisoryVersions('1.0.0', '1.0.0'), compareAdvisoryVersions('0.9.9', '1.0.0') < 0, advisoryRangeComparators('>= 17.0.0, < 17.9.4'), ['16.9.9', '17.0.0', '17.9.3', '17.9.4'].map((v) => inAdvisoryRange(v, advisoryRangeComparators('>= 17.0.0, < 17.9.4'))), advisoryRangeComparators('>=17.0.0'), advisoryRangeComparators(null)], [true, 0, true, [{ op: '>=', version: '17.0.0' }, { op: '<', version: '17.9.4' }], [false, true, true, false], null, null]);
    const ladder = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1-0', '1.0.1'];
    t("⭐ pre-releases compare by semver precedence — the specification's own ladder, each strictly below the next, a pre-release below its release — and a pre-release lower bound holds its rc, the release after it and nothing before it", [ladder.slice(1).map((v, i) => compareAdvisoryVersions(ladder[i], v) < 0 && compareAdvisoryVersions(v, ladder[i]) > 0), compareAdvisoryVersions('17.0.0-rc-1', '17.0.0-rc-1'), ['17.0.0-rc.5', '17.0.0-rc.6', '17.0.0-rc.10', '17.0.0', '18.5.9', '18.6.0-rc.1', '18.6.0'].map((v) => inAdvisoryRange(v, advisoryRangeComparators('>= 17.0.0-rc.6, < 18.6.0'))), [ADVISORY_BOUND_VERSION_SHAPE.test('17.0.0-rc.6'), ADVISORY_BOUND_VERSION_SHAPE.test('17.0.0+b'), ADVISORY_VERSION_SHAPE.test('17.0.0-rc.6')]], [ladder.slice(1).map(() => true), 0, [false, true, true, true, true, true, false], [true, false, false]]);
    // The drop, judged by value — one refusal per bad input, each naming the key and a position, ⛔ never a name.
    t('⛔ drop refused, one refusal each in its own words: an entry that is no npm name, a name the versions also set, an empty list, a name twice, eleven names, a string and an entry that is an object', [errorsOf(setv({ drop: ['React'] })), errorsOf(setv({ versions: [VERSION, { ...VERSION, package: 'hotcrm', vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0' }], drop: ['create-objectstack', '@objectstack/rest', 'hotcrm'] })), errorsOf(setv({ drop: [] })), errorsOf(setv({ drop: ['hotcrm', 'hotcrm'] })), errorsOf(setv({ drop: Array.from({ length: 11 }, (_, i) => `p${i}`) })), errorsOf(setv({ drop: 'hotcrm' })), errorsOf(setv({ drop: [{ name: 'hotcrm' }] }))], [['actions[0].drop[0] must be an npm package name, got a string of 5 byte(s) that is not one — not echoed'], ['actions[0].drop: drop[1], drop[2] name a package versions also sets — a package is either dropped or set, never both; not echoed'], ['actions[0].drop must name at least one item'], ['actions[0].drop names an item twice'], ['actions[0].drop names 11 items, over its cap of 10'], ['actions[0].drop must be an array of strings, got string'], ['actions[0].drop[0] must be a non-empty string, got an object']]);
    t('⛔ …the overlap names one position in the singular and NO package name, and is judged only once both keys are admitted — a refused versions list leaves it unjudged', [errorsOf(setv({ drop: ['@objectstack/rest'] })), errorsOf(setv({ drop: ['@objectstack/rest'] })).some((e) => e.includes('objectstack/rest')), errorsOf(setv({ versions: [{ ...VERSION, vulnerable_version_range: '<=18.2.0' }], drop: ['@objectstack/rest'] })).filter((e) => e.startsWith('actions[0].drop')), advisoryDropOverlap(['a', 'b', 'c'], [{ package: 'c' }, null, 'b'])], [['actions[0].drop: drop[0] names a package versions also sets — a package is either dropped or set, never both; not echoed'], false, [], [2]]);
    t('⛔ a drop never empties the list: versions names at least one entry, so a drop beside an empty versions is refused there — the list the PATCH leaves is exactly the entries — and versions stays required beside a drop', [errorsOf(setv({ versions: [], drop: ['@objectstack/rest'] })), refuses(one({ op: 'advisory_versions', ghsa_id: GHSA, drop: ['hotcrm'] }), 'actions[0].versions is required')], [['actions[0].versions must name at least one entry'], true]);
    // Refused by value — and never echoed.
    const malformed = ['ghsa-abcd-2345-wxyz', 'GHSA-ABCD-2345-WXYZ', 'GHSA-abcd-2345', 'GHSA-abcd-2345-wxyz-mnop', 'GHSA-abcde-2345-wxyz', 'GHSA_abcd_2345_wxyz', 'CVE-2026-12345', `${GHSA}/cve`, `../${GHSA}`, ` ${GHSA}`, '', 17, null, [GHSA]];
    t('⛔ a malformed ghsa_id is refused before any request on all three id rows, naming the shape: a lowercase prefix, uppercase groups, too few or too many groups, a long group, another separator, a CVE id, a path suffix or prefix, a space, empty, a number, null and an array', [add, (x) => move('draft', x), setv].map((row) => malformed.filter((ghsa_id) => !refuses(one(row({ ghsa_id })), "actions[0].ghsa_id must be one repository advisory's id")).length), [0, 0, 0]);
    t("⭐ published is a value advisory_state takes, by the maintainer's ruling — no refusal at the validator, and no state refused by name any more; the move itself is fenced on the executor's own read", [errorsOf(move('published')), Object.keys(ADVISORY_REFUSED_STATES), ADVISORY_PUBLISHED_STATE], [[], [], 'published']);
    t('⛔ …and every other state is refused naming the three it may be — unknown ones fail closed: triage, open, withdrawn, a capitalised Published, empty and a number', ['triage', 'open', 'withdrawn', 'Published', '', 7].map((s) => refuses(one(move(s)), 'actions[0].advisory_state must be one of "draft", "closed", "published"')), [true, true, true, true, true, true]);
    const quietly = [
      ['advisory_state', move(PROSE)],
      ['severity', report({ severity: PROSE })],
      ['cwe_ids', report({ cwe_ids: [PROSE] })],
      ['cwe_ids', report({ cwe_ids: [{ text: PROSE }] })],
      ['collaborators', add({ collaborators: [PROSE] })],
      ['collaborators', add({ collaborators: [{ login: PROSE }] })],
      ['ghsa_id', add({ ghsa_id: PROSE })],
      ['summary', report({ summary: { text: PROSE } })],
      ['vulnerabilities', report({ vulnerabilities: [{ package: PROSE }] })],
      ['packages', draft({ packages: [PROSE] })],
      ['packages', draft({ packages: [{ name: PROSE }] })],
      ['severity', draft({ severity: PROSE })],
      ['description', draft({ description: { text: PROSE } })],
      ['vulnerabilities', draft({ vulnerabilities: [{ package: { ecosystem: 'npm', name: PROSE } }] })],
      ['versions', setv({ versions: PROSE })],
      ['versions', setv({ versions: [PROSE] })],
      ['versions', setv({ versions: [{ ...VERSION, package: PROSE }] })],
      ['versions', setv({ versions: [{ ...VERSION, vulnerable_version_range: PROSE }] })],
      ['versions', setv({ versions: [{ ...VERSION, patched_versions: PROSE }] })],
      ['versions', setv({ versions: [{ ...VERSION, [PROSE]: 'x' }] })],
      ['vulnerabilities', setv({ vulnerabilities: [{ package: { ecosystem: 'npm', name: PROSE } }] })],
      ['drop', setv({ drop: [PROSE] })],
      ['drop', setv({ drop: [{ name: PROSE }] })],
      ['drop', setv({ drop: PROSE })],
    ];
    const quiet = quietly.map(([key, action]) => {
      const errors = errorsOf(action);
      return [key, errors.length > 0, errors.some((e) => e.includes('ADVISORY PROSE')), errors.some((e) => e.includes(`actions[0].${key}`))];
    });
    t('⛔ the marker in the wrong key — a state, a severity, a weakness id, a login, an id, a package, a summary or description that is not a string, an unknown vulnerabilities key, and a versions list, entry, package, range, patched list or entry key, and a drop list or entry — on a report, a draft and the versions row, is refused naming the key, and NO refusal line carries it', quiet, quietly.map(([key]) => [key, true, false, true]));
    const long = 'é'.repeat(513);
    t('⛔ an over-cap summary or description is refused naming the key and the byte count — the text itself never', [errorsOf(report({ summary: long })), errorsOf(report({ description: `${PROSE} ${'x'.repeat(60_000)}` })).some((e) => e.includes('ADVISORY PROSE')), refuses(one(report({ description: `${PROSE} ${'x'.repeat(60_000)}` })), 'actions[0].description is 60040 bytes, over its cap of 60000')], [['actions[0].summary is 1026 bytes, over its cap of 1024'], false, true]);
    t('⛔ cwe_ids: CWE-0, a lowercase cwe-79, a six-digit id, a CVE id, an empty list, eleven ids and one twice are refused; CWE-79 and CWE-352 pass', [[['CWE-0'], ['cwe-79'], ['CWE-123456'], ['CVE-2026-1'], [], Array.from({ length: 11 }, (_, i) => `CWE-${i + 1}`), ['CWE-79', 'CWE-79']].filter((cwe_ids) => !refuses(one(report({ cwe_ids })), 'actions[0].cwe_ids')).length, validatePayload(one(report({ cwe_ids: ['CWE-79', 'CWE-352'] }))).ok], [0, true]);
    t('⛔ collaborators: a string, an empty list, eleven logins, a 40-character login, one login twice and a name that is no login are refused', [['os-dev-a'].join(), [], Array.from({ length: 11 }, (_, i) => `u${i}`), ['x'.repeat(40)], ['u', 'u'], ['not a login']].map((collaborators) => refuses(one(add({ collaborators })), 'actions[0].collaborators')), [true, true, true, true, true, true]);
    // Refused by key.
    const takes = (op) => `is not a key \`${op}\` takes (it takes ${[...OPS[op].required, ...OPS[op].optional].join(', ')})`;
    t('⛔ refused BY NAME beside a report: vulnerabilities, a CVSS vector, a private fork, a state, an id, credits, a body and collaborators — the report is its prose and its two tags', ['vulnerabilities', 'cvss_vector_string', 'start_private_fork', 'state', 'ghsa_id', 'credits', 'body', 'collaborators'].filter((key) => !refuses(one(report({ [key]: 'x' })), `actions[0].${key} ${takes('advisory_report')}`)), []);
    t('⛔ packages: a string, an empty list, eleven names, a 215-character name, one name twice, an uppercase name, a version or a range after the name, a path, a URL, a space and a bare scope are refused; a scoped and a plain name pass', [[['@objectstack/rest'].join(), [], Array.from({ length: 11 }, (_, i) => `p${i}`), ['x'.repeat(215)], ['hotcrm', 'hotcrm'], ['React'], ['hotcrm@1.0.0'], ['hotcrm <2.0.0'], ['../hotcrm'], ['https://npmjs.com/hotcrm'], ['hot crm'], ['@objectstack/']].filter((packages) => !refuses(one(draft({ packages })), 'actions[0].packages')).length, validatePayload(one(draft({ packages: ['@objectstack/rest', 'hotcrm'] }))).ok], [0, true]);
    t('⛔ refused BY NAME beside a draft: vulnerabilities, a version range, patched versions, an ecosystem, a CVSS vector, a CVE id, a private fork, a state, an id, credits, a body and collaborators — the draft is its prose, its two tags and its package names', ['vulnerabilities', 'vulnerable_version_range', 'patched_versions', 'ecosystem', 'cvss_vector_string', 'cve_id', 'start_private_fork', 'state', 'ghsa_id', 'credits', 'body', 'collaborators'].filter((key) => !refuses(one(draft({ [key]: 'x' })), `actions[0].${key} ${takes('advisory_create')}`)), []);
    t('⛔ refused BY NAME beside the two id rows: a summary, a description, a severity, a state, the other row\'s key, versions, collaborating_users, collaborating_teams, a body and an issue — an id with logins or a state, and nothing that carries content', [[add, 'advisory_state'], [(x) => move('draft', x), 'collaborators']].map(([row, other]) => ['summary', 'description', 'severity', 'state', other, 'versions', 'collaborating_users', 'collaborating_teams', 'body', 'issue'].filter((key) => !refuses(one(row({ [key]: key === 'issue' ? 7 : 'x' })), `actions[0].${key} ${takes(row({}).op)}`))), [[], []]);
    t('⛔ refused BY NAME beside the versions: a summary, a description, a severity, a state, advisory_state, collaborators, packages, vulnerabilities, vulnerable_functions, a CVE id, credits, a CVSS vector, a body and an issue — an id and its entries, and nothing that carries prose or moves the advisory', ['summary', 'description', 'severity', 'state', 'advisory_state', 'collaborators', 'packages', 'vulnerabilities', 'vulnerable_functions', 'cve_id', 'credits', 'cvss_vector_string', 'body', 'issue'].filter((key) => !refuses(one(setv({ [key]: key === 'issue' ? 7 : 'x' })), `actions[0].${key} ${takes('advisory_versions')}`)), []);
    t('⛔ refused: each required key missing — never defaulted', [refuses(one({ op: 'advisory_report', description: 'd' }), 'actions[0].summary is required'), refuses(one({ op: 'advisory_report', summary: 's' }), 'actions[0].description is required'), refuses(one({ op: 'advisory_create', summary: 's', description: 'd' }), 'actions[0].packages is required'), refuses(one({ op: 'advisory_create', description: 'd', packages: ['p'] }), 'actions[0].summary is required'), refuses(one({ op: 'advisory_collaborators_add', ghsa_id: GHSA }), 'actions[0].collaborators is required'), refuses(one({ op: 'advisory_state', ghsa_id: GHSA }), 'actions[0].advisory_state is required'), refuses(one({ op: 'advisory_state', advisory_state: 'draft' }), 'actions[0].ghsa_id is required'), refuses(one({ op: 'advisory_versions', ghsa_id: GHSA }), 'actions[0].versions is required'), refuses(one({ op: 'advisory_versions', versions: [VERSION] }), 'actions[0].ghsa_id is required')], [true, true, true, true, true, true, true, true, true]);
    // Fence: alone in its stroke.
    t('⛔ fence alone, refused: each row beside a comment, two of a kind, a report beside the collaborators it would want, a draft beside a report or the collaborators, and the versions beside the publish they precede — each naming the action that does not belong', [
      ...[report(), draft(), add(), setv(), move()].map((a) => refuses(fixturePayload({ actions: [a, { op: 'comment', issue: 7, body: 'x' }] }), `actions[1] is \`comment\` in a stroke that carries a \`${a.op}\``)),
      refuses(fixturePayload({ actions: [move('draft'), move('closed')] }), 'a stroke carries exactly ONE `advisory_state` and nothing else'),
      refuses(fixturePayload({ actions: [setv(), move('published')] }), 'in a stroke that carries a `advisory_versions`'),
      refuses(fixturePayload({ actions: [move('published'), move('published', { ghsa_id: 'GHSA-wxyz-2345-abcd' })] }), 'a stroke carries exactly ONE `advisory_state` and nothing else'),
      refuses(fixturePayload({ actions: [draft(), draft()] }), 'a stroke carries exactly ONE `advisory_create` and nothing else'),
      refuses(fixturePayload({ actions: [report(), add()] }), 'in a stroke that carries a `advisory_report`'),
      refuses(fixturePayload({ actions: [draft(), report()] }), 'in a stroke that carries a `advisory_create`'),
      refuses(fixturePayload({ actions: [draft(), add()] }), 'in a stroke that carries a `advisory_create`'),
    ], [true, true, true, true, true, true, true, true, true, true, true, true]);
    t('fence alone, accepted: each stroke of that one action passes the stroke rules — a publish is ONE advisory alone', [report(), draft(), add(), setv(), move(), move('published')].map((a) => strokeErrors(REPO, [a])), [[], [], [], [], [], []]);
    // Fence: the stroke-scoped grant.
    const GRANTED = { issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'repository-advisories': 'write' };
    t('⭐ fence grant, accepted side: each row\'s stroke — the publish\'s among them — mints the five literal grants plus repository-advisories write, never actions and never anything wider, for ONE repository, and the GitHub output spells it so', [report(), draft(), add(), setv(), move(), move('published')].map((a) => {
      const p = validatePayload(one(a)).payload;
      return p ? [tokenPermissionsOf(p), tokenRepositoriesOf(p), outputLine(p, 'permission_repository_advisories'), outputLine(p, 'permission_actions')] : 'refused';
    }), [0, 1, 2, 3, 4, 5].map(() => [GRANTED, [REPO], 'permission_repository_advisories=write', 'permission_actions=']));
    const minimalOf = {
      comment: { issue: 1, body: 'b' }, comment_edit: { comment_id: 1, body: 'b' }, labels_add: { issue: 1, labels: ['a'] }, labels_remove: { issue: 1, labels: ['a'] },
      assign: { issue: 1, assignees: ['u'] }, unassign: { issue: 1, assignees: ['u'] }, issue_patch: { issue: 1, state: 'closed' }, issue_create: { title: 't', body: 'b' },
      pr_create: { title: 't', head: 'h', base: 'main' }, pr_request_reviewers: { pull: 1, reviewers: ['u'] }, pr_update_branch: { pull: 1, expected_head_sha: SHA }, pr_ready: { pull: 1 }, pr_draft: { pull: 1 },
      automerge_enable: { pull: 1 }, automerge_disable: { pull: 1 }, pr_enqueue_front: { pull: 1, expected_head_sha: SHA }, pr_dequeue: { pull: 1, expected_head_sha: SHA, cause: 'conflict', reason: 'r' }, mailbox_branch_delete: { pull: 1, branch: 'claude/mailbox-ui-3' }, transfer: { issue: 1, target_repo: `${TARGET_OWNER}/objectui` },
      sub_issue_add: { issue: 1, sub_issue: 2 }, sub_issue_remove: { issue: 1, sub_issue: 2 },
      workflow_dispatch: { workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF }, run_rerun_failed: { run_id: 1 }, version_pr_runs_approve: { pull: 1 },
      dependabot_list: { public_key: READER.spki },
    };
    const others = OP_NAMES.filter((op) => !ADVISORY_OPS.includes(op));
    t('…the ledger of every other op, no more and no less', Object.keys(minimalOf).sort(), [...others].sort());
    const advisoryLine = (actions) => {
      const v = validatePayload(fixturePayload({ actions }));
      return v.ok ? [outputLine(v.payload, 'permission_repository_advisories'), tokenPermissionsOf(v.payload)['repository-advisories'] ?? null] : `refused: ${v.errors.join(' | ')}`;
    };
    t('⛔ fence grant, refused side: every other op — each alone in its stroke, the actions strokes among them, and the stroke of all that share one token — writes an EMPTY permission_repository_advisories and mints no such grant', [others.filter((op) => JSON.stringify(advisoryLine([{ op, ...minimalOf[op] }])) !== JSON.stringify(['permission_repository_advisories=', null])), advisoryLine(others.filter((op) => !OPS[op].secondRepo && !OPS[op].alone).map((op) => ({ op, ...minimalOf[op] })))], [[], ['permission_repository_advisories=', null]]);
    t('repository-advisories is spent by the ten rows and NOTHING else — as their permission, never as an alsoSpends', [OP_NAMES.filter((op) => OPS[op].permission === 'repository-advisories'), OP_NAMES.filter((op) => (OPS[op].alsoSpends ?? []).includes('repository-advisories'))], [ADVISORY_OPS, []]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const workflowText = readFileSync(resolve(repoRoot, '.github/workflows/fleet-write.yml'), 'utf8');
    const mintsFromOutput = [...workflowText.matchAll(/^\s+permission-repository-advisories:\s*\$\{\{\s*steps\.validate\.outputs\.permission_repository_advisories\s*\}\}\s*$/gm)].length;
    const mints = [...workflowText.matchAll(/^\s+(?:-\s+)?uses:\s*actions\/create-github-app-token@/gm)].length;
    t('⭐ the workflow mints permission-repository-advisories from the validator\'s output, never as a literal, names the expected Unexpected-input warning beside it, and has ONE mint step — no second, un-narrowed token for a refused mint to fall back to', [mintsFromOutput, /^\s+permission-repository-advisories:\s*(read|write)\s*$/m.test(workflowText), workflowText.includes("Unexpected input(s) 'permission-repository-advisories'"), mints], [1, false, true, 1]);
    // Every other advisory path stays refused, by no row reachable.
    const refusedTails = ['/', '?state=closed&per_page=100', '?state=draft', '?per_page=100', '?state=published&per_page=100', '?state=withdrawn&per_page=100', '?state=draft&per_page=30', '?state=draft&per_page=100&page=2', '?per_page=100&state=draft', '?state=draft&per_page=100&sort=updated', '?state=draft&per_page=100&direction=asc', '?state=draft&per_page=100&before=abc', '?state=draft&per_page=100&after=', '?state=draft&per_page=100&after=a+b', '?state=draft&per_page=100&after=a/b', '?state=draft&per_page=100&after=a&after=b', `?state=draft&per_page=100&after=${'a'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS + 1)}`, '?state=draft&per_page=100&state=published', '?state=Draft&per_page=100', '?state=draft&per_page=100#x', '/x', `/${GHSA}/cve`, `/${GHSA}/forks`, `/${GHSA}/`, `/${GHSA.toUpperCase()}`, '/GHSA-abcd-2345', `/${GHSA}x`, '/reports/', '/reportsx', `/reports/${GHSA}`, '/reports/x/cve', 'x'];
    t('⛔ every other security-advisories path is caught by a refused family: the collection with a trailing slash or any query but the listing page\'s own — another state, another page size, a page number, the parameters reordered, sort, direction, before, an empty, raw, repeated or over-long cursor, a second state, a fragment — anything after it but one advisory or the reports endpoint, the CVE request, the temporary fork, anything after the reports endpoint, and any id that is not exactly one advisory\'s', refusedTails.filter((tail) => !REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/${REPO}/security-advisories${tail}`))), []);
    t('…while the paths a row reaches are caught by none: the bare collection, the reports endpoint, one advisory\'s, and the listing\'s page for each listed state, first and with a cursor', ['', '/reports', `/${GHSA}`].filter((tail) => REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/${REPO}/security-advisories${tail}`))).concat(ADVISORY_LIST_STATES.flatMap((st) => [advisoryListPagePath(REPO, st), advisoryListPagePath(REPO, st, 'Y3Vyc29y+djI6/A==')]).filter((path) => REFUSED_PATH_FAMILIES.some((re) => re.test(path)))), []);
    const fillWith = { ...draft({ severity: 'critical', cwe_ids: ['CWE-79'] }), ...add(), ...setv(), ...move('closed'), public_key: READER.spki, sealed_note: NOTE_SEALED };
    const every = OP_NAMES.flatMap((op) => {
      const a = { op };
      for (const k of [...OPS[op].required, ...OPS[op].optional]) {
        const v = minimalOf[op]?.[k] ?? fillWith[k];
        if (v !== undefined) a[k] = v;
      }
      return OPS[op].requests(a, REPO).map((r) => ({ op, ...r }));
    });
    t('⛔ …and the ONLY security-advisories requests any row makes are the report\'s POST, the draft\'s POST to the bare collection, the six PATCHes of one advisory, the read\'s GET of that one advisory and the listing\'s GET of the collection — whose pages the executor spells, in the listing shape alone', every.filter((r) => r.path.includes('security-advisories')).map((r) => `${r.op} ${r.verb} ${r.path}`), [`advisory_report POST /repos/${REPO}/security-advisories/reports`, `advisory_create POST /repos/${REPO}/security-advisories`, `advisory_collaborators_add PATCH /repos/${REPO}/security-advisories/${GHSA}`, `advisory_versions PATCH /repos/${REPO}/security-advisories/${GHSA}`, `advisory_state PATCH /repos/${REPO}/security-advisories/${GHSA}`, `advisory_read GET /repos/${REPO}/security-advisories/${GHSA}`, `advisory_list GET /repos/${REPO}/security-advisories`, `advisory_note PATCH /repos/${REPO}/security-advisories/${GHSA}`, `advisory_rewrite PATCH /repos/${REPO}/security-advisories/${GHSA}`, `advisory_severity PATCH /repos/${REPO}/security-advisories/${GHSA}`]);
    // ⛔ published: reachable by no row — not as a value, not through any body.
    const everyValue = OP_NAMES.flatMap((op) =>
      [...OPS[op].required, ...OPS[op].optional]
        .filter((k) => FIELDS[k].kind === 'enum')
        .flatMap((k) =>
          FIELDS[k].values.map((value) => {
            const a = { op };
            for (const key of [...OPS[op].required, ...OPS[op].optional]) {
              const v = minimalOf[op]?.[key] ?? fillWith[key];
              if (v !== undefined) a[key] = v;
            }
            a[k] = value;
            return OPS[op].requests(a, REPO);
          }),
        ),
    );
    t("⭐ published is reached by ONE row through ONE field: advisory_state's own value — no other op takes a field that can carry it — and no request any row spells, at every enum value of every field, carries it in a path or a body: the state PATCH's body is the executor's, sent after its fences", [OP_NAMES.filter((op) => [...OPS[op].required, ...OPS[op].optional].some((k) => FIELDS[k].kind === 'enum' && FIELDS[k].values.includes('published'))), OP_NAMES.flatMap((op) => [...OPS[op].required, ...OPS[op].optional]).filter((k) => FIELDS[k].kind === 'enum' && FIELDS[k].values.includes('published')), [...every, ...everyValue.flat()].filter((r) => /publish/.test(`${r.path} ${JSON.stringify(r.body ?? null)} ${JSON.stringify(r.graphql ?? null)}`)).length, [...every, ...everyValue.flat()].filter((r) => r.advisoryState?.to === 'published').map((r) => 'body' in r)], [['advisory_state'], ['advisory_state'], 0, [false]]);
    t('the transitions: draft from triage (the accept) or closed (the reopen), closed from triage or draft, published from draft alone — frozen, nothing leaving published or withdrawn, the settable states exactly their keys, none refused by name, and the versions written in draft alone', [ADVISORY_TRANSITIONS, Object.isFrozen(ADVISORY_TRANSITIONS), Object.values(ADVISORY_TRANSITIONS).every(Object.isFrozen), Object.values(ADVISORY_TRANSITIONS).flat().filter((from) => from === 'published' || from === 'withdrawn'), [...ADVISORY_SETTABLE_STATES], Object.keys(ADVISORY_REFUSED_STATES), [...ADVISORY_VERSIONS_STATES], Object.isFrozen(ADVISORY_VERSIONS_STATES)], [{ draft: ['triage', 'closed'], closed: ['triage', 'draft'], published: ['draft'] }, true, true, [], ['draft', 'closed', 'published'], [], ['draft'], true]);
    // The fences on the advisory, judged on the executor's own read — pure here, each accepted and refused.
    const answer = (json, status = 200) => ({ status, json });
    const advisory = (extra = {}) => ({ ghsa_id: GHSA, state: 'draft', collaborating_users: [{ login: 'os-dev-a' }], summary: PROSE, description: PROSE, vulnerabilities: [{ package: { name: PROSE } }], ...extra });
    const fenced = (a, ctx = {}) => advisoryFenceFailures({ ghsaId: GHSA, answer: a, ...ctx }).map((f) => f.fence);
    // An entry as the platform answers one: the npm package, the two strings, and vulnerable_functions, empty.
    const onWire = (...entries) => advisoryVersionsOnTheWire(entries).map((v) => ({ ...v, vulnerable_functions: [] }));
    t('the open states are exactly triage and draft, frozen, and the fences are read, advisory, state, versions and notes', [[...ADVISORY_OPEN_STATES], Object.isFrozen(ADVISORY_OPEN_STATES), ADVISORY_FENCES.map((f) => f.fence)], [['triage', 'draft'], true, ['read', 'advisory', 'state', 'versions', 'notes']]);
    t('accepted: a draft and a triage advisory answering as the id the action names pass all three fences', [fenced(answer(advisory())), fenced(answer(advisory({ state: 'triage' })))], [[], []]);
    t('⛔ fence state, refused for the collaborators: published, closed, withdrawn, no state and an unknown one — each naming the state fence alone', ['published', 'closed', 'withdrawn', undefined, 'archived'].map((state) => fenced(answer(advisory({ state })))), [['state'], ['state'], ['state'], ['state'], ['state']]);
    // Versions in the row's spelling, so the publish's versions fence holds and the state fence alone decides.
    const transition = (to, from) => fenced(answer(advisory({ state: from, vulnerabilities: onWire(VERSION) })), { from: ADVISORY_TRANSITIONS[to], to }).length === 0;
    const FROM = ['triage', 'draft', 'closed', 'published', 'withdrawn'];
    t('⭐ the transitions, fenced: to draft from triage or closed; to closed from triage or draft; to published from draft alone — never from published or withdrawn', [FROM.map((from) => transition('draft', from)), FROM.map((from) => transition('closed', from)), FROM.map((from) => transition('published', from))], [[true, false, true, false, false], [true, true, false, false, false], [false, true, false, false, false]]);
    t('…and a refused transition says what it reads and what it moves from', advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ state: 'published' })), from: ADVISORY_TRANSITIONS.draft, to: 'draft' })), 'fence `state`: the advisory reads state published, and the relay writes only to a move to draft from triage or closed alone');
    t('⛔ a target the transitions do not name fails CLOSED at the state fence, whatever the advisory reads — no from-states, and the sentence says the table names no such move', [['triage', 'draft', 'closed'].map((from) => fenced(answer(advisory({ state: from })), { to: 'withdrawn' })), advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory()), to: 'withdrawn' })), Object.hasOwn(ADVISORY_TRANSITIONS, 'withdrawn')], [[['state'], ['state'], ['state']], "fence `state`: the advisory reads state draft, and the relay writes only to no move to withdrawn — the relay's transitions name none, so it fails closed", false]);
    // The versions fence: for the versions row, the whole list replaced; for a publish, the versions set first.
    const forVersions = (vulnerabilities, versions = [VERSION], state = 'draft') => fenced(answer(advisory({ state, vulnerabilities })), { from: ADVISORY_VERSIONS_STATES, versions });
    t('⭐ fence versions, accepted for the versions row: a draft listing nothing (a report accepted), listing only names (a draft as created), listing the package already set, or two packages the action names both', [forVersions([]), forVersions(null), forVersions([{ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: null, patched_versions: null, vulnerable_functions: [] }]), forVersions(onWire(VERSION)), forVersions(onWire(VERSION, { ...VERSION, package: 'hotcrm' }), [VERSION, { ...VERSION, package: 'hotcrm' }])], [[], [], [], [], []]);
    t('⛔ fence versions, refused for the versions row: a listed package the action does not name (the PATCH would drop it), an entry of another ecosystem or naming none, an entry carrying vulnerable_functions — and a closed or published advisory at the state fence', [forVersions(onWire(VERSION, { ...VERSION, package: 'hotcrm' })), forVersions([{ package: { ecosystem: 'pip', name: 'x' } }]), forVersions([{ package: { ecosystem: 'npm', name: null } }]), forVersions([{ ...onWire(VERSION)[0], vulnerable_functions: [PROSE] }]), forVersions(onWire(VERSION), [VERSION], 'closed'), forVersions(onWire(VERSION), [VERSION], 'published')], [['versions'], ['versions'], ['versions'], ['versions'], ['state'], ['state']]);
    const dropText = advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ vulnerabilities: [...onWire({ ...VERSION, package: PROSE.toLowerCase().replace(/[^a-z]/g, '') }), { package: { ecosystem: 'pip', name: PROSE }, vulnerable_functions: [PROSE] }] })), from: ADVISORY_VERSIONS_STATES, versions: [VERSION] }));
    t('…and its sentence is counts alone: what the advisory lists and why the PATCH would lose it — never a package name, a version or a function', [dropText, dropText.includes('ADVISORY'), dropText.includes('advisoryprosemarker')], ['fence `versions`: the advisory lists 2 entries: 1 entry of another ecosystem or naming no package; 1 entry carrying vulnerable_functions; 1 listed package(s) the action does not name, and the relay writes only to a list the action may replace whole — every package the advisory lists named by the action, set by versions or removed by drop, every drop a package the advisory lists, every listed entry an npm package with a name and no vulnerable_functions, which this row does not write and the PATCH would drop', false, false]);
    // The drop at the fence: a listed package removed by name; an unnamed one still refused; a drop naming none refused.
    const HOTCRM = Object.freeze({ package: 'hotcrm', vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0' });
    const CLIENT = Object.freeze({ package: '@objectstack/client', vulnerable_version_range: '< 18.3.0', patched_versions: '18.3.0' });
    const withDrop = (vulnerabilities, versions, drop) => fenced(answer(advisory({ vulnerabilities })), { from: ADVISORY_VERSIONS_STATES, versions, drop });
    t('⭐ fence versions, accepted with a drop: a listed package the action drops by name — a drop alone, a drop beside a package the action adds, two drops, and a drop of a package listed only by name (a draft as created)', [withDrop(onWire(VERSION, HOTCRM), [VERSION], ['hotcrm']), withDrop(onWire(VERSION, HOTCRM), [VERSION, CLIENT], ['hotcrm']), withDrop(onWire(VERSION, HOTCRM, CLIENT), [VERSION], ['hotcrm', '@objectstack/client']), withDrop([...onWire(VERSION), { package: { ecosystem: 'npm', name: 'hotcrm' }, vulnerable_version_range: null, patched_versions: null, vulnerable_functions: [] }], [VERSION], ['hotcrm'])], [[], [], [], []]);
    const unlistedText = advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ vulnerabilities: onWire(VERSION, HOTCRM) })), from: ADVISORY_VERSIONS_STATES, versions: [VERSION], drop: ['hotcrm', '@objectstack/client', 'create-objectstack'] }));
    t('⛔ fence versions, refused with a drop — nothing sent: a drop naming a package the advisory does not list, named by its position and never its name; and a listed package the action neither sets nor drops, still refused beside a drop of another — the silent drop stays impossible', [withDrop(onWire(VERSION), [VERSION], ['hotcrm']), withDrop(onWire(VERSION, HOTCRM, CLIENT), [VERSION], ['hotcrm']), unlistedText.includes('drop[1], drop[2] not a package it lists — a drop removes a listed package by name'), /hotcrm|objectstack\/client|create-objectstack/.test(unlistedText.split(', and the relay')[0]), advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ vulnerabilities: onWire(VERSION, HOTCRM, CLIENT) })), from: ADVISORY_VERSIONS_STATES, versions: [VERSION], drop: ['hotcrm'] })).split(', and the relay')[0]], [['versions'], ['versions'], true, false, 'fence `versions`: the advisory lists 3 entries: 1 listed package(s) the action does not name']);
    const forPublish = (vulnerabilities) => fenced(answer(advisory({ vulnerabilities })), { from: ADVISORY_TRANSITIONS.published, to: 'published' });
    t('⭐ fence versions, for a publish: accepted when every listed entry is in the row\'s spelling — one entry, or two lines of one package beside another — functions or not', [forPublish(onWire(VERSION)), forPublish(onWire(VERSION, LINE_17, { package: 'hotcrm', vulnerable_version_range: '< 2.1.0', patched_versions: '2.1.0' })), forPublish([{ ...onWire(VERSION)[0], vulnerable_functions: ['f'] }])], [[], [], []]);
    t('⛔ …refused — the versions set FIRST — when the advisory lists none, an entry has no range or patched versions (a draft as created), one is spelled otherwise, one is inside its own range, or one is another ecosystem\'s', [forPublish([]), forPublish(null), forPublish([{ package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: null, patched_versions: null, vulnerable_functions: [] }]), forPublish([{ ...onWire(VERSION)[0], vulnerable_version_range: '<=18.2.0' }]), forPublish([{ ...onWire(VERSION)[0], patched_versions: '18.1.0' }]), forPublish([...onWire(VERSION), { package: { ecosystem: 'pip', name: 'x' }, vulnerable_version_range: '< 1.0.0', patched_versions: '1.0.0' }])], [['versions'], ['versions'], ['versions'], ['versions'], ['versions'], ['versions']]);
    t('…its sentences: none listed, or how many of how many are not in the spelling — never a value', [advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ vulnerabilities: [] })), from: ['draft'], to: 'published' })), advisoryFenceText(advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ vulnerabilities: [...onWire(VERSION), { package: { ecosystem: 'npm', name: '@objectstack/rest' }, vulnerable_version_range: PROSE, patched_versions: PROSE }] })), from: ['draft'], to: 'published' })).includes(PROSE)], ["fence `versions`: the advisory lists no vulnerabilities entry, and the relay writes only to versions set first — at least one vulnerabilities entry, every one an npm package with a vulnerable_version_range and patched_versions in the versions row's spelling", false]);
    t('…and every other action passes the versions fence untouched — the collaborators, the accept, the reopen and the close, whatever the list reads', [fenced(answer(advisory())), fenced(answer(advisory({ state: 'triage' })), { from: ADVISORY_TRANSITIONS.draft, to: 'draft' }), fenced(answer(advisory({ state: 'closed' })), { from: ADVISORY_TRANSITIONS.draft, to: 'draft' }), fenced(answer(advisory()), { from: ADVISORY_TRANSITIONS.closed, to: 'closed' })], [[], [], [], []]);
    t('⛔ fence advisory, refused: an answer naming another advisory, or none', [fenced(answer(advisory({ ghsa_id: 'GHSA-wxyz-2345-abcd' }))), fenced(answer(advisory({ ghsa_id: undefined })))], [['advisory'], ['advisory']]);
    // The notes fence: a publish refused while the description still carries a seat signature line, the head of a seat note.
    const SIG = 'domain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ';
    const SECTION = (n = 1) => `${SIG}\n2026-11-12T04:0${n}:00Z\n\nNOTES MARKER: a seat's analysis ${n}`;
    const counted = [
      [`NOTES MARKER: the finder's text${ADVISORY_NOTE_SEPARATOR}${SECTION(1)}`, 1],
      [SECTION(1), 1],
      [`NOTES MARKER: text${ADVISORY_NOTE_SEPARATOR}${SECTION(1)}${ADVISORY_NOTE_SEPARATOR}${SECTION(2)}`, 2],
      [`NOTES MARKER: public text\r\n\r\n---\r\n\r\n${SIG}\r\n2026-11-12T04:00:00Z\r\n\r\nNOTES MARKER: a note saved with CRLF`, 1],
      [`NOTES MARKER: public text\n  ${SIG}\t\n 2026-11-12T04:00:00Z \n\nNOTES MARKER: a padded head`, 1],
      [`NOTES MARKER: public text\n${SIG}\nNOTES MARKER: the stamp and the blank line deleted\nmore`, 1],
      [`${SIG}\n2026-11-12T04:00Z\n\nNOTES MARKER: a minute-grain stamp`, 1],
      [`${SIG}\n2026-11-12T04:00:00Z\nNOTES MARKER: no blank line under the stamp`, 1],
      [`NOTES MARKER: public text\n\n${SIG}`, 1],
      [`NOTES MARKER: public text\n\n\n${SIG}\n2026-11-12T04:00:00Z\n\nNOTES MARKER: a blank line put above the signature`, 1],
      ['oldlane#3 · os-dev-a · session_01ABCDEFGH\n2026-11-12T04:00:00Z\n\nNOTES MARKER: a lane retired from the live list', 1],
    ];
    const clear = [
      'NOTES MARKER: the public text, no note in it',
      'NOTES MARKER: public text quoting a stamp-shaped line\n\n---\n\n2026-11-12T04:00:00Z\n\nmore public text',
      'NOTES MARKER: a hash and dots · not a signature #3 · session',
      'see issue#12 · build · release',
      '',
      null,
    ];
    t("the seat-signature count — on the signature line alone, each line trimmed: a note after the separator, alone, two of them, saved with CRLF, its head padded, its stamp or blank line edited away, its stamp at minute grain, its body deleted, and one signed in a lane retired from the live list are each counted; public text, a stamp-shaped line with no signature, signature-like punctuation and an empty or absent description are not", [counted.map(([d]) => advisoryNoteSectionCount(d)), clear.map(advisoryNoteSectionCount)], [counted.map(([, n]) => n), clear.map(() => 0)]);
    const { SEAT_SIGNATURE_LINE } = await import('../check-half-states.mjs');
    const LIVE = ['domain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ', 'triage#1 · sunhaolin · session_01ABCDEF', 'epic:#36662#3 · os-x · session_ABCDEFG', 'l2-review#12 · a-b-c · session_0123456789', 'repo:hotcrm#2 · x · session_abcdef'];
    t('the shape is a SUPERSET of the live signature check: every line SEAT_SIGNATURE_LINE accepts is counted — so retiring a lane word from that list never lets a note signed under it through', [LIVE.map((l) => SEAT_SIGNATURE_LINE.test(l)), LIVE.map((l) => advisoryNoteSectionCount(`public text\n${l}`))], [LIVE.map(() => true), LIVE.map(() => 1)]);
    const NAMED = ['repo:objectstack@os-dev-a · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ', 'security@a-b-c · a-b-c · session_0123456789', 'epic:#36662@os-x · os-x · session_ABCDEFG', 'repo:objectstack@os-dev-a · os-dev-b · session_01ABCDEFGHJKMNPQRSTVWXYZ'];
    t('⭐ …and of BOTH seat marks: a note signed `LANE@ACCOUNT` (ruling record 7249169754) is counted as the `LANE#N` one is, that seat under another account — which no reader takes for a signature — included, so no note leaves by the second mark', [NAMED.map((l) => SEAT_SIGNATURE_LINE.test(l)), NAMED.map((l) => advisoryNoteSectionCount(`public text\n${l}`)), advisoryNoteSectionCount('mail os@example · me · session_none'), advisoryNoteSectionCount('ping @os-dev-a · os-dev-a · session_01ABCDEF')], [NAMED.map(() => true), NAMED.map(() => 1), 0, 0]);
    const publishFence = (description, to = 'published') => advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ state: to === 'published' ? 'draft' : 'closed', description, vulnerabilities: onWire(VERSION) })), from: ADVISORY_TRANSITIONS[to], to });
    const noted = publishFence(`NOTES MARKER: the finder's text${ADVISORY_NOTE_SEPARATOR}${SECTION(1)}`);
    t("⛔ fence notes, judged for a publish alone: a draft whose description still carries a seat signature line is refused by the notes fence, naming the count and no byte of the text; a description that is neither text nor none is refused too; the same draft rewritten passes; a reopen to draft with a note in it is not judged by it", [noted.map((f) => f.fence), advisoryFenceText(noted).includes('still carries 1 seat signature line(s)'), advisoryFenceText(noted).includes('MARKER'), publishFence(['NOTES MARKER']).map((f) => f.fence), advisoryFenceText(publishFence({ text: 'NOTES MARKER' })).includes('is object, so it cannot be judged free of seat notes'), publishFence('NOTES MARKER: the public text').map((f) => f.fence), publishFence(null).map((f) => f.fence), publishFence(SECTION(1), 'draft').map((f) => f.fence)], [['notes'], true, false, ['notes'], true, [], [], []]);
    t('⛔ fence read, refused: a 404, a 403, an array and null — never read as an advisory, the other fences failing as not judged; for the versions row and a publish the versions fence too, and for a publish the notes fence', [...[answer({ message: 'Not Found' }, 404), answer({ message: 'Forbidden' }, 403), answer([advisory()]), answer(null)].map((a) => fenced(a)), fenced(answer(null, 404), { from: ADVISORY_VERSIONS_STATES, versions: [VERSION] }), fenced(answer(null, 404), { from: ADVISORY_TRANSITIONS.published, to: 'published' })], [...[0, 1, 2, 3].map(() => ['read', 'advisory', 'state']), ['read', 'advisory', 'state', 'versions'], ['read', 'advisory', 'state', 'versions', 'notes']]);
    const leaky = advisoryFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ ghsa_id: PROSE, state: PROSE })) });
    t('⛔ a fence sentence prints the answer\'s id and state only in their own shapes — prose in either reaches it as a placeholder, never as itself', [leaky.map((f) => f.fence), advisoryFenceText(leaky).includes(PROSE), advisoryFenceText(leaky).includes('(not an advisory id)') && advisoryFenceText(leaky).includes('(not an advisory state)')], [['advisory', 'state'], false, true]);
    // The merge: what the collaborators PATCH sends.
    t('the merge: the existing logins as listed, then each requested login missing from them — compared case-insensitively, each once, in the action\'s spelling', advisoryCollaboratorPlan({ existing: ['Alice', 'bob'], requested: ['alice', 'Carol', 'BOB', 'carol', 'dave'] }), { existing: ['Alice', 'bob'], missing: ['Carol', 'dave'], merged: ['Alice', 'bob', 'Carol', 'dave'] });
    t('…an all-present list is the no-op: nothing missing, the merged list the existing one', advisoryCollaboratorPlan({ existing: ['Alice'], requested: ['ALICE'] }), { existing: ['Alice'], missing: [], merged: ['Alice'] });
    // The read-backs: what LANDED means.
    const listed = (...logins) => answer(advisory({ collaborating_users: logins.map((login) => ({ login })) }));
    t('⭐ collaborators land when the PATCH answer lists every login sent — the added ones and the kept ones, case-insensitively', [advisoryReadBack({ existing: ['Alice'], missing: ['carol'], answer: listed('alice', 'Carol') }).ok, advisoryReadBack({ existing: [], missing: ['carol'], answer: listed('carol') }).ok], [true, true]);
    t('⛔ a login the answer lacks is not a landing, named: a requested one not added, and an existing one dropped', [advisoryReadBack({ existing: ['Alice'], missing: ['carol'], answer: listed('Alice') }).why, advisoryReadBack({ existing: ['Alice'], missing: ['carol'], answer: listed('carol') }).why], ['HTTP 200, but the answer lists Alice — carol not added', 'HTTP 200, but the answer lists carol — Alice dropped — a collaborator before this PATCH and missing from its answer']);
    t('⛔ …nor is a refused PATCH, or a 2xx whose answer is not an advisory', [advisoryReadBack({ missing: ['carol'], answer: answer({ message: 'Validation Failed' }, 422) }).why, advisoryReadBack({ missing: ['carol'], answer: answer([], 200) }).ok], ['HTTP 422', false]);
    t('⭐ a state lands only when the PATCH answer shows that state on the advisory named; another state, another id, a refusal or an answer that is no advisory is not a landing — each said in the id and the state alone', [advisoryStateReadBack({ ghsaId: GHSA, to: 'draft', answer: answer(advisory()) }).ok, advisoryStateReadBack({ ghsaId: GHSA, to: 'closed', answer: answer(advisory()) }).why, advisoryStateReadBack({ ghsaId: GHSA, to: 'draft', answer: answer(advisory({ ghsa_id: 'GHSA-wxyz-2345-abcd' })) }).why, advisoryStateReadBack({ ghsaId: GHSA, to: 'draft', answer: answer({ message: 'Forbidden' }, 403) }).why, advisoryStateReadBack({ ghsaId: GHSA, to: 'draft', answer: answer([], 200) }).ok, advisoryStateReadBack({ ghsaId: GHSA, to: 'closed', answer: answer(advisory({ state: PROSE })) }).why.includes(PROSE)], [true, 'HTTP 200, but the answer reads state draft, not closed', 'HTTP 200, but the answer names GHSA-wxyz-2345-abcd', 'HTTP 403', false, false]);
    // The publish: read back as published, with the versions it was sent — the entries the preflight read.
    const published = (vulnerabilities) => answer(advisory({ state: 'published', vulnerabilities }));
    t("⭐ a publish lands only when the answer reads published AND lists exactly the entries the preflight read — in any order — handing back the id and the count for its row and annotation; a lost, an extra, a changed or a foreign entry is not a landing, said in counts alone", [advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: published(onWire(LINE_17, VERSION)), versions: [VERSION, LINE_17] }), advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: published(onWire(VERSION)), versions: [VERSION, LINE_17] }).why, advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: published(onWire(VERSION, LINE_17)), versions: [VERSION] }).ok, advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: published(onWire({ ...VERSION, patched_versions: '18.4.0' })), versions: [VERSION] }).ok, advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: published([...onWire(VERSION), { package: { ecosystem: 'pip', name: PROSE } }]), versions: [VERSION] }).why.includes(PROSE), advisoryStateReadBack({ ghsaId: GHSA, to: 'published', answer: answer(advisory({ vulnerabilities: onWire(VERSION) })), versions: [VERSION] }).why], [{ ok: true, why: '', ghsaId: GHSA, entries: 2 }, 'HTTP 200, the answer reads state published, but it lists 1 entry — 1 of the 2 entries read before the publish missing, 0 other', false, false, false, 'HTTP 200, but the answer reads state draft, not published']);
    t('…while the other moves hand back no id: only a publish is annotated', [advisoryStateReadBack({ ghsaId: GHSA, to: 'closed', answer: answer(advisory({ state: 'closed' })) }), advisoryStateReadBack({ ghsaId: GHSA, to: 'draft', answer: answer(advisory()) })], [{ ok: true, why: '' }, { ok: true, why: '' }]);
    // The versions: read back as sent.
    const asSet = (vulnerabilities, extra = {}) => answer(advisory({ vulnerabilities, ...extra }));
    t('⭐ versions land when the PATCH answer, still draft and naming the advisory, lists exactly the entries sent — in any order — with the count for the row', [advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION, LINE_17], answer: asSet(onWire(LINE_17, VERSION)) }), advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet(onWire(VERSION)) }).ok], [{ ok: true, why: '', entries: 2 }, true]);
    t('⛔ …and nothing else lands: an entry missing, one answered in another spelling, one extra, a foreign one, another state, another id, a refusal or no advisory — each in counts, the id and the state alone', [advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION, LINE_17], answer: asSet(onWire(VERSION)) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet(onWire({ ...VERSION, vulnerable_version_range: '< 18.3.0' })) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet(onWire(VERSION, LINE_17)) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet([...onWire(VERSION), { package: { ecosystem: 'pip', name: PROSE } }]) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet(onWire(VERSION), { state: 'published' }) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: asSet(onWire(VERSION), { ghsa_id: 'GHSA-wxyz-2345-abcd' }) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: answer({ message: 'Validation Failed' }, 422) }).why, advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], answer: answer([], 200) }).ok], ['HTTP 200, but the answer lists 1 entry — 1 of the 2 entries sent missing or answered in another spelling, 0 other', 'HTTP 200, but the answer lists 1 entry — 1 of the 1 entry sent missing or answered in another spelling, 1 other', 'HTTP 200, but the answer lists 2 entries — 0 of the 1 entry sent missing or answered in another spelling, 1 other', 'HTTP 200, but the answer lists 2 entries — 0 of the 1 entry sent missing or answered in another spelling, 1 other', 'HTTP 200, but the answer reads state published, not draft', 'HTTP 200, but the answer names GHSA-wxyz-2345-abcd', 'HTTP 422', false]);
    t('⭐ versions with a drop land when the answer lists exactly the entries sent and no dropped package, the row counting the drop; ⛔ an answer still listing a dropped package is not a landing, naming the drop by its position alone', [advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], drop: ['hotcrm'], answer: asSet(onWire(VERSION)) }), advisoryVersionsReadBack({ ghsaId: GHSA, sent: [VERSION], drop: ['@objectstack/client', 'hotcrm'], answer: asSet(onWire(VERSION, HOTCRM)) }).why, advisoryVersionsLandedText({ ghsaId: GHSA, state: 'draft', versions: [VERSION], drop: ['hotcrm'] }), advisoryVersionsLandedText({ ghsaId: GHSA, state: 'draft', versions: [VERSION], drop: ['hotcrm', 'x'] })], [{ ok: true, why: '', entries: 1 }, 'HTTP 200, but the answer lists 2 entries — 0 of the 1 entry sent missing or answered in another spelling, 1 other; drop[1] still listed — a package the action dropped', `${GHSA} · state draft · versions set: 1 entry across 1 package · dropped 1 package`, `${GHSA} · state draft · versions set: 1 entry across 1 package · dropped 2 packages`]);
    t('the wire and the reading are one spelling: what the PATCH sends reads back as the entries sent, and the multiset diff counts the misses and the extras', [advisoryVersionsOf({ vulnerabilities: onWire(VERSION, LINE_17) }), advisoryVersionsOf({ vulnerabilities: [{ package: { ecosystem: 'pip', name: 'x' } }, { package: { ecosystem: 'npm', name: 'y' }, vulnerable_functions: ['f'] }] }), advisoryVersionsDiff([VERSION, VERSION], [VERSION]), advisoryVersionsDiff([VERSION], [LINE_17, VERSION])], [{ total: 2, entries: [VERSION, LINE_17], foreign: 0, functions: 0 }, { total: 2, entries: [{ package: 'y', vulnerable_version_range: null, patched_versions: null }], foreign: 1, functions: 1 }, { same: false, missing: 1, extra: 0 }, { same: false, missing: 0, extra: 1 }]);
    t('⭐ a report lands on a 2xx carrying an advisory id; a 2xx without one is UNCONFIRMED and never re-sent; a refusal is its status; an id that is prose is no id', [advisoryReportReadBack(answer(advisory({ state: 'triage' }), 201)), advisoryReportReadBack(answer({ state: 'triage' }, 201)).why, advisoryReportReadBack(answer({ message: 'Validation Failed', errors: [PROSE] }, 422)).why, advisoryReportReadBack(answer(advisory({ ghsa_id: PROSE }), 201)).ok, advisoryReportReadBack(answer(advisory({ ghsa_id: PROSE }), 201)).why.includes(PROSE)], [{ ok: true, ghsaId: GHSA, state: 'triage', why: '' }, "HTTP 201, but the answer carries no advisory id — UNCONFIRMED: a report may have been filed; ⛔ do not re-send, ask the maintainer to read the repository's reports", 'HTTP 422', false, false]);
    t('⭐ a draft lands on a 2xx carrying an advisory id that reads state draft — the one state the endpoint creates in; a 2xx without an id is UNCONFIRMED and never re-sent; one in another state is not a landing, named in the id and the state alone; a refusal is its status; prose in the id or the state never reaches the sentence', [ADVISORY_CREATED_STATE, advisoryCreateReadBack(answer(advisory(), 201)), advisoryCreateReadBack(answer({ state: 'draft' }, 201)).why, advisoryCreateReadBack(answer(advisory({ state: 'triage' }), 201)).why, advisoryCreateReadBack(answer(advisory({ state: 'published' }), 201)).ok, advisoryCreateReadBack(answer({ message: 'Validation Failed', errors: [PROSE] }, 422)).why, advisoryCreateReadBack(answer(advisory({ ghsa_id: PROSE }), 201)).ok, [advisoryCreateReadBack(answer(advisory({ ghsa_id: PROSE }), 201)).why, advisoryCreateReadBack(answer(advisory({ state: PROSE }), 201)).why].some((why) => why.includes(PROSE))], ['draft', { ok: true, ghsaId: GHSA, state: 'draft', why: '' }, "HTTP 201, but the answer carries no advisory id — UNCONFIRMED: a draft advisory may have been created; ⛔ do not re-send, ask the maintainer to read the repository's draft advisories", `HTTP 201, but ${GHSA} reads state triage, not draft — ⛔ do not re-send, put the id to the maintainer`, false, 'HTTP 422', false, false]);
    // The rows: the id, the state and the logins, each in its own shape, and nothing else.
    t('the landed rows print the id, the state, the logins and counts — nothing else of the answer exists for them to print, a package name or a version least of all', [advisoryReportLandedText({ ghsaId: GHSA, state: 'triage' }), advisoryCreateLandedText({ ghsaId: GHSA, state: 'draft' }), advisoryLandedText({ ghsaId: GHSA, state: 'draft', logins: ['Alice', 'carol'], added: ['carol'] }), advisoryLandedText({ ghsaId: GHSA, state: 'triage', logins: ['Alice'], noop: true }), advisoryStateLandedText({ ghsaId: GHSA, from: 'triage', to: 'draft' }), advisoryVersionsLandedText({ ghsaId: GHSA, state: 'draft', versions: [VERSION, LINE_17, { ...VERSION, package: 'hotcrm' }] }), advisoryStateLandedText({ ghsaId: GHSA, from: 'draft', to: 'published', entries: 1 })], [`reported ${GHSA} · state triage`, `created ${GHSA} · state draft`, `${GHSA} · state draft · collaborators Alice, carol · added carol`, `no-op, nothing sent: ${GHSA} · state triage · collaborators Alice — every login asked for is already a collaborator`, `${GHSA} · state triage → draft`, `${GHSA} · state draft · versions set: 3 entries across 2 packages`, `${GHSA} · state draft → published · 1 entry, each with its versions`]);
    t('⛔ …and a value outside its shape prints as a placeholder, never as itself — a login, a state and an id carrying prose, in every row', [advisoryLandedText({ ghsaId: PROSE, state: PROSE, logins: [PROSE], added: [PROSE] }), advisoryReportLandedText({ ghsaId: PROSE, state: PROSE }), advisoryCreateLandedText({ ghsaId: PROSE, state: PROSE }), advisoryStateLandedText({ ghsaId: PROSE, from: PROSE, to: PROSE }), advisoryVersionsLandedText({ ghsaId: PROSE, state: PROSE, versions: [{ ...VERSION, package: PROSE }] })].some((row) => row.includes(PROSE)), false);
    t('⛔ the platform\'s message is quoted only when it is one the relay names; any other — prose among them — is not printed', [advisoryPlatformText('Resource not accessible by integration'), advisoryPlatformText(PROSE), advisoryPlatformText(undefined), ADVISORY_PLATFORM_MESSAGES.includes('Not Found')], [' (the platform: Resource not accessible by integration)', '', '', true]);
  }

  // ── advisory_read: the one row that reads an advisory, sealed ─────────────
  battery("advisory_read: ghsa_id and public_key alone — the key its own kind, an X25519 key in base64 SPKI DER; a malformed key or id refused before any request and never echoed; ONE GET of one advisory; a stroke of its own whose token alone carries repository-advisories READ; the seal opening byte for byte for its own read and key alone, the parts inside the runner's caps, the sender gate's one setting with every other closed, and the fences, printing no id, state or field");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const read = (extra = {}) => ({ op: 'advisory_read', ghsa_id: GHSA, public_key: READER.spki, ...extra });
    const add = { op: 'advisory_collaborators_add', ghsa_id: GHSA, collaborators: ['os-dev-a'] };
    const one = (action) => fixturePayload({ actions: [action] });
    const errorsOf = (action) => validatePayload(one(action)).errors;
    const PROSE = 'ADVISORY PROSE MARKER, in the wrong key';
    const KEY_REFUSAL = 'actions[0].public_key must be one X25519 public key';
    const { createPublicKey } = await import('node:crypto');
    const derOf = (raw) => Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), raw]).toString('base64');
    const PREFIX = 'MCowBQYDK2VuAyEA';
    // The row, its fields and its one request.
    t('the row: ghsa_id and public_key, and page alone optional; it spends repository-advisories at READ (its grant), travels alone, widens nothing else; public_key is its own kind, ghsa_id the existing one, and page a quiet integer capped at the page count', [OPS.advisory_read.required, OPS.advisory_read.optional, OPS.advisory_read.permission, OPS.advisory_read.grant, OPS.advisory_read.alone, OPS.advisory_read.alsoSpends ?? null, OPS.advisory_read.secondRepo ?? null, FIELDS.public_key, FIELDS.ghsa_id, FIELDS.page], [['ghsa_id', 'public_key'], ['page'], 'repository-advisories', 'read', true, null, null, { kind: 'x25519' }, { kind: 'ghsa' }, { kind: 'int', max: ADVISORY_READ_MAX_PAGES, quiet: true }]);
    t("⚖ the sender gate, by the maintainer's ruling: ONE setting, target-write — write, maintain or admin on the target, the gate every other row keeps — on advisory_read, advisory_list and dependabot_list, the three rows carrying one, whose grant stays read", [Object.keys(ADVISORY_READ_SENDER_GATES), OPS.advisory_read.senderGate, OP_NAMES.filter((op) => OPS[op].senderGate !== undefined), OPS.advisory_read.grant], [['target-write'], 'target-write', ['advisory_read', 'advisory_list', 'dependabot_list'], 'read']);
    const asked = OPS.advisory_read.requests(read(), REPO);
    t("its one request is a GET of one advisory's path — no body, no write — carrying the id and the key to the executor, and reaching no refused family", [asked.length, asked[0].verb, asked[0].path, 'body' in asked[0], asked[0].advisoryRead, ADVISORY_PATH_SHAPE.test(asked[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(asked[0].path)).length, OPS.advisory_read.requests(read({ page: 3 }), REPO)[0].advisoryRead.page], [1, 'GET', `/repos/${REPO}/security-advisories/${GHSA}`, false, { ghsaId: GHSA, publicKey: READER.spki, page: 1 }, true, 0, 3]);
    // The page: a quiet integer, 1..ADVISORY_READ_MAX_PAGES — judged before any request, ⛔ never echoed.
    const pageRefusals = [0, -1, 1.5, ADVISORY_READ_MAX_PAGES + 1, '2', null, [2], PROSE].map((page) => errorsOf(read({ page })));
    t('⛔ a page that is not 1..ADVISORY_READ_MAX_PAGES is refused before any request — zero, negative, a fraction, one past the cap, a string, null, an array and prose — and NO refusal echoes the value; 1, 2 and the cap itself are accepted', [pageRefusals.map((e) => e.length === 1 && e[0].startsWith('actions[0].page must be')), pageRefusals.flat().filter((e) => e.includes(PROSE) || e.includes(`${ADVISORY_READ_MAX_PAGES + 1}`) || e.includes('1.5')), [1, 2, ADVISORY_READ_MAX_PAGES].map((page) => validatePayload(one(read({ page }))).ok)], [pageRefusals.map(() => true), [], [true, true, true]]);
    // The key: its one spelling, judged before any request.
    t('the key: X25519, 60 base64 characters of SPKI DER in one shape — and twenty fresh key pairs, as the seat makes them, each pass the whole judgment', [ADVISORY_READ_KEY_TYPE, ADVISORY_READ_PUBLIC_KEY_CHARS, READER.spki.length, ADVISORY_READ_PUBLIC_KEY_SHAPE.test(READER.spki), READER.spki.startsWith(PREFIX), Array.from({ length: 20 }, () => advisoryReadKeyFailure(keyPair().spki)).filter((why) => why !== null)], ['x25519', 60, 60, true, true, []]);
    const accepted = validatePayload(one(read()));
    t('accepted: one read with a fresh key, normalised to exactly what was sent', [accepted.ok, accepted.payload?.actions[0]], [true, read()], accepted.errors.join(' | '));
    const ed = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const x448 = generateKeyPairSync('x448').publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const pem = READER.publicKey.export({ format: 'pem', type: 'spki' });
    const raw = READER.publicKey.export({ format: 'der', type: 'spki' }).subarray(12);
    // The curve's low-order points (RFC 7748 §6.1 names the need to refuse them): 0, 1, the two of order 8, p − 1, p and p + 1.
    const lowOrder = ['00', '01', 'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800', '5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f'].map((hex) => derOf(Buffer.from(hex.padEnd(64, '0'), 'hex')));
    const malformedKeys = [
      17, null, true, [READER.spki], { key: READER.spki }, '', 'x', PROSE, READER.spki.slice(0, 59), `${READER.spki}A`, `${READER.spki.slice(0, 59)}A`, ` ${READER.spki.slice(1)}`, `${READER.spki} `,
      `${PREFIX}${'-'.repeat(42)}A=`, `${PREFIX}${'A'.repeat(42)}B=`, ed, x448, pem, raw.toString('base64'), raw.toString('base64url'), Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), raw]).toString('hex'), ...lowOrder,
    ];
    t('⛔ a malformed public_key is refused before any request, naming the key: not a string (a number, null, a boolean, an array, an object), empty, short, prose, one character short or long, unpadded, padded with a space either side, the base64url alphabet, a spare bit set, an Ed25519 key, an X448 key, a PEM, the raw key in base64 or base64url, the DER in hex, and every low-order point of the curve', malformedKeys.filter((public_key) => !refuses(one(read({ public_key })), KEY_REFUSAL)).map((v) => malformedKeys.indexOf(v)), []);
    t("⛔ …each low-order point is refused as one, on the trial derivation — the shape alone would admit it", lowOrder.map((k) => [ADVISORY_READ_PUBLIC_KEY_SHAPE.test(k), advisoryReadKeyFailure(k)]), lowOrder.map(() => [true, 'is a key no secret can be derived with (a low-order point)']));
    const echoes = malformedKeys.filter((v) => typeof v === 'string' && v.length >= 8).filter((v) => errorsOf(read({ public_key: v })).some((e) => e.includes(v) || e.includes(v.slice(-16, -1)) || e.includes(v.slice(16, 32))));
    t('⛔ …and NO refusal echoes the value, in whole or in part — it is described by its type and byte count, and what it failed to be', [echoes.length, errorsOf(read({ public_key: PROSE })), errorsOf(read({ public_key: 17 }))], [0, [`${KEY_REFUSAL}, base64 SPKI DER of exactly 60 characters — got a string of ${Buffer.byteLength(PROSE)} byte(s) that is not 60 characters long; it is refused here, before any request, and never echoed`], [`${KEY_REFUSAL}, base64 SPKI DER of exactly 60 characters — got number that is not a string; it is refused here, before any request, and never echoed`]]);
    const malformedIds = ['ghsa-abcd-2345-wxyz', 'GHSA-ABCD-2345-WXYZ', 'GHSA-abcd-2345', `${GHSA}/cve`, `../${GHSA}`, '', 17, null, PROSE];
    t("⛔ a malformed ghsa_id beside a valid key is refused before any request, naming the shape, and never echoed", [malformedIds.filter((ghsa_id) => !refuses(one(read({ ghsa_id })), "actions[0].ghsa_id must be one repository advisory's id")).length, errorsOf(read({ ghsa_id: PROSE })).some((e) => e.includes('ADVISORY PROSE'))], [0, false]);
    const takes = `is not a key \`advisory_read\` takes (it takes ghsa_id, public_key, page)`;
    t('⛔ refused BY NAME beside a read: a private key, a key, the fields it would read, the keys of the other advisory rows, a state, a body and an issue — an id and a key, and nothing else', ['private_key', 'key', 'fields', 'summary', 'description', 'vulnerabilities', 'collaborators', 'advisory_state', 'state', 'body', 'issue', 'reveal'].filter((key) => !refuses(one(read({ [key]: key === 'issue' ? 7 : 'x' })), `actions[0].${key} ${takes}`)), []);
    t('⛔ refused: either required key missing — a key is never defaulted, nor an id', [refuses(one({ op: 'advisory_read', ghsa_id: GHSA }), 'actions[0].public_key is required'), refuses(one({ op: 'advisory_read', public_key: READER.spki }), 'actions[0].ghsa_id is required')], [true, true]);
    // Alone in its stroke, and the grant.
    t('⛔ fence alone, refused: a read beside a comment or beside another advisory row, and two reads — naming the action that does not belong and the read grant its token carries', [refuses(fixturePayload({ actions: [read(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `advisory_read` — its token carries repository-advisories read'), refuses(fixturePayload({ actions: [add, read()] }), 'in a stroke that carries a `advisory_collaborators_add`'), refuses(fixturePayload({ actions: [read(), read({ public_key: keyPair().spki })] }), 'a stroke carries exactly ONE `advisory_read` and nothing else'), strokeErrors(REPO, [read()])], [true, true, true, []]);
    const readStroke = validatePayload(one(read())).payload;
    const addStroke = validatePayload(one(add)).payload;
    t("⭐ fence grant: a read's stroke mints the five literal grants plus repository-advisories READ — never write, never actions — for ONE repository, and the GitHub output spells it permission_repository_advisories=read; a writing row's stroke still mints write", [tokenPermissionsOf(readStroke), tokenRepositoriesOf(readStroke), outputLine(readStroke, 'permission_repository_advisories'), outputLine(readStroke, 'permission_actions'), tokenPermissionsOf(addStroke)['repository-advisories']], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'repository-advisories': 'read' }, [REPO], 'permission_repository_advisories=read', 'permission_actions=', 'write']);
    t('⛔ the grant ledger: advisory_read, advisory_list and dependabot_list alone name a grant, on a stroke-scoped permission, at a level no higher than PERMISSIONS holds — so no row can mint a grant the table does not carry', [OP_NAMES.filter((op) => OPS[op].grant !== undefined), OP_NAMES.filter((op) => OPS[op].grant !== undefined).every((op) => STROKE_SCOPED_PERMISSIONS.includes(OPS[op].permission) && (OPS[op].grant === 'read' || (OPS[op].grant === 'write' && PERMISSIONS[OPS[op].permission] === 'write')))], [['advisory_read', 'advisory_list', 'dependabot_list'], true]);
    // The seal.
    const aad = advisoryReadAad({ requestId: 'fw-20261102T000000Z-abc123', action: 1, ghsaId: GHSA });
    const TEXT = JSON.stringify({ ghsa_id: GHSA, summary: `${PROSE} — 漢字, é, 🎉, a quote " and a backslash \\`, description: 'line one\nline two and a separator', vulnerabilities: [{ package: { ecosystem: 'npm', name: 'p' } }] });
    const sealed = sealAdvisoryRead({ plaintext: TEXT, publicKey: READER.spki, aad });
    const box = Buffer.from(sealed, 'base64url');
    const opened = openAdvisoryRead({ sealed, privateKey: READER.privateKey, aad });
    t('⭐ the seal opens to its plaintext BYTE FOR BYTE — CJK, an accent, an emoji, a quote, a backslash, a newline and a line separator among it — and is the version, the ephemeral key, the nonce, the ciphertext and the tag, in unpadded base64url', [opened === TEXT, Buffer.compare(Buffer.from(opened, 'utf8'), Buffer.from(TEXT, 'utf8')), box.length - Buffer.byteLength(TEXT, 'utf8'), ADVISORY_READ_SEAL_OVERHEAD, box[0], ADVISORY_READ_SEAL_VERSION, /^[A-Za-z0-9_-]+$/.test(sealed)], [true, 0, 61, 61, 1, 1, true]);
    const identity = Buffer.from(TEXT, 'utf8').toString('base64url');
    t('⛔ the sealed answer carries no plaintext — not the marker in its characters, nor in its decoded bytes, nor any 12-byte run of the plaintext; positive control: an unsealed encoding of the same text carries it decoded, so the needle finds what is there', [sealed.includes('ADVISORY'), box.includes(Buffer.from('ADVISORY PROSE')), Array.from({ length: Buffer.byteLength(TEXT) - 12 }, (_, i) => Buffer.from(TEXT).subarray(i, i + 12)).some((run) => box.includes(run)), Buffer.from(identity, 'base64url').includes(Buffer.from('ADVISORY PROSE'))], [false, false, false, true]);
    const again = Buffer.from(sealAdvisoryRead({ plaintext: TEXT, publicKey: READER.spki, aad }), 'base64url');
    t('⛔ two seals of one text to one key share nothing but the version — a fresh ephemeral key and a fresh nonce each time — and both open', [again.subarray(1, 33).equals(box.subarray(1, 33)), again.subarray(33, 45).equals(box.subarray(33, 45)), again.subarray(45).equals(box.subarray(45)), openAdvisoryRead({ sealed: again.toString('base64url'), privateKey: READER.privateKey, aad }) === TEXT], [false, false, false, true]);
    const opens = (s, { key = READER.privateKey, data = aad } = {}) => {
      try {
        openAdvisoryRead({ sealed: s, privateKey: key, aad: data });
        return 'opened';
      } catch (e) {
        return e.message === ADVISORY_READ_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
      }
    };
    const flip = (at) => {
      const b = Buffer.from(box);
      b[at] ^= 1;
      return b.toString('base64url');
    };
    const otherRead = (over) => advisoryReadAad({ requestId: 'fw-20261102T000000Z-abc123', action: 1, ghsaId: GHSA, ...over });
    t("⛔ it opens for its own read and key ALONE: another seat's key, another request id, another action, another advisory, a bit flipped in the version, the ephemeral key, the nonce, the ciphertext or the tag, one byte cut, a pad added, a character outside base64url, empty and a non-string are each refused with the one sentence that carries nothing sealed", [opens(sealed, { key: keyPair().privateKey }), opens(sealed, { data: otherRead({ requestId: 'fw-20261102T000000Z-abc124' }) }), opens(sealed, { data: otherRead({ action: 2 }) }), opens(sealed, { data: otherRead({ ghsaId: 'GHSA-wxyz-2345-abcd' }) }), opens(flip(0)), opens(flip(1)), opens(flip(33)), opens(flip(45)), opens(flip(box.length - 1)), opens(box.subarray(0, -1).toString('base64url')), opens(`${sealed}=`), opens(`${sealed.slice(0, -1)}+`), opens(''), opens(null), opens(sealed)], [...Array(14).fill('refused'), 'opened']);
    const seals = (publicKey) => {
      try {
        sealAdvisoryRead({ plaintext: TEXT, publicKey, aad });
        return 'sealed';
      } catch {
        return 'threw';
      }
    };
    t('⛔ a seal to a low-order point throws — the shared secret is all zeros or underived, never used — and so does a seal to no key at all', [...lowOrder.map(seals), seals(PROSE), seals(READER.spki)], [...lowOrder.map(() => 'threw'), 'threw', 'sealed']);
    // What is sealed, and the channel's parts.
    const served = { ghsa_id: GHSA, url: 'https://api.github.test/x', html_url: 'https://github.test/x', cve_id: null, summary: PROSE, description: PROSE, severity: 'high', state: 'draft', identifiers: [], author: { login: 'a' }, vulnerabilities: [{ package: { ecosystem: 'npm', name: 'p' }, vulnerable_version_range: '< 1.0.0', patched_versions: null, vulnerable_functions: [] }], cvss: { score: 9.8 }, cwes: [], cwe_ids: ['CWE-79'], credits: [{ login: 'a', type: 'finder' }], credits_detailed: [], collaborating_users: [{ login: 'os-dev-a', url: 'https://api.github.test/users/os-dev-a' }], collaborating_teams: [], private_fork: null };
    const picked = JSON.parse(advisoryReadPlaintext(served));
    t("the plaintext: exactly ADVISORY_READ_FIELDS the answer carries, in that order and as the platform answered them — the ids, the state, the severity, the summary, the description, the vulnerabilities, the weakness ids and the credits; never a URL, the collaborators, the CVSS, a fork or a timestamp; a field the answer lacks is absent, never invented", [Object.keys(picked), ADVISORY_READ_FIELDS.every((f) => JSON.stringify(picked[f]) === JSON.stringify(served[f])), advisoryReadPlaintext({ summary: 'S', html_url: 'h' })], [['ghsa_id', 'cve_id', 'state', 'severity', 'summary', 'description', 'vulnerabilities', 'cwe_ids', 'credits'], true, '{"summary":"S"}']);
    const cut = 'abcdefghij'.repeat(1234);
    const largest = sealAdvisoryRead({ plaintext: 'x'.repeat(ADVISORY_READ_MAX_SEALED_CHARS * 0.75 - ADVISORY_READ_SEAL_OVERHEAD), publicKey: READER.spki, aad });
    const overOne = sealAdvisoryRead({ plaintext: 'x'.repeat(ADVISORY_READ_MAX_SEALED_CHARS * 0.75 - ADVISORY_READ_SEAL_OVERHEAD + 1), publicKey: READER.spki, aad });
    t("the parts: 4,000 characters each, at most ten — 40,000 sealed characters, so 29,939 bytes of answer — in order and whole; an empty or larger sealed answer has no parts, so nothing is emitted", [ADVISORY_READ_PART_CHARS, ADVISORY_READ_MAX_PARTS, ADVISORY_READ_MAX_SEALED_CHARS, advisoryReadParts('a'.repeat(4000)).length, advisoryReadParts('a'.repeat(4001)).map((p) => p.length), advisoryReadParts(cut).join('') === cut, [largest.length, advisoryReadParts(largest)?.length], [overOne.length, advisoryReadParts(overOne)], advisoryReadParts('')], [4000, 10, 40000, 1, [4000, 1], true, [40000, 10], [40002, null], null]);
    // The fences on the read, judged on the executor's own GET.
    const answer = (json, status = 200) => ({ status, json });
    const advisory = (extra = {}) => ({ ghsa_id: GHSA, state: 'draft', summary: PROSE, description: PROSE, collaborating_users: [{ login: 'os-dev-a' }], ...extra });
    const fenced = (a, ctx = {}) => advisoryReadFenceFailures({ ghsaId: GHSA, answer: a, gate: 'target-write', ...ctx }).map((f) => f.fence);
    t('the fences are read, advisory and sender; accepted under target-write: the advisory the action names, in whatever state it reads', [ADVISORY_READ_FENCES.map((f) => f.fence), fenced(answer(advisory())), fenced(answer(advisory({ state: 'triage' }))), fenced(answer(advisory({ state: 'closed' })))], [['read', 'advisory', 'sender'], [], [], []]);
    t('⚖ target-write reads no collaborator: an advisory listing someone else, none, null or a team alone is accepted alike, and a sender handed to the fence is not read — the stroke judged the sender before the GET', [fenced(answer(advisory())), fenced(answer(advisory({ collaborating_users: [] }))), fenced(answer(advisory({ collaborating_users: null }))), fenced(answer(advisory({ collaborating_users: [], collaborating_teams: [{ slug: 'os-dev-a' }] }))), fenced(answer(advisory({ collaborating_users: [] })), { sender: 'os-dev-b' })], [[], [], [], [], []]);
    t('⛔ any other gate fails CLOSED, whatever the advisory lists — the retired collaborator, a misspelling, a prototype key, empty or absent', ['collaborator', 'Collaborator', 'Target-Write', 'anyone', 'toString', '', undefined].map((gate) => fenced(answer(advisory()), { gate })), [['sender'], ['sender'], ['sender'], ['sender'], ['sender'], ['sender'], ['sender']]);
    t('⛔ fence read: a 404, a 403, an array and null are never an advisory — the advisory fence not judged; the sender fence holds under target-write and refuses under any other gate', [[answer({ message: 'Not Found' }, 404), answer({ message: 'Forbidden' }, 403), answer([advisory()]), answer(null)].map((a) => fenced(a)), fenced(answer(null, 404), { gate: 'collaborator' })], [[['read', 'advisory'], ['read', 'advisory'], ['read', 'advisory'], ['read', 'advisory']], ['read', 'advisory', 'sender']]);
    const leaky = advisoryReadFenceFailures({ ghsaId: GHSA, answer: answer(advisory({ ghsa_id: 'GHSA-wxyz-2345-abcd', state: PROSE })), gate: PROSE });
    const leakyText = advisoryReadFenceText(leaky);
    t("⛔ a read's fence sentence names no advisory id — neither the one asked for nor the one answered — no state and no prose: another advisory is said to be one, and a gate that is prose is said to be unknown, never echoed", [leaky.map((f) => f.fence), [GHSA, 'GHSA-wxyz-2345-abcd', 'ADVISORY PROSE', 'draft'].filter((needle) => leakyText.includes(needle)), leakyText], [['advisory', 'sender'], [], 'fence `advisory`: the answer names another advisory, and the relay seals only for the advisory the action names, by its ghsa_id; fence `sender`: the row names no sender gate the table knows, so no read is sealed, and the relay seals only for a sender gate the table names']);
    t("⛔ the call, the landed row and the over-cap sentence: the id's placeholder, and ONE sentence each — no count of the answer, no page number, never an id", [advisoryReadCall(REPO), ADVISORY_READ_LANDED, ADVISORY_READ_OVER_CAP, /\d/.test(ADVISORY_READ_LANDED.replace(`${ADVISORY_READ_MAX_SEALED_CHARS}`, '').replace(`${ADVISORY_READ_MAX_PARTS}`, '')), typeof ADVISORY_READ_LANDED, typeof ADVISORY_READ_OVER_CAP], [`GET /repos/${REPO}/security-advisories/{ghsa_id}`, "sealed one page of the answer to the seat's one-time key — 40000 character(s) in 10 notice part(s), which only that seat's process opens", `the answer needs more than the 64 pages a read is cut into (${ADVISORY_READ_PAGE_CHUNK_BYTES} bytes of it a page) — nothing was emitted; ⛔ the text never leaves another way, put the reading to the maintainer`, false, 'string', 'string']);
    // ── One page a stroke: the page, the one length class, the join ──
    const answerOf = (n) => JSON.stringify({ ghsa_id: GHSA, description: `${PROSE} 漢字🎉 ${'é—x'.repeat(n)}` });
    const sizes = [answerOf(1), answerOf(9_000), answerOf(30_000), answerOf(200_000)];
    const pageSets = sizes.map((text) => {
      const spans = advisoryReadPageSpans(text);
      return spans.map((_, k) => advisoryReadPage(text, k + 1));
    });
    t('the page: exactly the listing\'s 29,939 bytes — one header of fixed width, then its span, then spaces — and the chunk is what is left of it', [ADVISORY_READ_PAGE_BYTES, ADVISORY_READ_PAGE_BYTES === ADVISORY_LIST_PADDED_BYTES, ADVISORY_READ_PAGE_HEADER_BYTES, ADVISORY_READ_PAGE_CHUNK_BYTES, ADVISORY_READ_MAX_PAGES], [29939, true, 157, 29782, 64]);
    t('⭐ ONE sealed length class: every page of an answer of any size — 1, 2, 7 and 41 pages — and a page past the last are each exactly 29,939 bytes and seal to exactly 40,000 characters in ten parts', [pageSets.map((set) => set.length), [...pageSets.flat(), advisoryReadPage(sizes[0], 2)].every((page) => Buffer.byteLength(page, 'utf8') === ADVISORY_READ_PAGE_BYTES && advisoryReadParts(sealAdvisoryRead({ plaintext: page, publicKey: READER.spki, aad }))?.length === ADVISORY_READ_MAX_PARTS)], [[1, 2, 7, 41], true]);
    const spanned = sizes.map((text) => advisoryReadPageSpans(text));
    t('the spans: contiguous from 0 to the end, none over the chunk, and none splitting a character — so every page is UTF-8 on its own', [spanned.every((spans, i) => spans[0].offset === 0 && spans.every((x, k) => k === 0 || x.offset === spans[k - 1].offset + spans[k - 1].length) && spans.at(-1).offset + spans.at(-1).length === Buffer.byteLength(sizes[i], 'utf8') && spans.every((x) => x.length > 0 && x.length <= ADVISORY_READ_PAGE_CHUNK_BYTES)), spanned[2].some((x) => x.length < ADVISORY_READ_PAGE_CHUNK_BYTES - 0 && x !== spanned[2].at(-1))], [true, true]);
    const rejoined = pageSets.map((set) => advisoryReadAssemble(set.map(advisoryReadPageOf)).plaintext);
    t('⭐ the join: each answer\'s pages, read back and joined, are the answer BYTE FOR BYTE — the 41-page one, CJK and an emoji among it, included — and in any order', [rejoined.map((x, i) => x === sizes[i]), advisoryReadAssemble([...pageSets[2]].reverse().map(advisoryReadPageOf)).plaintext === sizes[2]], [[true, true, true, true], true]);
    const past = advisoryReadPageOf(advisoryReadPage(sizes[1], 5));
    t('a page past the last is the header and the pad alone — length 0 at the end of the answer — and lands like any other', [past?.page, past?.pages, past?.length, past?.offset === Buffer.byteLength(sizes[1], 'utf8'), past?.chunk.length], [5, 2, 0, true, 0]);
    const p2 = pageSets[1].map(advisoryReadPageOf);
    const other = advisoryReadPageOf(advisoryReadPage(answerOf(9_001), 2));
    t('⛔ the join refuses what is not one answer: a page missing, a page twice, a page of another answer (the advisory changed between strokes), and an empty set', [advisoryReadAssemble([p2[0]]).why, advisoryReadAssemble([p2[0], p2[0]]).why, advisoryReadAssemble([p2[0], other]).why, advisoryReadAssemble([]).why], [ADVISORY_READ_PAGES_MISSING, ADVISORY_READ_PAGES_MISSING, ADVISORY_READ_PAGES_DISAGREE, ADVISORY_READ_PAGES_MISSING]);
    const page1 = pageSets[1][0];
    const forge = (text) => advisoryReadPageOf(text);
    t('⛔ a page is one shape: a byte short, a byte long, a pad that is not spaces, a header out of shape, a page past the cap and a span past the answer are each no page', [forge(page1.slice(0, -1)), forge(`${page1} `), forge(`${page1.slice(0, -1)}x`), forge(page1.replace('fleet-write advisory_read page=', 'fleet-write advisory_read page:')), forge(page1.replace('page=001/002', 'page=065/065')), forge(page1.replace(/bytes=\d{9}/, 'bytes=000000001'))], [null, null, null, null, null, null]);
    const opsHeader = readFileSync(new URL('./ops.mjs', import.meta.url), 'utf8');
    const headerEnd = opsHeader.indexOf('\n */\n');
    t("⛔ the ONE place the length class does not hold is stated in the row's header and pinned here: each page is its own run, so the run list counts an answer's pages — and the header names the measured caps it chose pages by, with their sources", ['⛔ The length class holds on every LINE, not on the run list', 'a reader\n * of the run list can count an answer\'s pages', '`_maxCountPerIssueType = 10`', '`docs/problem-matchers.md`: 50 annotations a job', 'the platform\'s largest advisory answer is UNVERIFIED'].map((needle) => { const at = opsHeader.indexOf(needle); return at > 0 && at < headerEnd; }), [true, true, true, true, true]);
    const huge = JSON.stringify({ description: 'x'.repeat(ADVISORY_READ_MAX_PAGES * ADVISORY_READ_PAGE_CHUNK_BYTES) });
    const edge = 'x'.repeat(ADVISORY_READ_MAX_PAGES * ADVISORY_READ_PAGE_CHUNK_BYTES);
    t('⛔ the over-cap edge: an answer of exactly 64 full pages is read; one byte over, and every page of it is refused — no page is cut from an answer over the limit', [advisoryReadPageSpans(edge).length, advisoryReadPage(edge, ADVISORY_READ_MAX_PAGES) !== null, advisoryReadPage(`${edge}x`, 1), advisoryReadPage(huge, 1), advisoryReadPage(huge, ADVISORY_READ_MAX_PAGES), advisoryReadPage(sizes[0], 0), advisoryReadPage(sizes[0], ADVISORY_READ_MAX_PAGES + 1)], [64, true, null, null, null, null, null]);
    // Positive control for the key refusals: the public half of a real pair parses back to the same key.
    t('…positive control: the key a seat sends is the public half of its pair, byte for byte', createPublicKey({ key: Buffer.from(READER.spki, 'base64'), format: 'der', type: 'spki' }).export({ format: 'der', type: 'spki' }).toString('base64'), READER.spki);
  }

  // ── advisory_list: the one row that lists advisories, projected, padded and sealed ─────────────
  battery("advisory_list: public_key alone — no state, page, cursor or query the caller can pass; a stroke of its own whose token alone carries repository-advisories READ under the read's sender gate; the listing page's one path shape per listed state; the next cursor taken only from one rel=next link on this API's collection and this state, in its closed shape; each page fenced; each advisory projected to five fields before the seal; the JSON padded to one constant sealed size, ten parts, whatever the count, and one more advisory than fits refused; the shared associated data, advisory_read's byte for byte; and no id, count, state or cursor in any sentence");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const API = 'https://api.github.com';
    const list = (extra = {}) => ({ op: 'advisory_list', public_key: READER.spki, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const errorsOf = (action) => validatePayload(one(action)).errors;
    const MARKER = 'ADVISORY LIST MARKER';
    // The row and its one request.
    t('the row: public_key alone, nothing optional; repository-advisories at READ, alone, the target-write gate; no second repository, no alsoSpends, no closed inputs', [OPS.advisory_list.required, OPS.advisory_list.optional, OPS.advisory_list.permission, OPS.advisory_list.grant, OPS.advisory_list.alone, OPS.advisory_list.senderGate, OPS.advisory_list.secondRepo ?? null, OPS.advisory_list.alsoSpends ?? null, OPS.advisory_list.closedInputs ?? null], [['public_key'], [], 'repository-advisories', 'read', true, 'target-write', null, null, null]);
    const asked = OPS.advisory_list.requests(list(), REPO);
    t("its one request is a GET of the bare collection — no body, no write — carrying the key alone to the executor, which spells the pages; it reaches no refused family", [asked.length, asked[0].verb, asked[0].path, 'body' in asked[0], asked[0].advisoryList, ADVISORY_CREATE_PATH_SHAPE.test(asked[0].path), REFUSED_PATH_FAMILIES.filter((re) => re.test(asked[0].path)).length], [1, 'GET', `/repos/${REPO}/security-advisories`, false, { publicKey: READER.spki }, true, 0]);
    // The validator.
    const accepted = validatePayload(one(list()));
    t('accepted: one listing with a fresh key, normalised to exactly what was sent', [accepted.ok, accepted.payload?.actions[0]], [true, list()], accepted.errors.join(' | '));
    const takes = 'is not a key `advisory_list` takes (it takes public_key)';
    t('⛔ refused BY NAME beside a listing: a state, states, a page size, a page, a cursor either way, a sort, a direction, a query, an advisory id, a private key and a body — the caller names nothing but the key', ['state', 'states', 'advisory_state', 'per_page', 'page', 'after', 'before', 'sort', 'direction', 'query', 'ghsa_id', 'private_key', 'body'].filter((key) => !refuses(one(list({ [key]: key === 'ghsa_id' ? GHSA : 'x' })), `actions[0].${key} ${takes}`)), []);
    t('⛔ refused: the key missing, and a malformed key — judged as the read\'s, never echoed', [refuses(one({ op: 'advisory_list' }), 'actions[0].public_key is required'), refuses(one(list({ public_key: MARKER })), 'actions[0].public_key must be one X25519 public key'), errorsOf(list({ public_key: MARKER })).some((e) => e.includes(MARKER))], [true, true, false]);
    t('⛔ fence alone, refused: a listing beside a comment, beside a read, and two listings', [refuses(fixturePayload({ actions: [list(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `advisory_list` — its token carries repository-advisories read'), refuses(fixturePayload({ actions: [{ op: 'advisory_read', ghsa_id: GHSA, public_key: keyPair().spki }, list()] }), 'in a stroke that carries a `advisory_read`'), refuses(fixturePayload({ actions: [list(), list({ public_key: keyPair().spki })] }), 'a stroke carries exactly ONE `advisory_list` and nothing else')], [true, true, true]);
    const listStroke = validatePayload(one(list())).payload;
    t("⭐ fence grant: a listing's stroke mints the five literal grants plus repository-advisories READ — never write — for ONE repository, spelled permission_repository_advisories=read through the workflow's existing input", [tokenPermissionsOf(listStroke), tokenRepositoriesOf(listStroke), outputLine(listStroke, 'permission_repository_advisories'), outputLine(listStroke, 'permission_actions')], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'repository-advisories': 'read' }, [REPO], 'permission_repository_advisories=read', 'permission_actions=']);
    // The pages.
    t('the states are the open ones, triage and draft — never closed, never published — at 100 a page, under a cap of 3 pages a state', [[...ADVISORY_LIST_STATES], ADVISORY_LIST_PAGE_SIZE, ADVISORY_LIST_PAGE_CAP], [['triage', 'draft'], 100, 3]);
    t("each page's path is the collection, one listed state, the page size and at most one encoded cursor — in the page shape, caught by no refused family; the call prints the states in braces, never a cursor", [ADVISORY_LIST_STATES.map((st) => advisoryListPagePath(REPO, st)), advisoryListPagePath(REPO, 'draft', 'Y3Vy+c29y/OnYy=='), ADVISORY_LIST_STATES.flatMap((st) => [advisoryListPagePath(REPO, st), advisoryListPagePath(REPO, st, 'A'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS))]).every((path) => ADVISORY_LIST_PAGE_PATH_SHAPE.test(path) && !REFUSED_PATH_FAMILIES.some((re) => re.test(path))), advisoryListCall(REPO)], [ADVISORY_LIST_STATES.map((st) => `/repos/${REPO}/security-advisories?state=${st}&per_page=100`), `/repos/${REPO}/security-advisories?state=draft&per_page=100&after=Y3Vy%2Bc29y%2FOnYy%3D%3D`, true, `GET /repos/${REPO}/security-advisories?state={triage,draft}&per_page=100`]);
    // The cursor.
    const nextOf = (url) => `<${url}>; rel="next", <${API}/repos/${REPO}/security-advisories?state=draft&per_page=100>; rel="first"`;
    const own = (after, state = 'draft') => `${API}/repos/${REPO}/security-advisories?state=${state}&per_page=100&after=${encodeURIComponent(after)}`;
    // A made-up repository id: the walk reads the repository's own and compares; ⛔ never one taken from the link.
    const REPO_ID = '4242';
    const ctx = { api: API, repo: REPO, state: 'draft', repoId: REPO_ID };
    t('⭐ the next cursor: from the one rel="next" link on this API\'s collection and this state, decoded — and no rel="next", an empty header or none at all ends the walk', [advisoryListNextCursor(nextOf(own('Y3Vy+c29y/OnYy==')), ctx), advisoryListNextCursor(`<${own('abc')}>; rel="prev"`, ctx), advisoryListNextCursor('', ctx), advisoryListNextCursor(null, ctx), advisoryListNextCursor(`<${own('abc')}>; rel="next last"`, ctx)], [{ after: 'Y3Vy+c29y/OnYy==' }, { after: null }, { after: null }, { after: null }, { after: 'abc' }]);
    t('a relation compares case-insensitively (RFC 8288 §3.3): REL="NEXT", rel="Next" and a mixed-case relation list each name the next page', [advisoryListNextCursor(`<${own('abc')}>; REL="NEXT"`, ctx), advisoryListNextCursor(`<${own('abc')}>; rel="Next"`, ctx), advisoryListNextCursor(`<${own('abc')}>; rel="Last NEXT"`, ctx), advisoryListNextCursor(`<${own('abc')}>; rel="next", <${own('def')}>; rel="NEXT"`, ctx)], [{ after: 'abc' }, { after: 'abc' }, { after: 'abc' }, { fail: ADVISORY_LIST_CURSOR_REFUSED }]);
    const refusedLinks = [
      `<${own('abc').replace('https://api.github.com', 'https://evil.test')}>; rel="next"`,
      `<${own('abc').replace('https://', 'http://')}>; rel="next"`,
      `<https://api.github.com/repositories/1/security-advisories?state=draft&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/security-advisories/?state=draft&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/issues?state=draft&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/0${REPO_ID}/security-advisories?state=draft&per_page=100&after=abc>; rel="next"`,
      `<https://evil.test/repositories/${REPO_ID}/security-advisories?state=draft&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/security-advisories?state=closed&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/security-advisories?state=draft&per_page=100&page=2>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/security-advisories?state=draft&per_page=100&after=${'a'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS + 1)}>; rel="next"`,
      `<${own('abc').replace(`/repos/${REPO}/`, `/repos/${TARGET_OWNER}/objectui/`)}>; rel="next"`,
      `<${own('abc').replace('security-advisories?', 'security-advisories/?')}>; rel="next"`,
      `<${own('abc', 'published')}>; rel="next"`,
      `<${API}/repos/${REPO}/security-advisories?per_page=100&after=abc>; rel="next"`,
      `<${own('abc')}&state=closed>; rel="next"`,
      `<${API}/repos/${REPO}/security-advisories?state=draft&per_page=100>; rel="next"`,
      `<${own('abc')}&after=def>; rel="next"`,
      `<${own('a'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS + 1))}>; rel="next"`,
      `<${own(`${MARKER} x`)}>; rel="next"`,
      `<${own('abc')}>; rel="next", <${own('def')}>; rel="next"`,
      `<not a url>; rel="next"`,
    ];
    t('⛔ every other next link is FAILED, with the one sentence: another host, plain http, the numeric path of ANOTHER repository id, this id with a trailing slash, on another collection, with a leading zero, on another host, in another state, paged with no cursor, and with an over-long cursor, another repository, a trailing slash, another state, no state, two states, no cursor, two cursors, an over-long cursor, a cursor outside its shape, two next links, an unparsable URL and a header that is no string', [...refusedLinks, 17].map((link) => advisoryListNextCursor(link, ctx)), [...refusedLinks, 17].map(() => ({ fail: ADVISORY_LIST_CURSOR_REFUSED })));
    t('⛔ the cursor\'s shape: base64 and base64url characters and a pad, one to 256 — never empty, a space, a percent sign, an ampersand or one character more; and the refusal names no link, no cursor and no marker', [ADVISORY_LIST_CURSOR_MAX_CHARS, ['Y3Vy+c29y/OnYy==', 'abc_DEF-123', 'a'.repeat(256)].every((c) => ADVISORY_LIST_CURSOR_SHAPE.test(c)), ['', 'a b', 'a%2B', 'a&b', 'a'.repeat(257)].some((c) => ADVISORY_LIST_CURSOR_SHAPE.test(c)), [MARKER, 'evil.test', 'after='].some((needle) => ADVISORY_LIST_CURSOR_REFUSED.includes(needle))], [256, true, false, false]);
    // ⭐ The real next-link shape: GitHub's Link header names the collection by the repository's NUMERIC id
    // (`/repositories/{id}/…`, as its pagination guide shows for a request to `/repos/{owner}/{name}/…`), carries the
    // request's filters and, beside a cursor, a `page` — the shape measured on this repository's cursor-paged issues.
    const CURSOR_REAL = 'Y3Vyc29yOnYyOpK0+Zm9v/YmFy==';
    const realNext = `<https://api.github.com/repositories/${REPO_ID}/security-advisories?per_page=100&state=draft&after=${encodeURIComponent(CURSOR_REAL)}&page=2>; rel="next"`;
    const noId = { api: API, repo: REPO, state: 'draft' };
    t('⭐ the REAL next-link shape — the collection by numeric id, per_page, state, an encoded cursor and a page — is followed on its decoded cursor when the id is the repository\'s own; with no id read the rule asks for it, and never takes the link\'s', [advisoryListNextCursor(realNext, ctx), advisoryListNextCursor(realNext, noId), advisoryListNextCursor(realNext, { ...noId, repoId: null }), advisoryListNextCursor(realNext, { ...ctx, repoId: '4243' }), advisoryListNextCursor(realNext.replace('&page=2', '&page=2&before='), ctx)], [{ after: CURSOR_REAL }, { needsRepoId: true }, { needsRepoId: true }, { fail: ADVISORY_LIST_CURSOR_REFUSED }, { after: CURSOR_REAL }]);
    t('…and the numeric form asks for the id only once its state and cursor already hold: off the state, with no cursor, or with an ill-shaped one it is refused outright, no read', [advisoryListNextCursor(realNext.replace('state=draft', 'state=closed'), noId), advisoryListNextCursor(realNext.replace(/&after=[^&]*/, ''), noId), advisoryListNextCursor(realNext.replace(/after=[^&]*/, 'after=a%20b'), noId)], [{ fail: ADVISORY_LIST_CURSOR_REFUSED }, { fail: ADVISORY_LIST_CURSOR_REFUSED }, { fail: ADVISORY_LIST_CURSOR_REFUSED }]);
    t("the repository's own id is read from its 200 answer alone — a positive safe integer under its own full name, the name compared case-insensitively; anything else reads no id", [advisoryListRepoIdOf({ status: 200, json: { id: 4242, full_name: REPO } }, REPO), advisoryListRepoIdOf({ status: 200, json: { id: 4242, full_name: REPO.toUpperCase() } }, REPO), ...[{ status: 404, json: { id: 4242, full_name: REPO } }, { status: 200, json: { id: '4242', full_name: REPO } }, { status: 200, json: { id: 0, full_name: REPO } }, { status: 200, json: { id: -1, full_name: REPO } }, { status: 200, json: { id: 4.5, full_name: REPO } }, { status: 200, json: { id: 4242, full_name: 'someone/else' } }, { status: 200, json: { id: 4242 } }, { status: 200, json: null }, { status: 200, json: [4242] }, null].map((a) => advisoryListRepoIdOf(a, REPO))], ['4242', '4242', ...Array.from({ length: 10 }, () => null)]);
    // ⛔ The diagnostic a refusal prints: the link's shape, never one of its values.
    const shapeLinks = [...refusedLinks, `<https://api.github.com/repos/${REPO.toUpperCase()}/security-advisories?state=draft&after=${encodeURIComponent(CURSOR_REAL)}>; rel="next"`, realNext.replace(/after=[^&]*/, `after=${encodeURIComponent(`${MARKER} ${CURSOR_REAL}`)}`), realNext.replace('&page=2', `&${encodeURIComponent(MARKER)}=1`), 17, '', null];
    const shapes = shapeLinks.map((link) => advisoryListLinkShape(link, ctx));
    const [owner, name] = REPO.split('/');
    const valueLeaks = shapes.filter((text) => [CURSOR_REAL, encodeURIComponent(CURSOR_REAL), 'abc', 'def', REPO_ID, '1/', owner, name, 'objectui', 'evil.test', 'api.github.com', 'closed', 'published', MARKER, 'aaaa'].some((v) => text.includes(v)));
    t('⛔ the refusal diagnostic prints the SHAPE alone — for every refused link, a numeric one, one in another letter case, a cursor and a parameter name carrying the marker — no cursor, id, owner, name, host, state or marker: a value never reaches the job log', [shapes.length, valueLeaks], [shapeLinks.length, []], valueLeaks.join(' | '));
    t('⭐ the diagnostic pinned on the real shape: the next-link count, the origin, the path with ID in place of the id and whether it is the repository\'s, the query NAMES in order, and of state and after only how they stand', [advisoryListLinkShape(realNext, { ...ctx, repoId: '4243' }), advisoryListLinkShape(realNext, noId), advisoryListLinkShape(`<https://api.github.com/repos/${REPO}/security-advisories/?state=closed&after=${'a'.repeat(300)}>; rel="next"`, ctx), advisoryListLinkShape(`<${own('abc')}>; rel="next", <${own('def')}>; rel="next"`, ctx), advisoryListLinkShape(17, ctx), advisoryListLinkShape('<not a url>; rel="next"', ctx)], ["link shape: 1 rel=\"next\" link(s); on the relay's API origin; path /repositories/ID/security-advisories (ID another repository's); query names [per_page,state,after,page]; state the walk's; after in its shape", "link shape: 1 rel=\"next\" link(s); on the relay's API origin; path /repositories/ID/security-advisories (ID not compared: the repository id was not read); query names [per_page,state,after,page]; state the walk's; after in its shape", "link shape: 1 rel=\"next\" link(s); on the relay's API origin; path /repos/OWNER/NAME/security-advisories/ (OWNER/NAME this repository); query names [state,after]; state not the walk's; after over its length cap", "link shape: 2 rel=\"next\" link(s); on the relay's API origin; path /repos/OWNER/NAME/security-advisories (OWNER/NAME this repository); query names [state,per_page,after]; state the walk's; after in its shape", 'link shape: the Link header is no string', 'link shape: 1 rel="next" link(s); the first is no absolute URL']);
    // A page's fences.
    const item = (extra = {}) => ({ ghsa_id: GHSA, state: 'draft', severity: 'high', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z', summary: MARKER, description: MARKER, vulnerabilities: [{ package: { ecosystem: 'npm', name: MARKER } }], credits: [{ login: MARKER }], html_url: `https://github.test/${MARKER}`, ...extra });
    const page = (json, status = 200) => ({ status, json });
    const pageFails = [page([item()]), page([]), page({ message: 'Not Found' }, 404), page({ message: 'Resource not accessible by integration' }, 403), page({}), page(null), page([item({ state: 'triage' })]), page([item({ state: 'published' })]), page([item({ ghsa_id: MARKER })]), page([item({ ghsa_id: undefined })]), page(['x']), page([[item()]])].map((pg) => advisoryListPageFailure(pg, 'draft'));
    t('⛔ a page holds only as 200 with a list of advisories in the state it asked for — an empty list among them; a refusal, a non-list, an item in another state, one with no or a malformed id, and an item that is no object each fail, naming the status alone', pageFails, [null, null, 'a page of the listing answered HTTP 404', 'a page of the listing answered HTTP 403', 'a page of the listing answered HTTP 200 with no list', 'a page of the listing answered HTTP 200 with no list', ...Array.from({ length: 6 }, () => 'a page of the listing lists an item that is not an advisory in the state the page asked for')]);
    const fieldFails = [item({ severity: null }), item({ severity: 'critical', created_at: '2026-11-01T00:00:00.123Z', updated_at: '2026-11-02T08:00:00+08:00' }), item({ severity: { level: MARKER } }), item({ severity: 'catastrophic' }), item({ severity: 'HIGH' }), item({ severity: undefined }), item({ created_at: 1730000000 }), item({ updated_at: MARKER }), item({ updated_at: '2026-11-02' }), item({ created_at: ['2026-11-01T00:00:00Z'] })].map((it) => advisoryListPageFailure(page([item(), it]), 'draft'));
    const sentenceOf = (...fields) => `a page of the listing lists an advisory whose ${fields.length > 1 ? `${fields.slice(0, -1).join(', ')} and ${fields.at(-1)} are not of the fields' declared shapes` : `${fields[0]} is not of the field's declared shape`}`;
    t("⛔ a page holds only when every advisory's severity is one of the platform's four or null and its created_at and updated_at are ISO-8601 strings (fractions and offsets among them) or null; a nested severity carrying the marker, a made-up or upper-case word, a missing severity, a number, prose, a bare date or a list for a date each fail with one sentence that names the failing field and echoes no value", [[...ADVISORY_LIST_SEVERITIES], ADVISORY_LIST_TIMESTAMP_SHAPE.test('2026-11-01T00:00:00Z'), fieldFails, fieldFails.some((x) => x !== null && /ADVISORY LIST MARKER|catastrophic|HIGH|1730000000|2026-11-02/.test(x))], [['critical', 'high', 'medium', 'low'], true, [null, null, ...Array.from({ length: 4 }, () => sentenceOf('severity')), sentenceOf('created_at'), sentenceOf('updated_at'), sentenceOf('updated_at'), sentenceOf('created_at')], false]);
    // ⭐ The platform's schema declares created_at and updated_at nullable: null is an answer, never a refusal.
    const nullDates = [item({ created_at: null }), item({ updated_at: null }), item({ severity: null, created_at: null, updated_at: null })].map((it) => advisoryListPageFailure(page([item(), it]), 'draft'));
    const absent = (field) => {
      const it = item();
      delete it[field];
      return advisoryListPageFailure(page([item(), it]), 'draft');
    };
    t('⭐ a null created_at, a null updated_at, and an advisory whose severity and both dates are all null each hold — the platform\'s repository-advisory schema declares all three nullable — while a field the advisory LACKS still fails, naming that field', [nullDates, ['severity', 'created_at', 'updated_at'].map(absent)], [[null, null, null], [sentenceOf('severity'), sentenceOf('created_at'), sentenceOf('updated_at')]]);
    // ⛔ The refusal names every failing field, in the declared order, and nothing else.
    const several = [item({ severity: 'catastrophic', updated_at: 1730000000 }), item({ created_at: MARKER, updated_at: MARKER, severity: 'HIGH' })].map((it) => advisoryListPageFailure(page([item(), it]), 'draft'));
    const split = advisoryListPageFailure(page([item({ severity: 'catastrophic' }), item({ updated_at: '2026-11-02' })]), 'draft');
    t("⛔ a refusal names EVERY failing field in the declared order — severity, created_at, updated_at — across the whole page, one advisory or several, and no value: the run says which field to measure, never what it held", [ADVISORY_LIST_FIELD_SHAPES.map((x) => x.field), several, split, [advisoryListFieldSentence(['created_at']), advisoryListFieldSentence(['severity', 'created_at', 'updated_at'])], [...several, split].some((x) => /ADVISORY LIST MARKER|catastrophic|HIGH|1730000000|2026-11-02/.test(x))], [['severity', 'created_at', 'updated_at'], [sentenceOf('severity', 'updated_at'), sentenceOf('severity', 'created_at', 'updated_at')], sentenceOf('severity', 'updated_at'), [sentenceOf('created_at'), sentenceOf('severity', 'created_at', 'updated_at')], false]);
    // The projection.
    const projected = advisoryListProjection(item());
    const json = advisoryListPlaintext([item(), item({ ghsa_id: 'GHSA-wxyz-2345-abcd', state: 'triage', severity: null })]);
    t('⭐ projected BEFORE the seal: exactly ghsa_id, state, severity, created_at and updated_at, as the platform answered them — no summary, description, vulnerability, credit or URL, and the marker nowhere in the plaintext; the count beside the items; a field the item lacks is absent, never invented', [[...ADVISORY_LIST_FIELDS], Object.keys(projected), json.includes(MARKER), JSON.parse(json), advisoryListProjection({ ghsa_id: GHSA })], [['ghsa_id', 'state', 'severity', 'created_at', 'updated_at'], ['ghsa_id', 'state', 'severity', 'created_at', 'updated_at'], false, { count: 2, advisories: [{ ghsa_id: GHSA, state: 'draft', severity: 'high', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }, { ghsa_id: 'GHSA-wxyz-2345-abcd', state: 'triage', severity: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }] }, { ghsa_id: GHSA }]);
    // The pad: one sealed size whatever the count. The longest fake item a listing carries (critical, every field).
    const longest = (k) => ({ ghsa_id: `GHSA-${String(k).padStart(4, '0')}-2345-wxyz`, state: 'triage', severity: 'critical', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' });
    let fits = 0;
    while (advisoryListPadded(advisoryListPlaintext(Array.from({ length: fits + 1 }, (_, k) => longest(k)))) !== null) fits++;
    const aadList = advisorySealAad({ requestId: 'fw-20261108T000000Z-abc123', action: 1, op: 'advisory_list' });
    const sealedFor = (n) => sealAdvisoryRead({ plaintext: advisoryListPadded(advisoryListPlaintext(Array.from({ length: n }, (_, k) => longest(k)))), publicKey: READER.spki, aad: aadList });
    const sizes = [0, 1, fits].map((n) => {
      const sealed = sealedFor(n);
      return [sealed.length, advisoryReadParts(sealed)?.length, JSON.parse(openAdvisoryRead({ sealed, privateKey: READER.privateKey, aad: aadList })).count];
    });
    t(`⭐ the pad: zero, one and the most that fit (${fits} of the longest fake item, ${Buffer.byteLength(JSON.stringify(longest(0)))} bytes each) seal to ONE length — 40,000 characters in 10 parts — opening to their own count; one more is refused, so nothing is emitted`, [ADVISORY_LIST_PADDED_BYTES, sizes, advisoryListPadded(advisoryListPlaintext(Array.from({ length: fits + 1 }, (_, k) => longest(k)))), fits >= 200 && fits < 240], [29939, [[40000, 10, 0], [40000, 10, 1], [40000, 10, fits]], null, true]);
    const padded = advisoryListPadded(advisoryListPlaintext([item()]));
    t('the padded plaintext is the JSON and trailing spaces, exactly the channel\'s size, and parses as the JSON; the display alone trims the pad', [Buffer.byteLength(padded, 'utf8'), JSON.parse(padded).count, advisoryListDisplay(padded) === advisoryListPlaintext([item()]), padded.slice(advisoryListPlaintext([item()]).length).trim()], [29939, 1, true, '']);
    // The associated data.
    const RID = 'fw-20261102T000000Z-abc123';
    t("⭐ the shared associated data: advisory_read's under advisorySealAad is advisoryReadAad's, byte for byte, and that is the old spelling", [Buffer.compare(advisorySealAad({ requestId: RID, action: 1, op: 'advisory_read', ghsaId: GHSA }), advisoryReadAad({ requestId: RID, action: 1, ghsaId: GHSA })), advisorySealAad({ requestId: RID, action: 1, op: 'advisory_read', ghsaId: GHSA }).toString('utf8')], [0, `fleet-write:advisory_read:v1 request=${RID} action=1 ghsa_id=${GHSA}`]);
    const opensUnder = (sealed, aad) => {
      try {
        openAdvisoryRead({ sealed, privateKey: READER.privateKey, aad });
        return 'opened';
      } catch (e) {
        return e.message === ADVISORY_READ_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
      }
    };
    const sealedList = sealedFor(1);
    t("⛔ the listing's binds the request id, the action and the op: it opens under its own, and never under another request, another action, a read's associated data, or a read's with no id; any other op throws", [advisorySealAad({ requestId: RID, action: 2, op: 'advisory_list' }).toString('utf8'), opensUnder(sealedList, aadList), opensUnder(sealedList, advisorySealAad({ requestId: 'fw-20261108T000000Z-abc124', action: 1, op: 'advisory_list' })), opensUnder(sealedList, advisorySealAad({ requestId: 'fw-20261108T000000Z-abc123', action: 2, op: 'advisory_list' })), opensUnder(sealedList, advisoryReadAad({ requestId: 'fw-20261108T000000Z-abc123', action: 1, ghsaId: GHSA })), opensUnder(sealedList, advisoryReadAad({ requestId: 'fw-20261108T000000Z-abc123', action: 1 })), (() => { try { advisorySealAad({ requestId: RID, action: 1, op: 'comment' }); return 'bound'; } catch { return 'threw'; } })()], [`fleet-write:advisory_read:v1 request=${RID} action=2 op=advisory_list`, 'opened', 'refused', 'refused', 'refused', 'refused', 'threw']);
    // The sentences.
    const sentences = [ADVISORY_LIST_LANDED, ADVISORY_LIST_OVER_CAP, ADVISORY_LIST_CAP_HIT, ADVISORY_LIST_REPEATED, ADVISORY_LIST_SENDER_REFUSED, ADVISORY_LIST_UNREACHED, ADVISORY_LIST_CURSOR_REFUSED, ADVISORY_LIST_SHORT_PAGE_NEXT, ...pageFails.filter(Boolean), ...fieldFails.filter(Boolean)];
    t('⛔ every sentence a listing prints names no id, no state word, no severity, no digit but its own caps and statuses, and no marker — the landed row says it landed and nothing more', [sentences.filter((x) => /GHSA|\b(?:triage|draft|closed|published|critical|high|medium|low)\b|ADVISORY LIST MARKER/.test(x)), ADVISORY_LIST_LANDED, sentences.flatMap((x) => x.match(/\d+/g) ?? []).filter((d) => !['3', '29939', '10', '200', '404', '403'].includes(d))], [[], "sealed the listing to the seat's one-time key, padded to the run's full notice size so its length says nothing — only that seat's process opens it", []]);
  }

  // ── dependabot_list: the one row that lists Dependabot alerts, sealed the listing's way ─────────────
  battery("dependabot_list: public_key alone — no state, page, cursor or query the caller can pass; a stroke of its own whose token alone carries vulnerability-alerts READ under the target-write sender gate, spelled permission_vulnerability_alerts=read and EMPTY on every other op's stroke, minted by the workflow from that output alone; the open state alone at 100 a page under a 3-page cap; the next cursor taken only from one rel=next link on this API's alerts collection and the open state; each page fenced; each alert projected to ten fields before the seal; the JSON padded to the listing's one sealed size; its own associated data; every other dependabot path refused; and no number, package, cursor or marker in any sentence");
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const API = 'https://api.github.com';
    const dl = (extra = {}) => ({ op: 'dependabot_list', public_key: READER.spki, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const errorsOf = (action) => validatePayload(one(action)).errors;
    const MARKER = 'DEPENDABOT LIST MARKER';
    // The row and its one request.
    t('the row: public_key alone, nothing optional; vulnerability-alerts at READ, alone, the target-write gate; no second repository, no alsoSpends, no closed inputs', [OPS.dependabot_list.required, OPS.dependabot_list.optional, OPS.dependabot_list.permission, OPS.dependabot_list.grant, OPS.dependabot_list.alone, OPS.dependabot_list.senderGate, OPS.dependabot_list.secondRepo ?? null, OPS.dependabot_list.alsoSpends ?? null, OPS.dependabot_list.closedInputs ?? null], [['public_key'], [], 'vulnerability-alerts', 'read', true, 'target-write', null, null, null]);
    const asked = OPS.dependabot_list.requests(dl(), REPO);
    t('its one request is a GET of the bare alerts collection — no body, no write — carrying the key alone to the executor, which spells the pages; it reaches no refused family', [asked.length, asked[0].verb, asked[0].path, 'body' in asked[0], asked[0].dependabotList, REFUSED_PATH_FAMILIES.filter((re) => re.test(asked[0].path)).length], [1, 'GET', `/repos/${REPO}/dependabot/alerts`, false, { publicKey: READER.spki }, 0]);
    // The validator.
    const accepted = validatePayload(one(dl()));
    t('accepted: one listing with a fresh key, normalised to exactly what was sent', [accepted.ok, accepted.payload?.actions[0]], [true, dl()], accepted.errors.join(' | '));
    const takes = 'is not a key `dependabot_list` takes (it takes public_key)';
    t('⛔ refused BY NAME beside a listing: a state, a severity, an ecosystem, a package, a manifest, a scope, a page size, a page, a cursor either way, a sort, a direction, an alert number, a private key and a body — the caller names nothing but the key', ['state', 'severity', 'ecosystem', 'package', 'manifest', 'scope', 'per_page', 'page', 'after', 'before', 'sort', 'direction', 'number', 'alert_number', 'private_key', 'body'].filter((key) => !refuses(one(dl({ [key]: 'x' })), `actions[0].${key} ${takes}`)), []);
    t("⛔ refused: the key missing, and a malformed key — judged as the read's, never echoed", [refuses(one({ op: 'dependabot_list' }), 'actions[0].public_key is required by `dependabot_list`'), refuses(one(dl({ public_key: MARKER })), 'actions[0].public_key must be one X25519 public key'), errorsOf(dl({ public_key: MARKER })).some((e) => e.includes(MARKER))], [true, true, false]);
    t('⛔ fence alone, refused: a listing beside a comment, beside the advisory listing either way, and two listings', [refuses(fixturePayload({ actions: [dl(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `dependabot_list` — its token carries vulnerability-alerts read'), refuses(fixturePayload({ actions: [dl(), { op: 'advisory_list', public_key: keyPair().spki }] }), 'actions[1] is `advisory_list` in a stroke that carries a `dependabot_list`'), refuses(fixturePayload({ actions: [{ op: 'advisory_list', public_key: keyPair().spki }, dl()] }), 'in a stroke that carries a `advisory_list`'), refuses(fixturePayload({ actions: [dl(), dl({ public_key: keyPair().spki })] }), 'a stroke carries exactly ONE `dependabot_list` and nothing else')], [true, true, true, true]);
    // ⭐ The grant: minted for this stroke alone, never for another.
    const stroke = validatePayload(one(dl())).payload;
    t("⭐ fence grant: a listing's stroke mints the five literal grants plus vulnerability-alerts READ — never write, and no repository-advisories — for ONE repository, spelled permission_vulnerability_alerts=read through its own input", [tokenPermissionsOf(stroke), tokenRepositoriesOf(stroke), outputLine(stroke, 'permission_vulnerability_alerts'), outputLine(stroke, 'permission_repository_advisories'), outputLine(stroke, 'permission_actions'), outputLine(stroke, 'permission_merge_queues')], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'vulnerability-alerts': 'read' }, [REPO], 'permission_vulnerability_alerts=read', 'permission_repository_advisories=', 'permission_actions=', 'permission_merge_queues=']);
    const minimalOf = {
      comment: { issue: 1, body: 'b' }, comment_edit: { comment_id: 1, body: 'b' }, labels_add: { issue: 1, labels: ['a'] }, labels_remove: { issue: 1, labels: ['a'] },
      assign: { issue: 1, assignees: ['u'] }, unassign: { issue: 1, assignees: ['u'] }, issue_patch: { issue: 1, state: 'closed' }, issue_create: { title: 't', body: 'b' },
      pr_create: { title: 't', head: 'h', base: 'main' }, pr_request_reviewers: { pull: 1, reviewers: ['u'] }, pr_update_branch: { pull: 1, expected_head_sha: SHA }, pr_ready: { pull: 1 }, pr_draft: { pull: 1 },
      automerge_enable: { pull: 1 }, automerge_disable: { pull: 1 }, pr_enqueue_front: { pull: 1, expected_head_sha: SHA }, pr_dequeue: { pull: 1, expected_head_sha: SHA, cause: 'conflict', reason: 'r' }, mailbox_branch_delete: { pull: 1, branch: 'claude/mailbox-ui-3' }, transfer: { issue: 1, target_repo: `${TARGET_OWNER}/objectui` },
      workflow_dispatch: { workflow: WORKFLOW_DISPATCH_ALLOWLIST[0], ref: WORKFLOW_DISPATCH_REF }, run_rerun_failed: { run_id: 1 }, version_pr_runs_approve: { pull: 1 }, sub_issue_add: { issue: 1, sub_issue: 2 }, sub_issue_remove: { issue: 1, sub_issue: 2 },
      advisory_report: { summary: 's', description: 'd' }, advisory_create: { summary: 's', description: 'd', packages: ['p'] }, advisory_collaborators_add: { ghsa_id: GHSA, collaborators: ['u'] }, advisory_versions: { ghsa_id: GHSA, versions: [VERSION] }, advisory_state: { ghsa_id: GHSA, advisory_state: 'draft' },
      advisory_read: { ghsa_id: GHSA, public_key: READER.spki }, advisory_list: { public_key: READER.spki },
      advisory_note: { ghsa_id: GHSA, sealed_note: NOTE_SEALED }, advisory_rewrite: { ghsa_id: GHSA, sealed_note: REWRITE_SEALED }, advisory_severity: { ghsa_id: GHSA, severity: 'high' },
    };
    const others = OP_NAMES.filter((op) => op !== 'dependabot_list');
    t('…the ledger of every other op is every op but this one, no more and no less', Object.keys(minimalOf).sort(), [...others].sort());
    const vaLine = (actions) => {
      const v = validatePayload(fixturePayload({ actions }));
      return v.ok ? [outputLine(v.payload, 'permission_vulnerability_alerts'), 'vulnerability-alerts' in tokenPermissionsOf(v.payload)] : `refused: ${v.errors.join(' | ')}`;
    };
    t("⛔ NO OTHER STROKE'S MINT GAINS IT: every other op writes an EMPTY permission_vulnerability_alerts and its token map lacks vulnerability-alerts — each alone in its stroke, and the stroke of them all that shares one token", [others.filter((op) => JSON.stringify(vaLine([{ op, ...minimalOf[op] }])) !== JSON.stringify(['permission_vulnerability_alerts=', false])), vaLine(others.filter((op) => !OPS[op].secondRepo && !OPS[op].alone).map((op) => ({ op, ...minimalOf[op] })))], [[], ['permission_vulnerability_alerts=', false]]);
    const repoRoot = resolve(SELF_PATH, '../../../..');
    const workflowText = readFileSync(resolve(repoRoot, '.github/workflows/fleet-write.yml'), 'utf8');
    t("⛔ the workflow mints permission-vulnerability-alerts ONCE, from the validator's permission_vulnerability_alerts output — never as a literal, which would mint it for every stroke — and names no alert path", [[...workflowText.matchAll(/^\s+permission-vulnerability-alerts:\s*\$\{\{\s*steps\.validate\.outputs\.permission_vulnerability_alerts\s*\}\}\s*$/gm)].length, [...workflowText.matchAll(/^\s+permission-vulnerability-alerts:/gm)].length, /^\s+permission-vulnerability-alerts:\s*(read|write)\s*$/m.test(workflowText), workflowText.includes('dependabot/alerts?')], [1, 1, false, false]);
    // The pages.
    t('the state is open alone at 100 a page, under a cap of 3 pages', [DEPENDABOT_LIST_STATE, DEPENDABOT_LIST_PAGE_SIZE, DEPENDABOT_LIST_PAGE_CAP], ['open', 100, 3]);
    t("each page's path is the alerts collection, the open state, the page size and at most one encoded cursor — in the page shape, caught by no refused family; the call prints the state, never a cursor", [dependabotListPagePath(REPO), dependabotListPagePath(REPO, 'Y3Vy+c29y/OnYy=='), [dependabotListPagePath(REPO), dependabotListPagePath(REPO, 'A'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS)), dependabotListPagePath(REPO, 'Y3Vy+c29y/OnYy==')].every((path) => DEPENDABOT_LIST_PAGE_PATH_SHAPE.test(path) && !REFUSED_PATH_FAMILIES.some((re) => re.test(path))), dependabotListCall(REPO)], [`/repos/${REPO}/dependabot/alerts?state=open&per_page=100`, `/repos/${REPO}/dependabot/alerts?state=open&per_page=100&after=Y3Vy%2Bc29y%2FOnYy%3D%3D`, true, `GET /repos/${REPO}/dependabot/alerts?state=open&per_page=100`]);
    // ⛔ Every other Dependabot path stays refused: the family's negative lookahead admits the collection and its page shape alone.
    const tails = ['alerts/7', 'alerts/7/', 'alerts?state=dismissed&per_page=100', 'alerts?state=open', 'alerts?state=open&per_page=100&after=a b', 'alerts?state=open&per_page=100&page=2', 'alerts/', 'secrets', 'secrets/public-key', 'secrets/X', 'alerts?state=open&per_page=100&after=abc&x=1'];
    t('⛔ every other Dependabot path is caught by a refused family — one alert, its PATCH path, another state, no page size, a cursor off its shape, a page number, a trailing slash, the secrets endpoints and a tail — while the collection and its page shape are caught by none', [tails.filter((tail) => !REFUSED_PATH_FAMILIES.some((re) => re.test(`/repos/${REPO}/dependabot/${tail}`))), [`/repos/${REPO}/dependabot/alerts`, dependabotListPagePath(REPO), dependabotListPagePath(REPO, 'abc')].map((path) => REFUSED_PATH_FAMILIES.filter((re) => re.test(path)).length), DEPENDABOT_LIST_PAGE_PATH_SHAPE.test(`/repos/${REPO}/dependabot/alerts?state=dismissed&per_page=100`)], [[], [0, 0, 0], false]);
    // The cursor.
    const own = (after) => `${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100&after=${encodeURIComponent(after)}`;
    const REPO_ID = '4242';
    const ctx = { api: API, repo: REPO, repoId: REPO_ID };
    t('⭐ the next cursor: from the one rel="next" link on this API\'s alerts collection and the open state, decoded — and no rel="next", an empty header or none at all ends the walk', [dependabotListNextCursor(`<${own('Y3Vy+c29y/OnYy==')}>; rel="next", <${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100>; rel="first"`, ctx), dependabotListNextCursor(`<${own('abc')}>; rel="prev"`, ctx), dependabotListNextCursor('', ctx), dependabotListNextCursor(null, ctx), dependabotListNextCursor(`<${own('abc')}>; REL="Next"`, ctx)], [{ after: 'Y3Vy+c29y/OnYy==' }, { after: null }, { after: null }, { after: null }, { after: 'abc' }]);
    const refusedLinks = [
      `<${own('abc').replace('https://api.github.com', 'https://evil.test')}>; rel="next"`,
      `<${own('abc').replace('https://', 'http://')}>; rel="next"`,
      `<https://api.github.com/repositories/1/dependabot/alerts?state=open&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/dependabot/alerts/?state=open&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/security-advisories?state=open&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/0${REPO_ID}/dependabot/alerts?state=open&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/dependabot/alerts?state=dismissed&per_page=100&after=abc>; rel="next"`,
      `<https://api.github.com/repositories/${REPO_ID}/dependabot/alerts?state=open&per_page=100&page=2>; rel="next"`,
      `<${own('abc').replace(`/repos/${REPO}/`, `/repos/${TARGET_OWNER}/objectui/`)}>; rel="next"`,
      `<${own('abc').replace('alerts?', 'alerts/7?')}>; rel="next"`,
      `<${API}/repos/${REPO}/dependabot/alerts?per_page=100&after=abc>; rel="next"`,
      `<${own('abc')}&state=fixed>; rel="next"`,
      `<${API}/repos/${REPO}/dependabot/alerts?state=open&per_page=100>; rel="next"`,
      `<${own('abc')}&after=def>; rel="next"`,
      `<${own('a'.repeat(ADVISORY_LIST_CURSOR_MAX_CHARS + 1))}>; rel="next"`,
      `<${own(`${MARKER} x`)}>; rel="next"`,
      `<${own('abc')}>; rel="next", <${own('def')}>; rel="next"`,
      `<not a url>; rel="next"`,
    ];
    t('⛔ every other next link is FAILED, with the one sentence: another host, plain http, ANOTHER repository id, a trailing slash, another collection, a leading zero, another state, a page with no cursor, another repository, one alert, no state, two states, no cursor, two cursors, an over-long cursor, a cursor outside its shape, two next links, an unparsable URL and a header that is no string', [...refusedLinks, 17].map((link) => dependabotListNextCursor(link, ctx)), [...refusedLinks, 17].map(() => ({ fail: DEPENDABOT_LIST_CURSOR_REFUSED })));
    const CURSOR_REAL = 'Y3Vyc29yOnYyOpK0+Zm9v/YmFy==';
    const realNext = `<https://api.github.com/repositories/${REPO_ID}/dependabot/alerts?per_page=100&state=open&after=${encodeURIComponent(CURSOR_REAL)}&page=2>; rel="next"`;
    const noId = { api: API, repo: REPO };
    t("⭐ the numeric next link — the collection by the repository's id — is followed on its decoded cursor when the id is the repository's own; with no id read the rule asks for it, and never takes the link's; off the state or the cursor shape it is refused outright, no read", [dependabotListNextCursor(realNext, ctx), dependabotListNextCursor(realNext, noId), dependabotListNextCursor(realNext, { ...ctx, repoId: '4243' }), dependabotListNextCursor(realNext.replace('state=open', 'state=fixed'), noId), dependabotListNextCursor(realNext.replace(/after=[^&]*/, 'after=a%20b'), noId)], [{ after: CURSOR_REAL }, { needsRepoId: true }, { fail: DEPENDABOT_LIST_CURSOR_REFUSED }, { fail: DEPENDABOT_LIST_CURSOR_REFUSED }, { fail: DEPENDABOT_LIST_CURSOR_REFUSED }]);
    const shapeLinks = [...refusedLinks, realNext.replace(/after=[^&]*/, `after=${encodeURIComponent(`${MARKER} ${CURSOR_REAL}`)}`), realNext.replace('&page=2', `&${encodeURIComponent(MARKER)}=1`), 17, '', null];
    const shapes = shapeLinks.map((link) => dependabotListLinkShape(link, ctx));
    const [owner, name] = REPO.split('/');
    const leaks = shapes.filter((text) => [CURSOR_REAL, encodeURIComponent(CURSOR_REAL), 'abc', 'def', REPO_ID, owner, name, 'objectui', 'evil.test', 'api.github.com', 'dismissed', 'fixed', MARKER, 'aaaa'].some((v) => text.includes(v)));
    t('⛔ the refusal diagnostic prints the SHAPE alone — no cursor, id, owner, name, host, state or marker — and pinned on the real numeric shape', [shapes.length, leaks, dependabotListLinkShape(realNext, { ...ctx, repoId: '4243' })], [shapeLinks.length, [], 'link shape: 1 rel="next" link(s); on the relay\'s API origin; path /repositories/ID/dependabot/alerts (ID another repository\'s); query names [per_page,state,after,page]; state the walk\'s; after in its shape'], leaks.join(' | '));
    // A page's fences.
    const alert = (extra = {}) => ({
      number: 7, state: 'open', html_url: `https://github.test/${MARKER}`, url: MARKER,
      dependency: { package: { ecosystem: 'npm', name: 'left-pad' }, manifest_path: 'pnpm-lock.yaml', scope: 'runtime' },
      security_advisory: { ghsa_id: GHSA, cve_id: MARKER, summary: MARKER, description: MARKER, severity: 'high' },
      security_vulnerability: { package: { ecosystem: 'npm', name: 'left-pad' }, severity: 'high', vulnerable_version_range: '< 1.3.1', first_patched_version: { identifier: '1.3.1' } },
      created_at: '2026-11-01T00:00:00Z', dismissed_reason: MARKER, dismissed_comment: MARKER,
      ...extra,
    });
    const page = (json, status = 200) => ({ status, json });
    const ITEM = 'a page of the listing lists an item that is not an alert in the state the page asked for';
    const pageFails = [page([alert()]), page([]), page({ message: 'Not Found' }, 404), page({ message: 'Resource not accessible by integration' }, 403), page({}), page(null), page([alert({ state: 'dismissed' })]), page([alert({ state: 'fixed' })]), page([alert({ number: 0 })]), page([alert({ number: '7' })]), page([alert({ number: undefined })]), page(['x']), page([[alert()]])].map((pg) => dependabotListPageFailure(pg));
    t('⛔ a page holds only as 200 with a list of open alerts each carrying a positive integer number — an empty list among them; a refusal, a non-list, a dismissed or fixed alert, a zero, string or missing number and an item that is no object each fail, naming the status alone', pageFails, [null, null, 'a page of the listing answered HTTP 404', 'a page of the listing answered HTTP 403', 'a page of the listing answered HTTP 200 with no list', 'a page of the listing answered HTTP 200 with no list', ...Array.from({ length: 7 }, () => ITEM)]);
    const sv = (patch) => alert({ security_vulnerability: { ...alert().security_vulnerability, ...patch } });
    const dep = (patch) => alert({ dependency: { ...alert().dependency, ...patch } });
    const pkg = (patch) => dep({ package: { ...alert().dependency.package, ...patch } });
    const fieldCases = [
      [sv({ severity: 'critical' }), null], [dep({ scope: null }), null], [dep({ scope: undefined }), null], [sv({ first_patched_version: null }), null],
      [sv({ severity: 'HIGH' }), ['severity']], [sv({ severity: { level: MARKER } }), ['severity']], [sv({ severity: null }), ['severity']],
      [pkg({ ecosystem: '' }), ['ecosystem']], [pkg({ name: 'x'.repeat(DEPENDABOT_LIST_STRING_CAPS.package + 1) }), ['package']], [pkg({ name: 7 }), ['package']],
      [dep({ manifest_path: ['a'] }), ['manifest_path']], [dep({ scope: 'optional' }), ['scope']], [sv({ vulnerable_version_range: null }), ['vulnerable_version_range']],
      [sv({ first_patched_version: '1.3.1' }), ['first_patched_version']], [sv({ first_patched_version: { identifier: null } }), ['first_patched_version']],
      [alert({ security_advisory: { ghsa_id: MARKER } }), ['ghsa_id']], [alert({ security_advisory: null }), ['ghsa_id']],
      [alert({ dependency: null }), ['ecosystem', 'package', 'manifest_path']],
      [alert({ security_vulnerability: undefined }), ['severity', 'vulnerable_version_range', 'first_patched_version']],
    ];
    const fieldFails = fieldCases.map(([it]) => dependabotListPageFailure(page([alert(), it])));
    t("⛔ a page holds only when every alert's fields are of their declared shapes — a severity of the platform's four, a capped non-empty ecosystem, package and manifest path, a scope of development, runtime, null or absent, a capped range, a patched version null or an object with a capped identifier, a GHSA id in its shape; each failure names EVERY failing field in the declared order and echoes no value", [DEPENDABOT_LIST_FIELD_SHAPES.map((x) => x.field), [...DEPENDABOT_LIST_SEVERITIES], [...DEPENDABOT_LIST_SCOPES], fieldFails, fieldFails.some((x) => x !== null && /DEPENDABOT LIST MARKER|HIGH|optional|left-pad|1\.3\.1|xxxx/.test(x))], [['severity', 'ecosystem', 'package', 'manifest_path', 'scope', 'vulnerable_version_range', 'first_patched_version', 'ghsa_id'], ['critical', 'high', 'medium', 'low'], ['development', 'runtime'], fieldCases.map(([, want]) => (want === null ? null : dependabotListFieldSentence(want))), false]);
    // The projection.
    const json = dependabotListPlaintext([alert(), alert({ number: 9, dependency: { package: { ecosystem: 'pip', name: 'requests' }, manifest_path: 'requirements.txt' } }), sv({ first_patched_version: null })]);
    t("⭐ projected BEFORE the seal: exactly the ten fields, in order, as the platform answered them — no URL, CVE, summary, description, dismissal or date, and the marker nowhere in the plaintext; the patched version crosses as its identifier or null; an absent scope stays absent, never invented; the count beside the alerts", [[...DEPENDABOT_LIST_FIELDS], Object.keys(dependabotListProjection(alert())), json.includes(MARKER), JSON.parse(json)], [['number', 'state', 'severity', 'ecosystem', 'package', 'manifest_path', 'scope', 'vulnerable_version_range', 'first_patched_version', 'ghsa_id'], ['number', 'state', 'severity', 'ecosystem', 'package', 'manifest_path', 'scope', 'vulnerable_version_range', 'first_patched_version', 'ghsa_id'], false, { count: 3, alerts: [{ number: 7, state: 'open', severity: 'high', ecosystem: 'npm', package: 'left-pad', manifest_path: 'pnpm-lock.yaml', scope: 'runtime', vulnerable_version_range: '< 1.3.1', first_patched_version: '1.3.1', ghsa_id: GHSA }, { number: 9, state: 'open', severity: 'high', ecosystem: 'pip', package: 'requests', manifest_path: 'requirements.txt', vulnerable_version_range: '< 1.3.1', first_patched_version: '1.3.1', ghsa_id: GHSA }, { number: 7, state: 'open', severity: 'high', ecosystem: 'npm', package: 'left-pad', manifest_path: 'pnpm-lock.yaml', scope: 'runtime', vulnerable_version_range: '< 1.3.1', first_patched_version: null, ghsa_id: GHSA }] }]);
    // The pad: one sealed size whatever the count, the advisory listing's own.
    const typical = (k) => alert({ number: 100000 + k, dependency: { package: { ecosystem: 'npm', name: `@objectstack/package-${k}` }, manifest_path: 'packages/some-package/package.json', scope: 'development' } });
    let fits = 0;
    while (advisoryListPadded(dependabotListPlaintext(Array.from({ length: fits + 1 }, (_, k) => typical(k)))) !== null) fits++;
    const aad = advisorySealAad({ requestId: 'fw-20261204T000000Z-abc123', action: 1, op: 'dependabot_list' });
    const sealedFor = (n) => sealAdvisoryRead({ plaintext: advisoryListPadded(dependabotListPlaintext(Array.from({ length: n }, (_, k) => typical(k)))), publicKey: READER.spki, aad });
    const sizes = [0, 1, fits].map((n) => {
      const sealed = sealedFor(n);
      return [sealed.length, advisoryReadParts(sealed)?.length, JSON.parse(openAdvisoryRead({ sealed, privateKey: READER.privateKey, aad })).count];
    });
    t(`⭐ the pad: zero, one and the most that fit (${fits} of a typical fake alert, ${Buffer.byteLength(JSON.stringify(dependabotListProjection(typical(0))))} bytes each) seal to ONE length — 40,000 characters in 10 parts — opening to their own count; one more is refused, so nothing is emitted; the size is the advisory listing's`, [DEPENDABOT_LIST_PADDED_BYTES, sizes, fits >= 100], [ADVISORY_LIST_PADDED_BYTES, [[40000, 10, 0], [40000, 10, 1], [40000, 10, fits]], true]);
    // The associated data.
    const RID = 'fw-20261204T000000Z-abc123';
    const opensUnder = (sealed, under) => {
      try {
        openAdvisoryRead({ sealed, privateKey: READER.privateKey, aad: under });
        return 'opened';
      } catch (e) {
        return e.message === ADVISORY_READ_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
      }
    };
    const sealedOne = sealedFor(1);
    t("⛔ its own associated data binds the request id, the action and the op: it opens under its own, and never under another request, another action, or the advisory listing's for the same request and action", [advisorySealAad({ requestId: RID, action: 2, op: 'dependabot_list' }).toString('utf8'), opensUnder(sealedOne, aad), opensUnder(sealedOne, advisorySealAad({ requestId: 'fw-20261204T000000Z-abc124', action: 1, op: 'dependabot_list' })), opensUnder(sealedOne, advisorySealAad({ requestId: RID, action: 2, op: 'dependabot_list' })), opensUnder(sealedOne, advisorySealAad({ requestId: RID, action: 1, op: 'advisory_list' }))], [`fleet-write:advisory_read:v1 request=${RID} action=2 op=dependabot_list`, 'opened', 'refused', 'refused', 'refused']);
    // The sentences.
    const sentences = [DEPENDABOT_LIST_LANDED, DEPENDABOT_LIST_OVER_CAP, DEPENDABOT_LIST_CAP_HIT, DEPENDABOT_LIST_REPEATED, DEPENDABOT_LIST_SENDER_REFUSED, DEPENDABOT_LIST_UNREACHED, DEPENDABOT_LIST_CURSOR_REFUSED, DEPENDABOT_LIST_SHORT_PAGE_NEXT, DEPENDABOT_LIST_ACCESS_REMEDY, ...pageFails.filter(Boolean), ...fieldFails.filter(Boolean)];
    t('⛔ every sentence a listing prints names no GHSA id, no package, no severity word, no digit but its own caps and statuses, and no marker — the landed row says it landed and nothing more', [sentences.filter((x) => /GHSA|left-pad|\b(?:critical|high|medium|low|dismissed|fixed)\b|DEPENDABOT LIST MARKER/.test(x)), DEPENDABOT_LIST_LANDED, sentences.flatMap((x) => x.match(/\d+/g) ?? []).filter((d) => !['3', '29939', '10', '200', '404', '403'].includes(d))], [[], "sealed the Dependabot alerts listing to the seat's one-time key, padded to the run's full notice size so its length says nothing — only that seat's process opens it", []]);
  }

  // ── advisory_note: the one row that appends to an advisory, sealed inbound ─────────────
  battery("advisory_note: ghsa_id and sealed_note alone — the note its own kind, ciphertext of a capped length in canonical base64url, refused before any request and never echoed or opened here; ONE PATCH of one advisory whose body is the executor's; a stroke of its own minting repository-advisories write and marked advisory_note=yes, EMPTY for every other; the workflow handing the relay's note key to the execute step for that stroke alone, and no artifact; the seal opening for its own request, action, advisory and key alone and never as a read; the key judged against the committed half; the fences, the description, the read-back and the keyed digest, printing no byte of either text");
  {
    const { createHash, createHmac } = await import('node:crypto');
    const REPO = `${TARGET_OWNER}/objectstack`;
    const MARKER = 'NOTE MARKER';
    const note = (extra = {}) => ({ op: 'advisory_note', ghsa_id: GHSA, sealed_note: NOTE_SEALED, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const aad = (over = {}) => advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_note', ghsaId: GHSA, ...over });
    const opens = (sealed, { key = RELAY.privateKey, ...over } = {}) => {
      try {
        return openAdvisoryNote({ sealed, privateKey: key, aad: aad(over) }).section;
      } catch (e) {
        return e.message === ADVISORY_NOTE_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
      }
    };
    // The row and the field.
    t('the row: ghsa_id and sealed_note, nothing optional; repository-advisories at write (no grant of its own), alone, no gate of its own (the stroke\'s target-write), no second repository, nothing else spent; sealed_note is its own kind', [OPS.advisory_note.required, OPS.advisory_note.optional, OPS.advisory_note.permission, OPS.advisory_note.grant ?? null, OPS.advisory_note.alone, OPS.advisory_note.senderGate ?? null, OPS.advisory_note.secondRepo ?? null, OPS.advisory_note.alsoSpends ?? null, FIELDS.sealed_note], [['ghsa_id', 'sealed_note'], [], 'repository-advisories', null, true, null, null, null, { kind: 'sealed' }]);
    const req = OPS.advisory_note.requests(note(), REPO);
    t('its ONE request is a PATCH of that one advisory carrying the id and the ciphertext to the executor — and NO body: the description is the executor\'s, spelled after its reads', [req.length, req[0].verb, req[0].path, req[0].advisoryNote, 'body' in req[0]], [1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, { ghsaId: GHSA, sealedNote: NOTE_SEALED }, false]);
    // The caps.
    const maxSeal = sealAdvisoryNote({ section: 'x'.repeat(MAX_ADVISORY_NOTE_BYTES), digestKey: Buffer.alloc(32, 1), publicKey: RELAY.spki, aad: aad() });
    const maxPayload = validatePayload(one(note({ sealed_note: maxSeal })));
    t("the caps: a section of at most 30,000 bytes, sealed to 126..40,124 characters — the largest note's seal is exactly the cap, accepted, and its whole payload stays under the platform's 64 KiB", [MAX_ADVISORY_NOTE_BYTES, ADVISORY_NOTE_MIN_SEALED_CHARS, ADVISORY_NOTE_MAX_SEALED_CHARS, maxSeal.length, maxPayload.ok, Buffer.byteLength(JSON.stringify(maxPayload.payload ?? {}), 'utf8') < CLIENT_PAYLOAD_MAX_BYTES], [30_000, 126, 40_124, ADVISORY_NOTE_MAX_SEALED_CHARS, true, true]);
    const accepted = validatePayload(one(note()));
    t('⭐ accepted: the id and a seal — the normalised payload carries the ciphertext unchanged and nothing else of the note', [accepted.ok, accepted.payload?.actions?.[0], NOTE_SEALED.includes('NOTE'), JSON.stringify(accepted.payload).includes(NOTE_TEXT)], [true, note(), false, false]);
    // ⛔ Refused before the dispatch, never echoed.
    const flipped = `${NOTE_SEALED.slice(0, -1)}${NOTE_SEALED.endsWith('A') ? 'B' : 'A'}`;
    const offVersion = Buffer.from(NOTE_SEALED, 'base64url');
    offVersion[0] = 2;
    const refusedShapes = [
      [`${MARKER} ${'the plaintext note, put in the wrong key '.repeat(4)}`, 'is not base64url'],
      ['AAAA', 'is not 126 to 40124 characters long'],
      [`${NOTE_SEALED}${'A'.repeat(ADVISORY_NOTE_MAX_SEALED_CHARS)}`, 'is not 126 to 40124 characters long'],
      [`${NOTE_SEALED.slice(0, -2)}==`, 'is not base64url'],
      [offVersion.toString('base64url'), 'does not open with the seal version'],
      [7, 'is not a string'],
    ];
    const refusals = refusedShapes.map(([value, why]) => {
      const v = validatePayload(one(note({ sealed_note: value })));
      return [v.ok, v.errors.some((e) => e.includes('actions[0].sealed_note must be one note sealed to the relay') && e.includes(why)), v.errors.some((e) => e.includes(MARKER) || (typeof value === 'string' && value.length > 8 && e.includes(value)))];
    });
    t('⛔ refused before any request, the value NEVER echoed: plaintext put in the key, too short, too long, padded, another version, a number — each naming what it failed to be', refusals, refusedShapes.map(() => [false, true, false]));
    t('…a tampered seal of the right shape passes HERE — the validator holds no key and opens nothing — and is the executor\'s to refuse at the open', [advisoryNoteSealedFailure(flipped) === null || advisoryNoteSealedFailure(flipped) === 'is not canonical base64url', opens(flipped)], [true, 'refused']);
    t('⛔ the actions file\'s own keys never reach the payload: note_file, a plaintext note or a public key beside the seal are refused as keys the row does not take', ['note_file', 'note', 'body', 'public_key'].map((k) => validatePayload(one(note({ [k]: k === 'public_key' ? READER.spki : 'x' }))).errors.some((e) => e.includes(`actions[0].${k} is not a key \`advisory_note\` takes`))), [true, true, true, true]);
    t('⛔ alone: a note beside a comment, and two notes, are each refused — one note per stroke', [refuses(fixturePayload({ actions: [note(), { op: 'comment', issue: 1, body: 'x' }] }), 'a stroke carries exactly ONE `advisory_note` and nothing else'), refuses(fixturePayload({ actions: [note(), note()] }), 'a stroke carries exactly ONE `advisory_note` and nothing else')], [true, true]);
    // The grant and the mark.
    const p = accepted.payload;
    t('⭐ the grant and the mark: its stroke mints the five literal grants plus repository-advisories WRITE for ONE repository, and the GitHub output marks it advisory_note=yes — and EMPTY for a comment, a read and a state move', [tokenPermissionsOf(p), tokenRepositoriesOf(p), outputLine(p, 'permission_repository_advisories'), outputLine(p, ADVISORY_NOTE_OUTPUT), [one({ op: 'comment', issue: 1, body: 'b' }), one({ op: 'advisory_read', ghsa_id: GHSA, public_key: READER.spki }), one({ op: 'advisory_state', ghsa_id: GHSA, advisory_state: 'draft' })].map((x) => outputLine(validatePayload(x).payload, ADVISORY_NOTE_OUTPUT))], [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'repository-advisories': 'write' }, [REPO], 'permission_repository_advisories=write', 'advisory_note=yes', ['advisory_note=', 'advisory_note=', 'advisory_note=']]);
    // The workflow: the key for the note's stroke alone, in the execute step alone, and nothing uploaded.
    const workflowText = readFileSync(resolve(SELF_PATH, '../../../..', '.github/workflows/fleet-write.yml'), 'utf8');
    const live = workflowText.split('\n').filter((l) => !/^\s*#/.test(l));
    const naming = live.filter((l) => l.includes(ADVISORY_NOTE_KEY_SECRET) || l.includes(ADVISORY_NOTE_KEY_ENV));
    const steps = workflowText.split(/\n\s+- name: /).slice(1);
    const holders = steps.filter((st) => st.includes(ADVISORY_NOTE_KEY_SECRET)).map((st) => st.split('\n')[0]);
    t("⭐ the workflow: ONE live line names the relay's note key — the execute step's env, the secret behind the validator's advisory_note=yes and an EMPTY value for every other stroke — in that step alone, which runs the executor", [naming.map((l) => l.trim()), holders, steps.find((st) => st.includes(ADVISORY_NOTE_KEY_SECRET))?.includes('run: node scripts/pm/fleet-write/execute.mjs')], [[`${ADVISORY_NOTE_KEY_ENV}: \${{ steps.validate.outputs.${ADVISORY_NOTE_OUTPUT} == 'yes' && secrets.${ADVISORY_NOTE_KEY_SECRET} || '' }}`], ['Execute the actions as the fleet (sender gate first, stop at the first failure)'], true]);
    t('⛔ …and the run keeps nothing a reader could fetch later: no artifact upload and no cache step, and still no client_payload in any step env', [/upload-artifact|actions\/cache/.test(live.join('\n')), payloadInStepEnv(workflowText)], [false, []]);
    // The seal.
    const opened = openAdvisoryNote({ sealed: NOTE_SEALED, privateKey: RELAY.privateKey, aad: aad() });
    t('⭐ the seal opens with the relay\'s key to the section BYTE FOR BYTE and the seat\'s digest key — and the ciphertext alone carries no byte of the note, as characters or decoded, while the opened text does (the positive control)', [opened.section === NOTE_TEXT, opened.digestKey.equals(Buffer.alloc(32, 7)), NOTE_SEALED.includes('MARKER'), Buffer.from(NOTE_SEALED, 'base64url').includes(Buffer.from('NOTE MARKER')), opened.section.includes('NOTE MARKER')], [true, true, false, false, true]);
    t('⛔ it opens for ITS request, action, advisory and key alone: another key, request, action or id is refused, and so is the read\'s own open under the same key and data — the two directions never cross', [opens(NOTE_SEALED, { key: READER.privateKey }), opens(NOTE_SEALED, { requestId: 'fw-test-2' }), opens(NOTE_SEALED, { action: 2 }), opens(NOTE_SEALED, { ghsaId: 'GHSA-wxyz-2345-abcd' }), (() => {
      try {
        openAdvisoryRead({ sealed: NOTE_SEALED, privateKey: RELAY.privateKey, aad: aad() });
        return 'opened';
      } catch {
        return 'refused';
      }
    })(), opens(sealAdvisoryRead({ plaintext: `${'k'.repeat(32)}${NOTE_TEXT}`, publicKey: RELAY.spki, aad: aad() }))], ['refused', 'refused', 'refused', 'refused', 'refused', 'refused']);
    t("the associated data: the note's own label, the request, the action, the op and the id — and the read's and the listing's unchanged beside it", [aad().toString('utf8'), advisorySealAad({ requestId: 'r', action: 1, op: 'advisory_read', ghsaId: GHSA }).equals(advisoryReadAad({ requestId: 'r', action: 1, ghsaId: GHSA }))], [`fleet-write:advisory_note:v1 request=fw-test-1 action=1 op=advisory_note ghsa_id=${GHSA}`, true]);
    // The key.
    const RELAY_TEXT = RELAY.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    const keyWhys = [advisoryNoteKeyFailure(RELAY_TEXT, null), advisoryNoteKeyFailure(RELAY_TEXT, RELAY.spki), advisoryNoteKeyFailure(RELAY_TEXT, READER.spki), advisoryNoteKeyFailure('', RELAY.spki), advisoryNoteKeyFailure(`${MARKER} not a key`, RELAY.spki), advisoryNoteKeyFailure(RELAY_TEXT, 'x')];
    t("the key: a pair made as one passes; a null committed half, the other seat's half, no secret, prose and a committed half that is no key are each named — and no reason carries either key", [keyWhys.map((w) => w === null), keyWhys[0]?.includes('is not committed'), keyWhys[2]?.includes("public half is not the committed ADVISORY_NOTE_RELAY_PUBLIC_KEY"), keyWhys.some((w) => w && (w.includes(RELAY_TEXT) || w.includes(MARKER) || w.includes(RELAY.spki)))], [[false, true, false, false, false, false], true, true, false]);
    t("⛔ the committed half is the maintainer's one X25519 public key in its one spelling — never null or anything else — and it is the judge's default: a synthetic secret is refused as another pair's, never as a missing half", [typeof ADVISORY_NOTE_RELAY_PUBLIC_KEY === 'string' && advisoryReadKeyFailure(ADVISORY_NOTE_RELAY_PUBLIC_KEY) === null, advisoryNoteKeyFailure(RELAY_TEXT)?.includes('public half is not the committed ADVISORY_NOTE_RELAY_PUBLIC_KEY')], [true, true]);
    // The fences.
    const answer = (json, status = 200) => ({ status, json: { ghsa_id: GHSA, state: 'draft', description: `${MARKER} the finder's text`, ...json } });
    const fence = (a) => advisoryNoteFenceFailures({ ghsaId: GHSA, answer: a, from: ADVISORY_NOTE_STATES }).map((f) => f.fence);
    t('the fences: triage, draft and closed pass, a null description too; published and withdrawn fail the state fence, another advisory the advisory fence, a 404 every fence after the read, a description that is not text its own', [['triage', 'draft', 'closed'].map((state) => fence(answer({ state }))), fence(answer({ description: null })), fence(answer({ state: 'published' })), fence(answer({ state: 'withdrawn' })), fence(answer({ ghsa_id: 'GHSA-wxyz-2345-abcd' })), fence({ status: 404, json: { message: 'Not Found' } }), fence(answer({ description: { x: 1 } }))], [[[], [], []], [], ['state'], ['state'], ['advisory'], ['read', 'advisory', 'state', 'description'], ['description']]);
    t("…the state fence names what a note never touches, and the other rows' sentence is unchanged", [advisoryFenceText(advisoryNoteFenceFailures({ ghsaId: GHSA, answer: answer({ state: 'published' }), from: ADVISORY_NOTE_STATES })), advisoryFenceFailures({ ghsaId: GHSA, answer: answer({ state: 'published' }) })[0]?.wants], ['fence `state`: the advisory reads state published, and the relay writes only to an unpublished advisory — state triage or draft or closed; never published or withdrawn', 'an unpublished advisory — state triage or draft; never published, closed or withdrawn']);
    // The description and the read-back.
    const SECTION = `domain:security#2 · os-dev-a · session_01ABCDEFGHJKMNPQRSTVWXYZ\n2026-11-12T04:00:00Z\n\n${MARKER} the analysis`;
    const EXISTING = `${MARKER} the finder's text\n`;
    const sent = advisoryNoteDescription(EXISTING, SECTION);
    t('APPEND ONLY: the description sent is the text read, byte for byte, then the separator and the section — or the section alone on an empty one', [sent.startsWith(EXISTING), sent === `${EXISTING}${ADVISORY_NOTE_SEPARATOR}${SECTION}`, advisoryNoteDescription('', SECTION) === SECTION, ADVISORY_NOTE_SEPARATOR, ADVISORY_DESCRIPTION_MAX_CHARS], [true, true, true, '\n\n---\n\n', 65_535]);
    const back = (description, status = 200, extra = {}) => advisoryNoteReadBack({ ghsaId: GHSA, expected: sent, section: SECTION, answer: { status, json: { ghsa_id: GHSA, state: 'draft', description, ...extra } } });
    const backs = [back(sent), back(`${EXISTING}x${ADVISORY_NOTE_SEPARATOR}${SECTION}`), back(`${sent} `), back(EXISTING), back(sent, 422), back(sent, 200, { ghsa_id: 'GHSA-wxyz-2345-abcd' })];
    t('the read-back: exactly the description sent lands; other text before the section is a raced write; a byte after it or no section is not stored as sent; a refusal or another advisory is no read-back — and no reason carries a byte of either text', [backs.map((b) => b.ok), backs[1].why.includes('another write raced this one'), backs[2].why.includes('does not end with the section'), backs.some((b) => b.why.includes(MARKER))], [[true, false, false, false, false, false], true, true, false]);
    // The digest and the row.
    const KEY = Buffer.alloc(32, 9);
    const digest = advisoryNoteDigest({ digestKey: KEY, section: SECTION });
    t("the keyed digest: HMAC-SHA256 of the section under the seat's digest key, 64 hex — never the bare SHA-256 a reader could test a guess against, and another key's differs", [digest === createHmac('sha256', KEY).update(SECTION, 'utf8').digest('hex'), /^[0-9a-f]{64}$/.test(digest), digest === createHash('sha256').update(SECTION, 'utf8').digest('hex'), digest === advisoryNoteDigest({ digestKey: Buffer.alloc(32, 8), section: SECTION })], [true, true, false, false]);
    const landed = advisoryNoteLandedText({ ghsaId: GHSA, state: 'draft', existingBytes: 30, sectionBytes: 90, storedBytes: 127, digest });
    t('⛔ the landed row: the id, the state, three byte counts and the keyed digest — no byte of the note or the description', [landed, landed.includes(MARKER)], [`${GHSA} · state draft · appended a 90-byte note to a 30-byte description — 127 bytes stored, read back byte for byte · keyed digest ${digest}`, false]);
  }

  // ── advisory_rewrite: the one row that replaces an advisory's text, sealed through the note's path ─────────────
  battery(REWRITE_BATTERY);
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    const MARKER = 'REWRITE MARKER';
    const rewrite = (extra = {}) => ({ op: 'advisory_rewrite', ghsa_id: GHSA, sealed_note: REWRITE_SEALED, ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const aad = (over = {}) => advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_rewrite', ghsaId: GHSA, ...over });
    const opens = (sealed, aadOf = aad()) => {
      try {
        return openAdvisoryNote({ sealed, privateKey: RELAY.privateKey, aad: aadOf }).section;
      } catch (e) {
        return e.message === ADVISORY_NOTE_OPEN_FAILED ? 'refused' : `threw: ${e.message}`;
      }
    };
    // The row and the field: the note's.
    t("the row: ghsa_id and sealed_note — the note's own field, kind sealed — nothing optional; repository-advisories at write, alone, the stroke's target-write gate, no second repository; and it is one of the two rows sealed to the relay's note key", [OPS.advisory_rewrite.required, OPS.advisory_rewrite.optional, OPS.advisory_rewrite.permission, OPS.advisory_rewrite.grant ?? null, OPS.advisory_rewrite.alone, OPS.advisory_rewrite.senderGate ?? null, OPS.advisory_rewrite.secondRepo ?? null, OPS.advisory_rewrite.alsoSpends ?? null, SEALED_TO_RELAY_OPS], [['ghsa_id', 'sealed_note'], [], 'repository-advisories', null, true, null, null, null, ['advisory_note', 'advisory_rewrite']]);
    const req = OPS.advisory_rewrite.requests(rewrite(), REPO);
    t("its ONE request is a PATCH of that one advisory carrying the id and the ciphertext to the executor — and NO body: the fields are the executor's, sent after its reads", [req.length, req[0].verb, req[0].path, req[0].advisoryRewrite, 'body' in req[0], 'advisoryNote' in req[0]], [1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, { ghsaId: GHSA, sealedNote: REWRITE_SEALED }, false, false]);
    // ⭐ The payload carries no plaintext.
    const accepted = validatePayload(one(rewrite()));
    const wire = JSON.stringify(accepted.payload ?? {});
    t('⭐ a payload carrying NO plaintext: the id and the seal pass, unchanged, and neither the summary nor the description is in the payload — as characters, or in the decoded seal — while the opened seal holds both (the positive control)', [accepted.ok, accepted.payload?.actions?.[0], wire.includes(MARKER), Buffer.from(REWRITE_SEALED, 'base64url').includes(Buffer.from(MARKER)), opens(REWRITE_SEALED) === REWRITE_TEXT, REWRITE_TEXT.includes(MARKER)], [true, rewrite(), false, false, true, true]);
    t("⛔ the actions file's own keys and the plaintext never reach the payload: summary_file, description_file, note_file, summary, description and body are each refused as keys the row does not take", ['summary_file', 'description_file', 'note_file', 'summary', 'description', 'body'].map((k) => validatePayload(one(rewrite({ [k]: `${MARKER} x` }))).errors.some((e) => e.includes(`actions[0].${k} is not a key \`advisory_rewrite\` takes`) && !e.includes(MARKER))), [true, true, true, true, true, true]);
    t('⛔ alone: a rewrite beside a comment, beside a note, and two rewrites, are each refused — one rewrite per stroke', [refuses(fixturePayload({ actions: [rewrite(), { op: 'comment', issue: 1, body: 'x' }] }), 'a stroke carries exactly ONE `advisory_rewrite` and nothing else'), refuses(fixturePayload({ actions: [rewrite(), { op: 'advisory_note', ghsa_id: GHSA, sealed_note: NOTE_SEALED }] }), 'and nothing else'), refuses(fixturePayload({ actions: [rewrite(), rewrite()] }), 'a stroke carries exactly ONE `advisory_rewrite` and nothing else')], [true, true, true]);
    t("⭐ the grant and the mark: its stroke mints repository-advisories WRITE for ONE repository and is marked advisory_note=yes, so the workflow's existing line hands it the relay's note key — no workflow change", [tokenPermissionsOf(accepted.payload)['repository-advisories'], tokenRepositoriesOf(accepted.payload), outputLine(accepted.payload, 'permission_repository_advisories'), outputLine(accepted.payload, ADVISORY_NOTE_OUTPUT)], ['write', [REPO], 'permission_repository_advisories=write', 'advisory_note=yes']);
    // The seal: the note's path, the rewrite's associated data.
    t("the associated data: the rewrite's own prefix, the request, the action, the op and the id", [aad().toString('utf8')], [`fleet-write:advisory_rewrite:v1 request=fw-test-1 action=1 op=advisory_rewrite ghsa_id=${GHSA}`]);
    const noteAad = advisorySealAad({ requestId: 'fw-test-1', action: 1, op: 'advisory_note', ghsaId: GHSA });
    t("⛔ the two directions of the one key never cross: a note's seal does not open as a rewrite, a rewrite's does not open as a note, and a rewrite opens for ITS request, action and advisory alone", [opens(NOTE_SEALED), opens(REWRITE_SEALED, noteAad), opens(REWRITE_SEALED, aad({ requestId: 'fw-test-2' })), opens(REWRITE_SEALED, aad({ action: 2 })), opens(REWRITE_SEALED, aad({ ghsaId: 'GHSA-wxyz-2345-abcd' }))], ['refused', 'refused', 'refused', 'refused', 'refused']);
    // The fences.
    const answer = (json, status = 200) => ({ status, json: { ghsa_id: GHSA, state: 'draft', summary: `${MARKER} the working summary`, description: `${MARKER} the working text`, ...json } });
    const fence = (a) => advisoryRewriteFenceFailures({ ghsaId: GHSA, answer: a, from: ADVISORY_REWRITE_STATES }).map((f) => f.fence);
    t('⛔ the fences: triage, draft and closed pass, a null summary and description too; a PUBLISHED advisory and a withdrawn one fail the state fence, another advisory the advisory fence, a 404 every fence after the read, a summary that is not text its own', [ADVISORY_REWRITE_STATES, ['triage', 'draft', 'closed'].map((state) => fence(answer({ state }))), fence(answer({ summary: null, description: null })), fence(answer({ state: 'published' })), fence(answer({ state: 'withdrawn' })), fence(answer({ ghsa_id: 'GHSA-wxyz-2345-abcd' })), fence({ status: 404, json: { message: 'Not Found' } }), fence(answer({ summary: ['x'] }))], [['triage', 'draft', 'closed'], [[], [], []], [], ['state'], ['state'], ['advisory'], ['read', 'advisory', 'state', 'description', 'summary'], ['summary']]);
    const publishedText = advisoryFenceText(advisoryRewriteFenceFailures({ ghsaId: GHSA, answer: answer({ state: 'published' }), from: ADVISORY_REWRITE_STATES }));
    t('…the refusal of a published advisory names the fence and the state, and no byte of its text', [publishedText, publishedText.includes(MARKER)], ['fence `state`: the advisory reads state published, and the relay writes only to an unpublished advisory — state triage or draft or closed; never published or withdrawn', false]);
    // The text.
    const judged = [
      advisoryRewriteText({ summary: 'S', description: 'D' }),
      advisoryRewriteText({ description: 'D' }),
      advisoryRewriteText({ summary: 'S' }),
      advisoryRewriteText({ summary: 'S', description: '' }),
      advisoryRewriteText({ description: '  \n\t' }),
      advisoryRewriteText({ summary: '' }),
      advisoryRewriteText({}),
      advisoryRewriteText({ summary: `${MARKER} one\nline two` }),
      advisoryRewriteText({ summary: ` ${MARKER}` }),
      advisoryRewriteText({ description: `${MARKER} ends in a space ` }),
      advisoryRewriteText({ description: `${MARKER}\r\nCRLF` }),
      advisoryRewriteText({ summary: 'x'.repeat(ADVISORY_SUMMARY_MAX_CHARS + 1) }),
      advisoryRewriteText({ description: 'x'.repeat(MAX_ADVISORY_NOTE_BYTES) }),
      JSON.stringify({ description: 'D', summary: 'S' }),
      JSON.stringify({ summary: 'S', credits: [] }),
      `${MARKER} not JSON`,
    ].map(advisoryRewriteFailure);
    t('the text judged: a summary and a description, either alone, pass; an EMPTY description, a blank one, an empty summary, no field, a summary of two lines or with surrounding whitespace, a description ending in whitespace or carrying a carriage return, a summary over 1024 characters, the whole over 30,000 bytes, another spelling, another field and prose are each refused — and no reason carries a byte of the text', [judged.map((w) => w === null), judged[3], judged.some((w) => w && w.includes(MARKER))], [[true, true, true, false, false, false, false, false, false, false, false, false, false, false, false, false], 'the description is empty', false]);
    // The read-back and its keyed digest.
    const SENT = { summary: `${MARKER} the public summary`, description: `${MARKER} the public text` };
    const BEFORE = answer({}).json;
    const back = (json, status = 200, sent = SENT) => advisoryRewriteReadBack({ ghsaId: GHSA, sent, before: BEFORE, answer: { status, json: { ghsa_id: GHSA, state: 'draft', ...json } } });
    const backs = [back(SENT), back({ ...SENT, description: `${SENT.description} ` }), back({ ...SENT, summary: 'x' }), back({ summary: BEFORE.summary, description: SENT.description }, 200, { description: SENT.description }), back({ summary: 'raced', description: SENT.description }, 200, { description: SENT.description }), back(SENT, 422), back({ ...SENT, ghsa_id: 'GHSA-wxyz-2345-abcd' })];
    t('the read-back: exactly the fields sent land; a byte more in the description, another summary, a refusal or another advisory is no read-back; a description alone lands with the summary as read, and a summary changed under it is a raced write — no reason carries a byte of any text', [backs.map((b) => b.ok), backs[1].why.includes('-byte description that is not the'), backs[4].why.includes('another write raced this one'), backs.some((b) => b.why.includes(MARKER))], [[true, false, false, true, false, false, false], true, true, false]);
    const KEY = Buffer.alloc(32, 5);
    const sealedDigest = advisoryNoteDigest({ digestKey: KEY, section: advisoryRewriteText(SENT) });
    t("⭐ the round-trip digest: the keyed digest of the text the advisory STORES equals the seat's digest of the text it sealed when they match byte for byte, and differs for one byte more, for the other field's text, and under another key", [advisoryRewriteStoredDigest({ digestKey: KEY, json: { ...BEFORE, ...SENT }, fields: ['summary', 'description'] }) === sealedDigest, advisoryRewriteStoredDigest({ digestKey: KEY, json: { ...BEFORE, ...SENT, description: `${SENT.description}.` }, fields: ['summary', 'description'] }) === sealedDigest, advisoryRewriteStoredDigest({ digestKey: KEY, json: { ...BEFORE, ...SENT }, fields: ['description'] }) === sealedDigest, advisoryRewriteStoredDigest({ digestKey: Buffer.alloc(32, 6), json: { ...BEFORE, ...SENT }, fields: ['summary', 'description'] }) === sealedDigest, ADVISORY_REWRITE_FIELDS], [true, false, false, false, ['summary', 'description']]);
    const landed = advisoryRewriteLandedText({ ghsaId: GHSA, state: 'draft', fields: [{ key: 'summary', beforeBytes: 40, afterBytes: 30 }, { key: 'description', beforeBytes: 900, afterBytes: 600 }], digest: sealedDigest });
    t('⛔ the landed row: the id, the state, each field\'s byte counts and the keyed digest — no byte of any text', [landed, landed.includes(MARKER)], [`${GHSA} · state draft · replaced the summary (40 → 30 bytes) and the description (900 → 600 bytes), read back byte for byte · keyed digest ${sealedDigest}`, false]);
  }

  // ── advisory_severity: the one row that sets an advisory's severity — no prose, so nothing sealed ─────────────────
  battery(SEVERITY_BATTERY);
  {
    const REPO = `${TARGET_OWNER}/objectstack`;
    // Spaces and punctuation: prose, never a severity's, an id's or a state's shape.
    const MARKER = 'ADVISORY SEVERITY MARKER, in the wrong key';
    const grade = (extra = {}) => ({ op: 'advisory_severity', ghsa_id: GHSA, severity: 'high', ...extra });
    const one = (action) => fixturePayload({ actions: [action] });
    const errorsOf = (action) => validatePayload(one(action)).errors;
    const WORD = /\b(?:critical|high|medium|low)\b/;
    // The op table's closed shape.
    t("the row: ghsa_id and severity, nothing optional; repository-advisories at write (no grant of its own), alone, the stroke's target-write gate, no second repository, no alsoSpends, no closed inputs, no disjoint packages", [OPS.advisory_severity.required, OPS.advisory_severity.optional, OPS.advisory_severity.permission, OPS.advisory_severity.grant ?? null, OPS.advisory_severity.alone, OPS.advisory_severity.senderGate ?? null, OPS.advisory_severity.secondRepo ?? null, OPS.advisory_severity.alsoSpends ?? null, OPS.advisory_severity.closedInputs ?? null, OPS.advisory_severity.disjointPackages ?? null], [['ghsa_id', 'severity'], [], 'repository-advisories', null, true, null, null, null, null, null]);
    t("⭐ the severity field is the report's and the draft's own — ONE copy of GitHub's four (ADVISORY_SEVERITIES, the enum itself), a quiet closed enum; the three rows taking it are the report, the draft and this row", [FIELDS.severity.kind, FIELDS.severity.values === ADVISORY_SEVERITIES, [...ADVISORY_SEVERITIES], FIELDS.severity.quiet, OP_NAMES.filter((op) => [...OPS[op].required, ...OPS[op].optional].includes('severity'))], ['enum', true, ['critical', 'high', 'medium', 'low'], true, ['advisory_report', 'advisory_create', 'advisory_severity']]);
    const reqs = ADVISORY_SEVERITIES.map((severity) => OPS.advisory_severity.requests(grade({ severity }), REPO));
    t("⭐ ONE PATCH of one advisory's path per action, whose body is exactly { severity } — the value sent and nothing else, no state, no vector, no prose — and the id with the severity for the executor's fences and read-back; no refused family reaches it", reqs.map((r) => [r.length, r[0].verb, r[0].path, Object.keys(r[0].body), r[0].body.severity, r[0].advisorySeverity, REFUSED_PATH_FAMILIES.filter((re) => re.test(r[0].path)).length]), ADVISORY_SEVERITIES.map((severity) => [1, 'PATCH', `/repos/${REPO}/security-advisories/${GHSA}`, ['severity'], severity, { ghsaId: GHSA, severity }, 0]));
    const accepted = ADVISORY_SEVERITIES.map((severity) => validatePayload(one(grade({ severity }))));
    t('accepted: each of the four severities, normalised to exactly what was sent', accepted.map((v) => [v.ok, v.payload?.actions[0]]), ADVISORY_SEVERITIES.map((severity) => [true, grade({ severity })]), accepted.flatMap((v) => v.errors).join(' | '));
    // One refusal per bad input, each naming the key — ⛔ never the value.
    t('⛔ refused: a missing ghsa_id and a missing severity, each by name — never defaulted', [errorsOf({ op: 'advisory_severity', severity: 'high' }), errorsOf({ op: 'advisory_severity', ghsa_id: GHSA })], [['actions[0].ghsa_id is required by `advisory_severity`'], ['actions[0].severity is required by `advisory_severity`']]);
    const malformed = ['ghsa-abcd-2345-wxyz', 'GHSA-ABCD-2345-WXYZ', 'GHSA-abcd-2345', `${GHSA}/cve`, `../${GHSA}`, 'CVE-2026-12345', '', 17, null, [GHSA]];
    t("⛔ a malformed ghsa_id is refused before any request, naming the id's shape", malformed.filter((ghsa_id) => !refuses(one(grade({ ghsa_id })), "actions[0].ghsa_id must be one repository advisory's id")).map(String), []);
    const outside = [MARKER, 'HIGH', 'Critical', 'moderate', 'none', 'informational', ' high', '', 7, null, ['high'], { level: 'high' }];
    const outsideErrors = outside.map((severity) => errorsOf(grade({ severity })));
    t("⛔ a value outside the four is refused BY THE KEY'S NAME, listing the four and echoing nothing of the value: prose carrying the marker, an upper-case or capitalised word, words of other severity scales (moderate, none, informational), a padded word, empty, a number, null, a list and an object", [outsideErrors.map((e) => e.length === 1 && e[0].startsWith('actions[0].severity must be one of "critical", "high", "medium", "low", got ') && e[0].endsWith('— not echoed')), outsideErrors.flat().some((e) => /SEVERITY MARKER|HIGH|Critical|moderate|informational/.test(e))], [outside.map(() => true), false]);
    const takes = 'is not a key `advisory_severity` takes (it takes ghsa_id, severity)';
    const extras = ['cvss_vector_string', 'cvss', 'cvss_severities', 'state', 'advisory_state', 'summary', 'description', 'vulnerabilities', 'cwe_ids', 'credits', 'collaborators', 'sealed_note', 'public_key', 'body', 'issue'];
    t('⛔ any other key is refused BY NAME, the value never echoed: a CVSS vector, cvss, cvss_severities, a state, advisory_state, a summary, a description, vulnerabilities, cwe_ids, credits, collaborators, a sealed note, a public key, a body and an issue — an id and a severity, and nothing that carries prose, a vector or a move', [extras.filter((key) => !refuses(one(grade({ [key]: MARKER })), `actions[0].${key} ${takes}`)), extras.some((key) => errorsOf(grade({ [key]: MARKER })).some((e) => e.includes('SEVERITY MARKER')))], [[], false]);
    // Alone, and its grant.
    t('⛔ fence alone, refused: beside a comment, beside another advisory row, and two severities — each naming the action that does not belong; accepted alone', [refuses(fixturePayload({ actions: [grade(), { op: 'comment', issue: 7, body: 'x' }] }), 'actions[1] is `comment` in a stroke that carries a `advisory_severity`'), refuses(fixturePayload({ actions: [grade(), { op: 'advisory_state', ghsa_id: GHSA, advisory_state: 'draft' }] }), 'in a stroke that carries a `advisory_severity`'), refuses(fixturePayload({ actions: [grade(), grade({ severity: 'low' })] }), 'a stroke carries exactly ONE `advisory_severity` and nothing else'), strokeErrors(REPO, [grade()])], [true, true, true, []]);
    const stroke = accepted[1].payload;
    t('⭐ fence grant: its stroke mints the five literal grants plus repository-advisories WRITE for ONE repository — never actions, never the note key', stroke ? [tokenPermissionsOf(stroke), tokenRepositoriesOf(stroke), outputLine(stroke, 'permission_repository_advisories'), outputLine(stroke, 'permission_actions'), outputLine(stroke, 'advisory_note')] : 'refused', [{ issues: 'write', 'pull-requests': 'write', contents: 'write', workflows: 'write', metadata: 'read', 'repository-advisories': 'write' }, [REPO], 'permission_repository_advisories=write', 'permission_actions=', 'advisory_note=']);
    // The fences, judged on the executor's own GET — pure here.
    const answer = (json, status = 200) => ({ status, json: { ghsa_id: GHSA, state: 'draft', severity: 'low', summary: MARKER, description: MARKER, cvss: null, cvss_severities: null, ...json } });
    const fence = (a) => advisorySeverityFenceFailures({ ghsaId: GHSA, answer: a, from: ADVISORY_SEVERITY_STATES }).map((f) => f.fence);
    t('the states are triage, draft and closed, frozen; the fences are ADVISORY_FENCES then cvss', [[...ADVISORY_SEVERITY_STATES], Object.isFrozen(ADVISORY_SEVERITY_STATES), ADVISORY_SEVERITY_FENCES.map((f) => f.fence)], [['triage', 'draft', 'closed'], true, [...ADVISORY_FENCES.map((f) => f.fence), 'cvss']]);
    const noVector = [{}, { cvss: undefined, cvss_severities: undefined }, { cvss: { vector_string: null, score: null } }, { cvss_severities: { cvss_v3: null, cvss_v4: null } }, { cvss_severities: { cvss_v3: { vector_string: null, score: null }, cvss_v4: { vector_string: null, score: null } } }];
    t('⭐ accepted: a triage, a draft and a closed advisory carrying no vector — none answered, null, or a slot whose vector_string is null — pass every fence', [['triage', 'draft', 'closed'].map((state) => fence(answer({ state }))), noVector.map((extra) => fence(answer(extra)))], [[[], [], []], noVector.map(() => [])]);
    t('⛔ fence state: a PUBLISHED advisory, a withdrawn one, none and an unknown state are refused there alone; another advisory at the advisory fence; a 404 at the read and every fence after it', [['published', 'withdrawn', undefined, 'archived'].map((state) => fence(answer({ state }))), fence(answer({ ghsa_id: 'GHSA-wxyz-2345-abcd' })), fence(answer({}, 404))], [[['state'], ['state'], ['state'], ['state']], ['advisory'], ['read', 'advisory', 'state', 'cvss']]);
    const VECTOR = `CVSS:3.1/AV:N/AC:L/${MARKER}`;
    const vectored = [{ cvss: { vector_string: VECTOR, score: 9.8 } }, { cvss_severities: { cvss_v3: { vector_string: VECTOR, score: 9.8 }, cvss_v4: null } }, { cvss_severities: { cvss_v3: null, cvss_v4: { vector_string: VECTOR, score: 9.3 } } }, { cvss: { vector_string: '', score: null } }];
    const odd = [{ cvss: VECTOR }, { cvss: [VECTOR] }, { cvss: { vector_string: 9.8 } }, { cvss_severities: VECTOR }, { cvss_severities: { cvss_v3: 'x', cvss_v4: null } }];
    t('⛔ fence cvss: a vector at cvss, at cvss_severities.cvss_v3 or at .cvss_v4 — a blank one too, failing closed — and a cvss or cvss_severities of a shape the platform does not declare each refuse at the cvss fence alone', [vectored.map((extra) => [fence(answer(extra)), advisoryCvssVectorOf(answer(extra).json)]), odd.map((extra) => [fence(answer(extra)), advisoryCvssVectorOf(answer(extra).json)])], [vectored.map(() => [['cvss'], 'set']), odd.map(() => [['cvss'], 'unreadable'])]);
    const cvssText = advisoryFenceText(advisorySeverityFenceFailures({ ghsaId: GHSA, answer: answer(vectored[0]), from: ADVISORY_SEVERITY_STATES }));
    const publishedText = advisoryFenceText(advisorySeverityFenceFailures({ ghsaId: GHSA, answer: answer({ state: 'published' }), from: ADVISORY_SEVERITY_STATES }));
    t('…each refusal names the fence and what it read — the state, or that a vector is set — and no byte of the vector, the text or the severity', [publishedText, cvssText, [publishedText, cvssText].some((x) => x.includes('MARKER') || x.includes('CVSS:3.1') || WORD.test(x))], ['fence `state`: the advisory reads state published, and the relay writes only to an unpublished advisory — state triage or draft or closed; never published or withdrawn', "fence `cvss`: the advisory carries a CVSS vector, which calculates its severity, and the relay writes only to an advisory carrying no CVSS vector — the platform refuses a severity while one is set, and the severity of such an advisory stays the maintainer's to set", false]);
    // The read-back, from the PATCH answer.
    const back = (json, status = 200, sent = 'critical') => advisorySeverityReadBack({ ghsaId: GHSA, sent, answer: { status, json: { ghsa_id: GHSA, state: 'draft', severity: 'critical', ...json } } });
    const backs = [back({}), back({ state: 'closed' }), back({ state: 'triage' }), back({ severity: 'high' }), back({ severity: null }), back({ severity: 'Critical' }), back({ state: 'published' }), back({ ghsa_id: 'GHSA-wxyz-2345-abcd' }), back({}, 422), advisorySeverityReadBack({ ghsaId: GHSA, sent: 'critical', answer: { status: 200, json: [MARKER] } })];
    t('⭐ the read-back: the severity sent stored lands, in triage, draft and closed; another of the four, none, one of no declared shape, a published answer, another advisory, a refusal and an answer that is no advisory are each NO landing, saying which', backs.map((b) => [b.ok, b.why]), [[true, ''], [true, ''], [true, ''], [false, 'HTTP 200, but the answer stores another severity than the one sent'], [false, 'HTTP 200, but the answer stores no severity'], [false, 'HTTP 200, but the answer stores a severity of no declared shape'], [false, 'HTTP 200, but the answer reads state published, not triage, draft or closed'], [false, 'HTTP 200, but the answer names GHSA-wxyz-2345-abcd'], [false, 'HTTP 422'], [false, 'HTTP 200, but the answer is not an advisory, so its severity cannot be read back']]);
    const landed = advisorySeverityLandedText({ ghsaId: GHSA, state: 'draft' });
    t('⛔ the landed row and every read-back sentence carry the id, the state and statuses — never the severity word, which advisory_list and advisory_read seal', [landed, [landed, ...backs.map((b) => b.why)].filter((x) => WORD.test(x) || x.includes('MARKER'))], [`${GHSA} · state draft · severity set: the answer stores the one sent`, []]);
  }

  // ── the floor, BEFORE the verdict ─────────────────────────────────────────
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = [];
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floor.push(`the battery ledger declares ${declared.length} batteries, below its floor of ${SELF_TEST_BATTERY_FLOOR} — a section that stopped being declared is a section nothing floors.`);
  }
  for (const [name, count] of batteryCases) {
    if (name in SELF_TEST_BATTERIES) continue;
    floor.push(`self-test battery "${name}" registered ${count} case(s) but is not declared in SELF_TEST_BATTERIES — an assertion attributed to no declared battery is one nothing floors.`);
  }
  for (const name of declared) {
    const count = batteryCases.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floor.push(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. The verdict below would have claimed those cases hold.`
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  for (const message of floor) cases.push({ name: message, ok: false, detail: '' });

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  if (failed.length) {
    console.error(`✗ fleet-write/validate self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    selfTestReachedVerdict = true;
    return 1;
  }
  console.log(
    `✓ fleet-write/validate self-test: ${cases.length} cases pass across ${declared.length} batteries — a closed envelope, one organization, ` +
      'closed keys per op with typed values, the platform\'s own client_payload ceilings pinned with their source, no row that can reach a refused family, ' +
      'a token list of ONE repository for every op but transfer, whose second is one governed target, and actions write reaching one dispatch call on one allowlisted file ' +
      "on the one repository that lists it, with that file's closed inputs — release.yml's bookkeeping lane and no other, read from its own guards, or cloud's staging deploy with apps affected alone — or one failed-jobs re-run of a run named by its id alone, " +
      'each minted for its stroke alone, every other actions path still refused, and an issue-hierarchy link named by two different issue numbers, ' +
      'fenced on its two cards and landed only when the parent\'s list reads the child back, the payload read from the event file and never a step\'s env, ' +
      'and five advisory rows — a report, a draft, an advisory\'s collaborators, its versions and its state, each alone in its stroke — nothing echoed from a refusal, versions entries closed and judged by value, published reached by advisory_state alone, ' +
      'repository-advisories write minted for that one stroke, the bare collection reached by the draft\'s POST alone, and no other advisory path; ' +
      'and one that reads — advisory_read, alone in its stroke, its token at repository-advisories READ, the seat\'s one-time key judged before any request ' +
      'and never echoed, its answer sealed to that key and opening for that read alone; and one that lists — advisory_list, public_key alone, ' +
      'the two open states walked on the platform\'s own cursor under a page cap, five fields each, padded to one sealed size and sealed the same way; ' +
      'and one that appends — advisory_note, its note sealed to the relay\'s own key, judged by shape and never opened or echoed here, ' +
      'the key reaching the execute step for that stroke alone; and one that replaces — advisory_rewrite, an unpublished ' +
      "advisory's summary and description sealed through the note's own path and mark, never opened or echoed here; " +
      "and one that grades — advisory_severity, an unpublished advisory's severity from GitHub's four alone, refused while a CVSS vector is set, the word printed nowhere.",
  );
  selfTestReachedVerdict = true;
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  if (process.argv.includes('--self-test') && !selfTestReachedVerdict) {
    console.error(
      '\n✗ fleet-write/validate self-test: selfTest() returned without reaching its verdict, so no success line was\n' +
        'printed. Exiting 0 here would report a self-test that never finished as one that passed.\n',
    );
    process.exit(1);
  }
  process.exit(code);
}
