// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write/dependabot — the relay's one row that LISTS a repository's open Dependabot alerts, `dependabot_list`.
 *
 * The table row, its grant, its gate, its one page path and the family refusing every other `dependabot` path live in
 * `ops.mjs` (header: "The one row that LISTS Dependabot alerts"); the executor calls `dependabotListAction` and the
 * seat opens the answer on the sealed-read path the table derives for every row requiring a `public_key`
 * (`dispatch.mjs`, `ADVISORY_READ_OPS`). Everything else of the row is spelled here, once: the walk, the cursor, the
 * fences, the projection, the pad and every sentence the run prints. It is a module of its own because the four
 * relay files are each far over a thousand lines and this is a new row; it imports `ops.mjs` and nothing imports it
 * back from there.
 *
 * ## Why, and what crosses
 *
 * A seat's session token answers 403 on `GET /repos/{repo}/dependabot/alerts`, so the alert list was invisible to the
 * fleet. The maintainer's word, verbatim as the body of issue 39686 records it: 「立卡派发处理 长期办法：让车队中继能读。」
 * An alert names an unfixed weakness in a public repository, so the listing gets `advisory_list`'s treatment end to
 * end: the op travels alone, nothing is written, the answer is projected to a few fields and sealed to the seat's
 * one-time key, and nothing of it reaches a log line, a row, the step summary or an annotation but the ciphertext.
 *
 *   row               request                                                                   the payload carries
 *   `dependabot_list` `GET …/dependabot/alerts?state=open&per_page=100[&after=C]`, and at most one `GET /repos/{repo}`  `public_key` alone
 *
 * ⛔ What crosses the public run: that the listing landed or failed, the HTTP status, `dependabotListCall` (the call
 * with its one state, never a cursor), the padded ciphertext and, on a refused next link, that link's shape. NEVER an
 * alert number, a package, a manifest, a severity, an advisory id, a count, a cursor, a page number, or a byte or part
 * count of the listing.
 *
 * ## The endpoint — read, not assumed
 *
 * GitHub's REST description (`github/rest-api-description` at cc4c0f2e, read 2026-12-04, operation
 * `dependabot/list-alerts-for-repo`) gives the endpoint `state` (a comma list of `auto_dismissed`, `dismissed`,
 * `fixed`, `open`), `per_page` (at most 100), `before` and `after` (cursors "as given in the Link header"), the
 * filters `severity`, `ecosystem`, `package`, `manifest`, `scope` and the like, and NO `page`: it pages by cursor
 * alone. The row asks `state=open&per_page=100` and nothing else; the caller names no state and no query. The answer
 * is a list of `dependabot-alert`: `number` (an integer), `state`, `dependency` (`package` with `ecosystem` and
 * `name`, `manifest_path`, and `scope` — `development`, `runtime` or null, and not among the schema's required keys),
 * `security_vulnerability` (`severity` one of four, `vulnerable_version_range`, `first_patched_version` null or
 * `{ identifier }`) and `security_advisory` (its `ghsa_id`, beside the summary, description, CVSS and references the
 * projection drops).
 *
 * GitHub's permission ledger for server-to-server tokens (`github/docs` at 721ef837, read 2026-12-04,
 * `src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json`) lists
 * `list-dependabot-alerts-for-a-repository` under `vulnerability_alerts` ("Dependabot alerts") at `read`,
 * server-to-server, no additional permission. The mint action pinned by the workflow,
 * `actions/create-github-app-token@v3` (the tag at f418cff3, read 2026-12-04), DECLARES the input
 * `permission-vulnerability-alerts` in its `action.yml` ("The level of permission to grant the access token to manage
 * Dependabot alerts") and its `lib/get-permissions-from-inputs.js` turns every non-empty `INPUT_PERMISSION-*` into
 * `{ vulnerability_alerts: … }` and skips an empty one — so, unlike `permission-repository-advisories`, this input
 * draws no "Unexpected input" warning, and an empty value leaves every other stroke's token as it was.
 *
 * NOT MEASURED until the first live run, which is the seat's after the maintainer's grant (the fleet App requests
 * "Dependabot alerts: Read" and the installation accepts it; until then the mint fails loudly with zero writes): that
 * the App's token reads the list, and the exact shape of this endpoint's `Link` header. The walk follows the shape
 * the advisory listing measured (below) and fails closed, printing a refused link's SHAPE, on anything else.
 *
 * ## The walk — one state, the platform's cursor, a page cap
 *
 * One walk of the open alerts (`dependabotListPagePath`, in `DEPENDABOT_LIST_PAGE_PATH_SHAPE`), at
 * `DEPENDABOT_LIST_PAGE_SIZE` a page. It ends on a short page, or on a full page whose `Link` names no `rel="next"`;
 * a short page whose `Link` still names one is FAILED (`DEPENDABOT_LIST_SHORT_PAGE_NEXT`). On a full page that names
 * one it takes that link's `after` cursor and nothing else, and only when the link's origin is the relay's API, its
 * path is this collection — `/repos/{repo}/dependabot/alerts`, or `/repositories/{id}/dependabot/alerts` with `{id}`
 * the repository's own id, read ONCE with `GET /repos/{repo}` (`advisoryListRepoIdOf`) and ⛔ never taken from the
 * link — its one `state` is `open` and its one `after` is in `ADVISORY_LIST_CURSOR_SHAPE` (`dependabotListNextCursor`).
 * The next path is the relay's own spelling with that cursor, never the link. A refused link prints its shape beside
 * the fixed sentence (`dependabotListLinkShape`) — ⛔ never a host, id, state, cursor or any other value. A walk still
 * pending after `DEPENDABOT_LIST_PAGE_CAP` pages is FAILED: a truncated listing is a SUBSET, never an answer.
 *
 * ## The fences, the projection, the pad
 *
 * Each page must answer 200 with a list whose every item is an object carrying a positive integer `number` and
 * `state` `open` (`dependabotListPageFailure`); then each projected field must hold its declared shape
 * (`DEPENDABOT_LIST_FIELD_SHAPES`), so nothing but those values is ever sealed: `severity` one of the platform's four;
 * `ecosystem`, `package`, `manifest_path` and `vulnerable_version_range` non-empty strings under their byte caps
 * (`DEPENDABOT_LIST_STRING_CAPS`, which also bound one alert's size); `scope` `development`, `runtime`, null or
 * absent; `first_patched_version` null or an object whose `identifier` is such a string; `ghsa_id` in `GHSA_ID_SHAPE`.
 * A refusal names the failing fields and never a value (`dependabotListFieldSentence`); an alert listed twice is
 * FAILED (`DEPENDABOT_LIST_REPEATED`). In each, nothing is sealed or emitted.
 *
 * Projected BEFORE the seal: each alert crosses as `DEPENDABOT_LIST_FIELDS` — its number, state, severity, the
 * package's ecosystem and name, the manifest path, the scope, the vulnerable range, the first patched version (its
 * identifier, or null) and the advisory's GHSA id — and nothing else, not even as ciphertext: no summary, description,
 * CVSS, reference, URL, dismissal or assignee (`dependabotListPlaintext`: `{ count, alerts }` in the order walked). The
 * JSON is padded with trailing spaces to exactly `ADVISORY_LIST_PADDED_BYTES` (`advisoryListPadded`, the advisory
 * listing's channel size), so every sealed listing is `ADVISORY_READ_MAX_SEALED_CHARS` characters in
 * `ADVISORY_READ_MAX_PARTS` parts and its length says nothing of the count. A listing over it is FAILED with nothing
 * emitted (`DEPENDABOT_LIST_OVER_CAP`), ⛔ never a cut list.
 *
 * Sealed with `sealAdvisoryRead` to the action's `public_key` under `advisorySealAad`'s spelling for this op, emitted
 * as notice parts titled `fleet-write dependabot_list`, which the seat reassembles, opens and prints on `--reveal`
 * alone, its pad trimmed for that display only. It writes nothing, so opening the parts IS its read-back.
 *
 * The grant and the gate: `vulnerability-alerts` at `read`, minted for this stroke alone; the stroke's `target-write`
 * sender gate, and the row's `senderGate` judged again before the first GET, any value but `target-write` refused with
 * nothing read (`DEPENDABOT_LIST_SENDER_REFUSED`). A refused page is a FAILED action carrying
 * `DEPENDABOT_LIST_ACCESS_REMEDY`, ⛔ never a retry under a wider token.
 */

import {
  ADVISORY_LIST_CURSOR_MAX_CHARS,
  ADVISORY_LIST_CURSOR_SHAPE,
  ADVISORY_READ_MAX_PARTS,
  ADVISORY_READ_MAX_SEALED_CHARS,
  ADVISORY_READ_SEAL_FAILED,
  ADVISORY_READ_SENDER_GATES,
  ADVISORY_READ_UNREACHED_STATUS,
  ADVISORY_LIST_PADDED_BYTES,
  DEPENDABOT_LIST_PAGE_SIZE,
  DEPENDABOT_LIST_STATE,
  GHSA_ID_SHAPE,
  OPS,
  advisoryListNextLinks,
  advisoryListPadded,
  advisoryListRepoIdOf,
  advisoryListRepoIdUnreadText,
  advisoryPlatformText,
  advisoryReadParts,
  advisorySealAad,
  sealAdvisoryRead,
} from './ops.mjs';

/** The op this module serves — the table's row name, spelled once here. */
export const DEPENDABOT_LIST_OP = 'dependabot_list';
/** The most pages the walk reads: a walk still pending after this is FAILED, never a truncated answer. */
export const DEPENDABOT_LIST_PAGE_CAP = 3;
/** The fields of each listed alert that cross, projected BEFORE the seal, in this order — nothing else. */
export const DEPENDABOT_LIST_FIELDS = Object.freeze(['number', 'state', 'severity', 'ecosystem', 'package', 'manifest_path', 'scope', 'vulnerable_version_range', 'first_patched_version', 'ghsa_id']);
/** The severities an alert's vulnerability may carry — the platform's own enum for the field. */
export const DEPENDABOT_LIST_SEVERITIES = Object.freeze(['critical', 'high', 'medium', 'low']);
/** The scopes a dependency may carry beside null — the platform's own enum for the field. */
export const DEPENDABOT_LIST_SCOPES = Object.freeze(['development', 'runtime']);
/** The byte cap of each free-text field that crosses — each also bounds one alert's share of the channel. */
export const DEPENDABOT_LIST_STRING_CAPS = Object.freeze({ ecosystem: 64, package: 256, manifest_path: 512, vulnerable_version_range: 256, first_patched_version: 128 });

/** The path of one listing page: the open state, the page size and, after the first page, the cursor. Pure. */
export function dependabotListPagePath(repo, after = null) {
  return `/repos/${repo}/dependabot/alerts?state=${DEPENDABOT_LIST_STATE}&per_page=${DEPENDABOT_LIST_PAGE_SIZE}${after === null ? '' : `&after=${encodeURIComponent(after)}`}`;
}

/** The call the row and the log print — its one state, ⛔ never a cursor. Pure. */
export function dependabotListCall(repo) {
  return `GET /repos/${repo}/dependabot/alerts?state=${DEPENDABOT_LIST_STATE}&per_page=${DEPENDABOT_LIST_PAGE_SIZE}`;
}

/** The collection a next link may name by the repository's NUMERIC id, followed only when it is the repository's own. */
export const DEPENDABOT_LIST_NUMERIC_COLLECTION_SHAPE = /^\/repositories\/([1-9][0-9]{0,19})\/dependabot\/alerts$/;

/** Why a `Link` header gives the walk no cursor it may follow — one sentence, ⛔ never the link or the cursor. */
export const DEPENDABOT_LIST_CURSOR_REFUSED =
  "a full page's Link header names a next page the relay does not follow — not exactly one rel=\"next\" link, or one off this API's " +
  'alerts collection or its one state, or a cursor that is not exactly one value in its declared shape — so nothing was sealed or emitted';

/**
 * The next cursor of a page (header: "The walk"): `{ after }` — `null` when the `Link` header names no `rel="next"` —
 * or `{ fail }` with `DEPENDABOT_LIST_CURSOR_REFUSED`, or `{ needsRepoId: true }` when the one next link names the
 * collection by a numeric id and `repoId` was not given. Other query parameters of the link are never read. Pure;
 * never throws.
 */
export function dependabotListNextCursor(link, { api, repo, repoId = null }) {
  const nexts = advisoryListNextLinks(link);
  if (nexts === null || nexts.length > 1) return { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
  if (nexts.length === 0) return { after: null };
  let url;
  let base;
  try {
    url = new URL(nexts[0]);
    base = new URL(api);
  } catch {
    return { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
  }
  if (url.origin !== base.origin) return { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
  const states = url.searchParams.getAll('state');
  const afters = url.searchParams.getAll('after');
  if (states.length !== 1 || states[0] !== DEPENDABOT_LIST_STATE || afters.length !== 1 || !ADVISORY_LIST_CURSOR_SHAPE.test(afters[0])) return { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
  if (url.pathname === `/repos/${repo}/dependabot/alerts`) return { after: afters[0] };
  const numeric = DEPENDABOT_LIST_NUMERIC_COLLECTION_SHAPE.exec(url.pathname);
  if (!numeric) return { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
  if (repoId === null || repoId === undefined) return { needsRepoId: true };
  return String(repoId) === numeric[1] ? { after: afters[0] } : { fail: DEPENDABOT_LIST_CURSOR_REFUSED };
}

/** The path segments a refused link's shape prints as they are; every other segment prints as a placeholder. */
const SHAPE_WORDS = Object.freeze(['repos', 'repositories', 'dependabot', 'alerts']);

/**
 * The diagnostic a refused next link prints (header: "The walk"): its SHAPE alone — how many next links, the origin as
 * the relay's or another, the path with the owner, the name and every id replaced by a placeholder (and whether they
 * are this repository's), the query parameter NAMES, and of `state` and `after` only how each stands. ⛔ No host,
 * owner, name, id, state, cursor or other value is ever printed. Pure; never throws.
 */
export function dependabotListLinkShape(link, { api, repo, repoId = null }) {
  const nexts = advisoryListNextLinks(link);
  if (nexts === null) return 'link shape: the Link header is no string';
  if (nexts.length === 0) return 'link shape: no rel="next" link';
  const parts = [`${nexts.length} rel="next" link(s)`];
  let url;
  let base;
  try {
    url = new URL(nexts[0]);
    base = new URL(api);
  } catch {
    return `link shape: ${parts[0]}; the first is no absolute URL`;
  }
  parts.push(url.origin === base.origin ? "on the relay's API origin" : 'on another origin');
  const segs = url.pathname.split('/').slice(1);
  const [own0, own1] = String(repo).split('/');
  const shown = [];
  let note = '';
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    if (k === 1 && segs[0] === 'repos' && segs.length > 2) {
      shown.push('OWNER', 'NAME');
      const same = seg === own0 && segs[2] === own1;
      const folded = !same && seg.toLowerCase() === String(own0).toLowerCase() && segs[2].toLowerCase() === String(own1).toLowerCase();
      note = same ? ' (OWNER/NAME this repository)' : folded ? ' (OWNER/NAME this repository in another letter case)' : ' (OWNER/NAME another repository)';
      k++;
    } else if (k === 1 && segs[0] === 'repositories') {
      shown.push('ID');
      note = !/^[1-9][0-9]{0,19}$/.test(seg) ? ' (ID not a repository id)' : repoId === null || repoId === undefined ? ' (ID not compared: the repository id was not read)' : String(repoId) === seg ? " (ID this repository's)" : " (ID another repository's)";
    } else if (SHAPE_WORDS.includes(seg) || seg === '') shown.push(seg);
    else shown.push(/^[0-9]+$/.test(seg) ? 'N' : 'SEG');
  }
  parts.push(`path /${shown.join('/')}${note}`);
  parts.push(`query names [${[...url.searchParams.keys()].map((n) => (/^[a-z_]{1,32}$/.test(n) ? n : 'NAME')).join(',')}]`);
  const states = url.searchParams.getAll('state');
  parts.push(`state ${states.length === 0 ? 'absent' : states.length > 1 ? `${states.length} values` : states[0] === DEPENDABOT_LIST_STATE ? "the walk's" : "not the walk's"}`);
  const afters = url.searchParams.getAll('after');
  const cursor = (c) => (ADVISORY_LIST_CURSOR_SHAPE.test(c) ? 'in its shape' : c.length > ADVISORY_LIST_CURSOR_MAX_CHARS ? 'over its length cap' : c.length === 0 ? 'empty' : 'with a character outside its alphabet');
  parts.push(`after ${afters.length === 0 ? 'absent' : afters.length > 1 ? `${afters.length} values` : cursor(afters[0])}`);
  return `link shape: ${parts.join('; ')}`;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The value at a path of nested objects, or `undefined` when any step is no object or lacks the key. Pure. */
const at = (v, ...keys) => {
  let cur = v;
  for (const k of keys) {
    if (!isObject(cur) || !Object.hasOwn(cur, k)) return undefined;
    cur = cur[k];
  }
  return cur;
};
const capped = (field) => (v) => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v, 'utf8') <= DEPENDABOT_LIST_STRING_CAPS[field];

/**
 * The projected fields the page fence judges past the number and the state, in the order a refusal names them: each
 * with where it is read on the platform's alert (`read`), what crosses (`cross`, absent for a value the alert lacks)
 * and its declared shape (`holds`, over the value read). Frozen.
 */
export const DEPENDABOT_LIST_FIELD_SHAPES = Object.freeze([
  Object.freeze({ field: 'severity', read: (a) => at(a, 'security_vulnerability', 'severity'), holds: (v) => DEPENDABOT_LIST_SEVERITIES.includes(v) }),
  Object.freeze({ field: 'ecosystem', read: (a) => at(a, 'dependency', 'package', 'ecosystem'), holds: capped('ecosystem') }),
  Object.freeze({ field: 'package', read: (a) => at(a, 'dependency', 'package', 'name'), holds: capped('package') }),
  Object.freeze({ field: 'manifest_path', read: (a) => at(a, 'dependency', 'manifest_path'), holds: capped('manifest_path') }),
  // The one field the platform's schema does not require: absent is admitted, and the projection leaves it absent.
  Object.freeze({ field: 'scope', read: (a) => at(a, 'dependency', 'scope'), holds: (v) => v === undefined || v === null || DEPENDABOT_LIST_SCOPES.includes(v) }),
  Object.freeze({ field: 'vulnerable_version_range', read: (a) => at(a, 'security_vulnerability', 'vulnerable_version_range'), holds: capped('vulnerable_version_range') }),
  Object.freeze({
    field: 'first_patched_version',
    read: (a) => at(a, 'security_vulnerability', 'first_patched_version'),
    holds: (v) => v === null || (isObject(v) && capped('first_patched_version')(v.identifier)),
    cross: (v) => (v === null ? null : v.identifier),
  }),
  Object.freeze({ field: 'ghsa_id', read: (a) => at(a, 'security_advisory', 'ghsa_id'), holds: (v) => typeof v === 'string' && GHSA_ID_SHAPE.test(v) }),
]);

/** The refusal of a page whose alerts carry a field off its declared shape: the fields by NAME, ⛔ never a value. Pure. */
export function dependabotListFieldSentence(fields) {
  const names = fields.length > 1 ? `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}` : fields[0];
  return `a page of the listing lists an alert whose ${names} ${fields.length > 1 ? "are not of the fields' declared shapes" : "is not of the field's declared shape"}`;
}

/**
 * Why one listing page fails its fences, or null when it holds (header: "The fences"): 200, a list, every item an
 * object with a positive integer `number` in the `open` state, then every field of `DEPENDABOT_LIST_FIELD_SHAPES`
 * holding its shape. ⛔ The sentence carries the status, or the failing fields' names, alone. Pure.
 */
export function dependabotListPageFailure(answer) {
  if (answer?.status !== 200) return `a page of the listing answered HTTP ${answer?.status ?? 'none'}`;
  if (!Array.isArray(answer.json)) return 'a page of the listing answered HTTP 200 with no list';
  if (!answer.json.every((a) => isObject(a) && Number.isSafeInteger(a.number) && a.number > 0 && a.state === DEPENDABOT_LIST_STATE)) {
    return 'a page of the listing lists an item that is not an alert in the state the page asked for';
  }
  const failed = DEPENDABOT_LIST_FIELD_SHAPES.filter(({ read, holds }) => !answer.json.every((a) => holds(read(a)))).map(({ field }) => field);
  return failed.length === 0 ? null : dependabotListFieldSentence(failed);
}

/** One listed alert as it crosses: `DEPENDABOT_LIST_FIELDS`, in that order — a fenced alert's values alone. Pure. */
export function dependabotListProjection(alert) {
  const out = { number: alert.number, state: alert.state };
  for (const { field, read, cross } of DEPENDABOT_LIST_FIELD_SHAPES) {
    const v = read(alert);
    if (v !== undefined) out[field] = cross ? cross(v) : v;
  }
  return out;
}

/** What is sealed, before its pad: `{ count, alerts }` — each alert projected, in the order walked. Pure. */
export function dependabotListPlaintext(alerts) {
  return JSON.stringify({ count: alerts.length, alerts: alerts.map(dependabotListProjection) });
}

/** The exact plaintext size of every sealed listing — the advisory listing's, the run's full notice size. */
export const DEPENDABOT_LIST_PADDED_BYTES = ADVISORY_LIST_PADDED_BYTES;

/** What a refused page prints after its status: the grant is the first live run's to measure, ⛔ never widened by hand. */
export const DEPENDABOT_LIST_ACCESS_REMEDY =
  'the relay token carries vulnerability-alerts READ (the App permission "Dependabot alerts") for this stroke alone — GitHub\'s ' +
  "permission ledger lists this listing under it, and the first live run measures it; a refusal may also mean the repository's " +
  'Dependabot alerts are off — put this reading to the maintainer, ⛔ never re-send it under a wider or un-narrowed token';

/** What a listing whose row names an unknown sender gate prints: refused before any request. */
export const DEPENDABOT_LIST_SENDER_REFUSED =
  'REFUSED before any request: the row names no sender gate the table knows, so nothing was read, sealed or emitted';

/** What a listing whose GET never reached the platform prints — ⛔ never the exception's message, which carries the path. */
export const DEPENDABOT_LIST_UNREACHED =
  "REFUSED: a page of the listing did not reach the platform (the runner's call threw before any answer), so nothing was sealed or " +
  'emitted — re-send the listing with a fresh key';

/** What a walk that hit its page cap prints: no count. */
export const DEPENDABOT_LIST_CAP_HIT =
  `the walk reached its ${DEPENDABOT_LIST_PAGE_CAP}-page cap with more pending — a truncated listing is a SUBSET, so nothing was sealed or ` +
  'emitted; put the reading to the maintainer';

/** What a walk prints when a short page still names a next page. */
export const DEPENDABOT_LIST_SHORT_PAGE_NEXT =
  'a short page of the listing still names a next page, so the walk cannot end there — nothing was sealed or emitted';

/** What a walk that met one alert twice prints: the cursor did not advance cleanly. */
export const DEPENDABOT_LIST_REPEATED = 'one alert appears twice across the pages, so the walk is not one listing — nothing was sealed or emitted';

/** What a listing too large for the channel prints: the cap, and ⛔ nothing of the listing. */
export const DEPENDABOT_LIST_OVER_CAP =
  `the projected listing is over the ${DEPENDABOT_LIST_PADDED_BYTES} bytes the run's ${ADVISORY_READ_MAX_PARTS} notices carry — nothing was ` +
  'emitted; ⛔ the listing never leaves cut or another way, put the reading to the maintainer';

/** The row a landed listing prints — ⛔ no number, no count, no byte or part count. */
export const DEPENDABOT_LIST_LANDED =
  "sealed the Dependabot alerts listing to the seat's one-time key, padded to the run's full notice size so its length says nothing — only that seat's process opens it";

/**
 * The listing (header): the gate, the walk, the fences, the projection, the pad, the seal and the parts. Returns
 * `{ ok, status, result, why, notes }` in the executor's read shape — `notes` the notice parts, `{ action, op, part,
 * of, sealed }` each, on a landing alone. `rest` is the executor's transport, handed in; `seal` and `senderGate` are
 * the self-test's doors, the CLI passes neither. ⛔ No string it returns carries a number, a count, a field's value, a
 * cursor or a page number. Never throws.
 */
export async function dependabotListAction(req, { payload, index, api, t, rest, seal = sealAdvisoryRead, senderGate = OPS[DEPENDABOT_LIST_OP].senderGate }) {
  const { publicKey } = req.dependabotList;
  // The gate is judged BEFORE the first GET: `target-write` was the stroke's, every other value is closed.
  if (!Object.hasOwn(ADVISORY_READ_SENDER_GATES, senderGate) || senderGate !== 'target-write') return { ok: false, status: 'not sent', why: DEPENDABOT_LIST_SENDER_REFUSED, notes: [] };
  const alerts = [];
  const seen = new Set();
  let status = null;
  let repoId = null;
  let after = null;
  let ended = false;
  for (let page = 1; page <= DEPENDABOT_LIST_PAGE_CAP && !ended; page++) {
    const r = await rest(api, dependabotListPagePath(payload.repo, after), { method: 'GET' }, t);
    // Status 0 is `rest`'s word for a call that threw: ⛔ never its message, which carries the path and so a cursor.
    if (r.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, why: DEPENDABOT_LIST_UNREACHED, notes: [] };
    status = r.status;
    const failed = dependabotListPageFailure(r);
    if (failed) {
      const refused = !(r.status >= 200 && r.status < 300);
      return { ok: false, status: r.status, why: `REFUSED at the relay's fence on the listing, nothing sealed or emitted — ${failed}${refused ? `${advisoryPlatformText(r.detail)}; ${DEPENDABOT_LIST_ACCESS_REMEDY}` : ''}`, notes: [] };
    }
    for (const alert of r.json) {
      if (seen.has(alert.number)) return { ok: false, status: r.status, why: DEPENDABOT_LIST_REPEATED, notes: [] };
      seen.add(alert.number);
      alerts.push(alert);
    }
    let next = dependabotListNextCursor(r.link ?? null, { api, repo: payload.repo, repoId });
    if (next.needsRepoId) {
      // The link names the collection by a numeric id: read the repository's own id ONCE, never trust the link's.
      const own = await rest(api, `/repos/${payload.repo}`, { method: 'GET' }, t);
      if (own.status === 0) return { ok: false, status: ADVISORY_READ_UNREACHED_STATUS, why: DEPENDABOT_LIST_UNREACHED, notes: [] };
      repoId = advisoryListRepoIdOf(own, payload.repo);
      if (repoId === null) return { ok: false, status: own.status, why: advisoryListRepoIdUnreadText(own.status), notes: [] };
      next = dependabotListNextCursor(r.link ?? null, { api, repo: payload.repo, repoId });
    }
    if (next.fail) return { ok: false, status: r.status, why: `${next.fail}; ${dependabotListLinkShape(r.link ?? null, { api, repo: payload.repo, repoId })}`, notes: [] };
    if (r.json.length < DEPENDABOT_LIST_PAGE_SIZE) {
      if (next.after !== null) return { ok: false, status: r.status, why: DEPENDABOT_LIST_SHORT_PAGE_NEXT, notes: [] };
      ended = true;
      break;
    }
    if (next.after === null) ended = true;
    else after = next.after;
  }
  if (!ended) return { ok: false, status, why: DEPENDABOT_LIST_CAP_HIT, notes: [] };
  const padded = advisoryListPadded(dependabotListPlaintext(alerts));
  if (padded === null) return { ok: false, status, why: DEPENDABOT_LIST_OVER_CAP, notes: [] };
  let sealed;
  try {
    sealed = seal({ plaintext: padded, publicKey, aad: advisorySealAad({ requestId: payload.request_id, action: index, op: DEPENDABOT_LIST_OP }) });
  } catch {
    return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  }
  // A sealed listing is exactly the channel's size, so its length says nothing; anything else is a seal that failed.
  if (typeof sealed !== 'string' || !/^[A-Za-z0-9_-]+$/.test(sealed) || sealed.length !== ADVISORY_READ_MAX_SEALED_CHARS) return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const parts = advisoryReadParts(sealed);
  if (!parts || parts.length !== ADVISORY_READ_MAX_PARTS) return { ok: false, status, why: ADVISORY_READ_SEAL_FAILED, notes: [] };
  const notes = parts.map((chunk, k) => ({ action: index, op: DEPENDABOT_LIST_OP, part: k + 1, of: parts.length, sealed: chunk }));
  return { ok: true, status, result: DEPENDABOT_LIST_LANDED, notes };
}
