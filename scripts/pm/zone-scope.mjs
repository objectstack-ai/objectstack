// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * zone-scope — what `label-write.mjs` reads at a ZONE claim's step ② to judge whether the card is inside the zone's
 * scope: the scope record the claim cites, the card's live labels and parent, and the claim's own `Grade:` line.
 * Nothing else lives here; the gate's place in the fold and its exits stay in `label-write.mjs`, which calls
 * `zoneScopeGate` below. It has no CLI: `node scripts/pm/label-write.mjs --self-test` drives every function below
 * against its fake board.
 *
 * ## Why (the rule text is `SCOPE_RULE_PATH`, 〈开席〉 and 〈区内规则〉)
 *
 * The maintainer steers each zone with short temporary words — a grade set, an `area:*`, a parent topic. While those
 * words lived only in a chat and a session's memory, no claim could read them, so a zone claimed a card of a grade
 * it was never given and the maintainer closed it by hand. So the words are written down when a zone opens (and each
 * time he changes its scope), on the seat post, as a SCOPE RECORD; every zone claim cites the record it falls under;
 * and the claim stroke compares the card with the record before anything is written. The values live in the records
 * alone — ⛔ no grade, area or topic is ever spelled in this file as a rule.
 *
 * ## The three spellings
 *
 *   scope record   a comment on the seat's seat post (any repository — an application repository's seat post
 *                  lives in that repository), first line the seat's signature, then three keyed lines:
 *                    `Zone scope: ZONE`
 *                    `Scope-words: 「the maintainer's verbatim words」 — where he said them`
 *                    `Scope-match: TOKEN TOKEN …`
 *                  A `Scope-match:` token is a LABEL (`PREFIX:VALUE`, or a bare name), `parent:OWNER/NAME#N`, or
 *                  `card:OWNER/NAME#N`. Labels sharing a prefix are alternatives (the card carries at least one of
 *                  them); different prefixes all hold; every named parent is an alternative for the card's parent; a
 *                  listed card is in scope whatever its labels. The NEWEST record for a zone on that seat post, by
 *                  the same signing account, is the zone's scope — an older one cited is SUPERSEDED, and only a later
 *                  comment that parses as a record supersedes. The thread must carry `pm:seat` and its title must name
 *                  the claim's own seat (`round-open.mjs`'s `seatOfPostTitle` against its `claimSeat`): a record on a
 *                  card, a mailbox or another seat's post covers nothing.
 *   blocker        a card the record does not cover by its own labels, parent or listing is still in scope when it
 *                  BLOCKS an open card the record covers: an open issue whose `Blocked-by:` line names it (the body,
 *                  or — for a `pm:blocked` card whose body carries no such line — its comments; `check-half-states.mjs`'s
 *                  `blockedByTargets` reads both, the one parser for the line). A blocker takes the highest grade among
 *                  its own and the open cards it blocks (`BLOCKER_RULE_PATH`), so it is in scope before its own grade is
 *                  raised. The open cards that name it are found on its timeline (`cross-referenced` events, any
 *                  repository: a line in another repository names it as `OWNER/NAME#N`), read only when the card's own
 *                  labels miss; one level, never a chain. The claim's `Grade:` line is still the card's OWN live grade.
 *   zone claim     a claim carrying `Area: ZONE`. It also carries
 *                    `Scope-record: OWNER/NAME#issuecomment-ID` (the comment's URL reads the same), and
 *                    `Grade: LABEL …` — the card's live grade labels, or `none` when it carries none.
 *   non-zone claim a claim with no `Area:` line: not asked anything here, unchanged.
 *
 * ## Exits (decided by the caller from the verdict)
 *
 *   applies:false   not a zone claim — the stroke goes on exactly as before.
 *   ok:true         in scope — one `②` line says which record and why.
 *   ok:false        a judged refusal (exit 2, zero writes): no record line, a record that does not parse, another
 *                   zone's or another account's record, a record off the claim's own seat post (no `pm:seat`, or
 *                   another seat's title), a superseded record, a `Grade:` line that is not the card's
 *                   live grade, or a card the record does not cover and that blocks no open card it covers. The text
 *                   names the record, the card's labels and the maintainer's words in the record, and says the card goes
 *                   to his pick list.
 *   unread:true     a read the platform did not answer — a 404 included, which on a private repository is also what
 *                   "no channel" looks like — exit 3 (PREREQUISITE, NOT MEASURED), zero writes, never a verdict.
 */

import { blockedByTargets, hasBlockedByLine, readSignatureLine, stripSignatureLine } from './check-half-states.mjs';
import { claimSeat, seatOfPostTitle } from './round-open.mjs';

/** Where the procedure is written: the zone opening (〈开席〉) and the claim rule (〈区内规则〉). */
export const SCOPE_RULE_PATH = '.claude/skills/pm-dispatch/references/area-lease.md';
/** The zone claim's key — the line `area-lease.md` already requires on every zone claim. */
export const ZONE_KEY = 'Area';
export const SCOPE_RECORD_KEY = 'Scope-record';
export const GRADE_KEY = 'Grade';
export const ZONE_SCOPE_KEY = 'Zone scope';
export const SCOPE_WORDS_KEY = 'Scope-words';
export const SCOPE_MATCH_KEY = 'Scope-match';
/** The label every seat post carries; a record on a thread without it is on no seat post. */
export const SEAT_POST_LABEL = 'pm:seat';
/** The grade label family. `label-write.mjs`'s self-test pins it equal to that file's `GRADE_LABEL_PREFIX`. */
export const SCOPE_GRADE_PREFIX = 'priority:';
/** `Grade:`'s value for a card that carries no grade label. */
export const GRADE_NONE = 'none';
/** Pages of the seat post's later comments read for a newer record; a full last page is NOT MEASURED, never "newest". */
export const SCOPE_SUPERSEDE_PAGE_CAP = 10;
export const SCOPE_SUPERSEDE_PAGE_SIZE = 100;
/** How much of a record's words or match a refusal quotes. */
export const SCOPE_QUOTE_CAP = 300;
/** Where a blocker's grade rule is written: it takes the highest grade among its own and the open cards it blocks. */
export const BLOCKER_RULE_PATH = '.claude/skills/pm-dispatch/references/filing-gate.md';
/** The parked state whose comments may carry the `Blocked-by:` line a clean body does not. */
export const BLOCKED_STATE_LABEL = 'pm:blocked';
/** Pages of the card's timeline read for the open cards that name it; a full last page is NOT MEASURED, never "none". */
export const BLOCKER_TIMELINE_PAGE_CAP = 10;
export const BLOCKER_TIMELINE_PAGE_SIZE = 100;
/** Pages of one candidate's comments read for a `Blocked-by:` line its body does not carry. */
export const BLOCKER_COMMENT_PAGE_CAP = 5;

const REF = /^([A-Za-z0-9][\w.-]*\/[\w.-]+)#(\d+)$/u;
const RECORD_REF = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][\w.-]*\/[\w.-]+?)(?:\/(?:issues|pull)\/(\d+))?#issuecomment-(\d+)$/u;
const API_ISSUE_URL = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/u;
const QUOTED_WORDS = /「[^」]+」|“[^”]+”|"[^"]+"/u;

const escapeKey = (key) => key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const unquote = (s) => String(s ?? '').replace(/`/gu, '').trim();
const cap = (s) => (s.length > SCOPE_QUOTE_CAP ? `${s.slice(0, SCOPE_QUOTE_CAP)}…` : s);
const tick = (values) => (values.length ? values.map((v) => `\`${v}\``).join(', ') : 'none');

/**
 * The value of `KEY:` at the start of a line (a list bullet, bold or a code span around the key allowed), first match
 * wins, read below the signature line. `null` when no line carries the key. Pure.
 */
export function readKeyedValue(body, key) {
  const re = new RegExp(`^[ \\t]*(?:[-*+][ \\t]+)?(?:\\*\\*)?\`?${escapeKey(key)}\`?(?:\\*\\*)?[ \\t]*[:：][ \\t]*(.*)$`, 'u');
  for (const line of stripSignatureLine(String(body ?? '')).split(/\r?\n/u)) {
    const m = re.exec(line);
    if (m) return m[1].trim();
  }
  return null;
}

/** `OWNER/NAME#N` (lower-cased) or null. Pure. */
export function parseCardRef(raw) {
  const m = REF.exec(unquote(raw));
  return m ? `${m[1].toLowerCase()}#${m[2]}` : null;
}

/** A `Scope-record:` value — `OWNER/NAME#issuecomment-ID` or the comment's URL — as `{ repo, id }`, or null. Pure. */
export function parseRecordRef(raw) {
  const first = unquote(raw).split(/\s+/u)[0] ?? '';
  const m = RECORD_REF.exec(first);
  return m ? { repo: m[1], id: m[3], text: `${m[1]}#issuecomment-${m[3]}` } : null;
}

/** The card a step-① read names, from the repository and number the write was given: `OWNER/NAME#N`. Pure. */
export function cardRefOf(repo, issue) {
  return `${String(repo).toLowerCase()}#${issue}`;
}

/** The card's parent as `OWNER/NAME#N`, from the issue JSON's `parent_issue_url`, or null. Pure. */
export function parentRefOf(card) {
  const m = API_ISSUE_URL.exec(String(card?.parent_issue_url ?? ''));
  return m ? `${m[1].toLowerCase()}#${m[2]}` : null;
}

/**
 * A `Scope-match:` value as `{ groups: [[prefix, [label…]]…], parents, cards, errors }`. Labels are compared
 * case-insensitively (GitHub label names are), so they are kept lower-cased. Pure.
 */
export function parseScopeMatch(raw) {
  const groups = new Map();
  const parents = [];
  const cards = [];
  const errors = [];
  const tokens = unquote(raw).split(/[\s,]+/u).filter(Boolean);
  for (const token of tokens) {
    const lower = token.toLowerCase();
    const reserved = /^(parent|card):(.*)$/u.exec(lower);
    if (reserved) {
      const ref = parseCardRef(reserved[2]);
      if (ref === null) errors.push(`\`${token}\` is not \`${reserved[1]}:OWNER/NAME#N\``);
      else (reserved[1] === 'parent' ? parents : cards).push(ref);
      continue;
    }
    const at = lower.indexOf(':');
    const prefix = at > 0 ? lower.slice(0, at + 1) : lower;
    groups.set(prefix, [...(groups.get(prefix) ?? []), lower]);
  }
  if (tokens.length === 0) errors.push('it names no label, parent or card');
  return { groups: [...groups.entries()], parents, cards, errors };
}

/**
 * A scope record's comment body as `{ signature, zone, words, matchText, match, errors }`. `errors` lists every
 * keyed line that is missing or unreadable; a record with any error covers nothing. Pure.
 */
export function parseScopeRecord(body) {
  const signature = readSignatureLine(body);
  const zoneText = readKeyedValue(body, ZONE_SCOPE_KEY);
  const words = readKeyedValue(body, SCOPE_WORDS_KEY);
  const matchText = readKeyedValue(body, SCOPE_MATCH_KEY);
  const errors = [];
  if (signature === null) errors.push('its first line is no seat signature');
  const zone = zoneText === null ? null : unquote(zoneText).split(/\s+/u)[0] || null;
  if (zone === null) errors.push(`it carries no \`${ZONE_SCOPE_KEY}: ZONE\` line`);
  if (words === null || words === '') errors.push(`it carries no \`${SCOPE_WORDS_KEY}:\` line`);
  else if (!QUOTED_WORDS.test(words)) errors.push(`its \`${SCOPE_WORDS_KEY}:\` line quotes no words of the maintainer (「…」)`);
  const match = matchText === null ? null : parseScopeMatch(matchText);
  if (match === null) errors.push(`it carries no \`${SCOPE_MATCH_KEY}:\` line`);
  else errors.push(...match.errors.map((e) => `its \`${SCOPE_MATCH_KEY}:\` line: ${e}`));
  return { signature, zone, words, matchText, match, errors };
}

/**
 * The zone half of a claim body, or null for a non-zone claim (no `Area:` line). `record` is the parsed
 * `Scope-record:` (null when absent or unreadable — `recordText` tells the two apart); `grade` is the raw `Grade:`
 * value or null. Pure.
 */
export function claimZoneReading(body) {
  const area = readKeyedValue(body, ZONE_KEY);
  if (area === null) return null;
  const recordText = readKeyedValue(body, SCOPE_RECORD_KEY);
  return {
    zone: unquote(area).split(/\s+/u)[0] || null,
    recordText,
    record: recordText === null ? null : parseRecordRef(recordText),
    grade: readKeyedValue(body, GRADE_KEY),
    account: readSignatureLine(body)?.account ?? null,
  };
}

/** The card's live grade labels, lower-cased. Pure. */
export function liveGrades(labels = []) {
  return labels.map((l) => String(l).toLowerCase()).filter((l) => l.startsWith(SCOPE_GRADE_PREFIX));
}

/** Why a claim's `Grade:` value is not the card's live grade, or null when it is. Pure. */
export function gradeLineMiss(grade, labels = []) {
  const live = liveGrades(labels).sort();
  if (grade === null || grade === '') return `the claim carries no \`${GRADE_KEY}:\` line (the card's live grade is ${tick(live)}, \`${GRADE_NONE}\` when it carries none)`;
  const said = unquote(grade).toLowerCase().split(/[\s,]+/u).filter(Boolean);
  const named = said.filter((t) => t.startsWith(SCOPE_GRADE_PREFIX)).sort();
  const none = said.length > 0 && said[0] === GRADE_NONE;
  const same = none ? live.length === 0 : named.length > 0 && JSON.stringify([...new Set(named)]) === JSON.stringify([...new Set(live)]);
  return same ? null : `the claim's \`${GRADE_KEY}: ${unquote(grade)}\` is not the card's live grade ${tick(live)}`;
}

/**
 * Whether a parsed `Scope-match:` covers the card: `{ ok, by, misses }`. A listed card is in scope outright; else
 * every label group must meet the card's labels and a named parent must be the card's parent. Pure.
 */
export function scopeCovers(match, { labels = [], parent = null, card } = {}) {
  if (match.cards.includes(card)) return { ok: true, by: `the record lists ${card}`, misses: [] };
  const live = labels.map((l) => String(l).toLowerCase());
  const misses = [];
  if (match.groups.length === 0 && match.parents.length === 0) misses.push(`the record lists cards only (${tick(match.cards)}) and ${card} is not one of them`);
  for (const [, alternatives] of match.groups) {
    if (!alternatives.some((a) => live.includes(a))) misses.push(`the card carries none of ${tick(alternatives)}`);
  }
  if (match.parents.length && !match.parents.includes(parent)) misses.push(`the card's parent is ${parent === null ? 'none' : `\`${parent}\``}, the record names ${tick(match.parents)}`);
  const by = [match.groups.length ? `labels ${match.groups.map(([, a]) => a.join('|')).join(' + ')}` : '', match.parents.length ? `parent ${match.parents.join('|')}` : ''].filter(Boolean).join(' and ');
  return { ok: misses.length === 0, by, misses };
}

/** The newest later record for the same zone by the same account among `comments`, or null — a comment that does not parse as a record supersedes nothing. Pure. */
export function newerRecord(comments = [], { id, createdAt, zone, account }) {
  const at = Date.parse(createdAt);
  let newest = null;
  for (const c of comments) {
    if (String(c?.id) === String(id)) continue;
    const t = Date.parse(c?.created_at ?? '');
    if (!(t > at || (t === at && Number(c.id) > Number(id)))) continue;
    const r = parseScopeRecord(c.body ?? '');
    if (r.errors.length || r.zone !== zone || r.signature.account.toLowerCase() !== String(account).toLowerCase()) continue;
    if (newest === null || t > Date.parse(newest.created_at) || (t === Date.parse(newest.created_at) && Number(c.id) > Number(newest.id))) newest = c;
  }
  return newest;
}

/** The refusal's common tail: the card's labels and parent, the record's words, where the card goes. Pure. */
function refusalTail({ card, labels, parent, words }) {
  return (
    ` The card's labels: ${tick(labels)}; its parent: ${parent === null ? 'none' : `\`${parent}\``}.` +
    (words ? ` The maintainer's words in the record: ${cap(words)}.` : ' No record, so no words of the maintainer cover it.') +
    ` ⛔ Not dispatched: ${card} goes to the maintainer's pick list. A wider scope needs a NEW scope record carrying his words; "speed up" or "open a new zone" raise concurrency or add zones only (${SCOPE_RULE_PATH}).`
  );
}

/**
 * The gate, end to end. `read(op, path)` is the caller's read (`label-write`'s `doCall`): it answers
 * `{ verdict, status, json, call }`. Returns `{ applies: false }`, `{ applies, ok: true, line }`,
 * `{ applies, ok: false, why }` or `{ applies, ok: false, unread: true, why }`.
 */
export async function zoneScopeGate({ body, repo, issue, card, read }) {
  const claim = claimZoneReading(body);
  if (claim === null) return { applies: false };
  const cardRef = cardRefOf(repo, issue);
  const labels = (card?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
  const parent = parentRefOf(card);
  const refuse = (why, words = null) => ({ applies: true, ok: false, why: `${why}.${refusalTail({ card: cardRef, labels, parent, words })}` });
  const zone = claim.zone ?? '(empty)';
  if (claim.recordText === null) return refuse(`zone claim \`${ZONE_KEY}: ${zone}\` cites no scope record — a zone claim carries \`${SCOPE_RECORD_KEY}: OWNER/NAME#issuecomment-ID\`, the seat post's record of the maintainer's scope words for that zone`);
  if (claim.record === null) return refuse(`zone claim \`${ZONE_KEY}: ${zone}\`'s \`${SCOPE_RECORD_KEY}: ${cap(claim.recordText)}\` is not \`OWNER/NAME#issuecomment-ID\` (or that comment's URL)`);
  const ref = claim.record;
  const got = await read('scope-record-read', `/repos/${ref.repo}/issues/comments/${ref.id}`);
  if (got.verdict !== 'ok') {
    return { applies: true, ok: false, unread: true, why: `scope record ${ref.text} COULD NOT BE READ (${got.call} -> HTTP ${got.status}): a wrong id, or no channel to ${ref.repo} — NOT MEASURED, so the claim is not judged in scope` };
  }
  const record = parseScopeRecord(got.json?.body ?? '');
  const where = `scope record ${ref.text}`;
  if (record.errors.length) return refuse(`${where} is not a scope record: ${record.errors.join('; ')}`, record.words);
  if (record.zone !== claim.zone) return refuse(`${where} is zone \`${record.zone}\`'s, and the claim's zone is \`${zone}\``, record.words);
  if (claim.account !== null && record.signature.account.toLowerCase() !== claim.account.toLowerCase()) {
    return refuse(`${where} is signed by \`${record.signature.account}\`, and the claim by \`${claim.account}\`: a zone cites its own seat's record`, record.words);
  }
  const post = API_ISSUE_URL.exec(String(got.json?.issue_url ?? ''));
  if (!post || !got.json?.created_at) return { applies: true, ok: false, unread: true, why: `${where} was read without its seat post or its time (issue_url / created_at) — NOT MEASURED whether a newer record supersedes it` };
  // The thread the record sits on, read once: it must be a seat post, and the claim's own seat's.
  const host = await read('scope-post-read', `/repos/${post[1]}/issues/${post[2]}`);
  if (host.verdict !== 'ok' || !host.json) {
    return { applies: true, ok: false, unread: true, why: `the thread ${post[1]}#${post[2]} carrying ${where} COULD NOT BE READ (${host.call} -> HTTP ${host.status}) — NOT MEASURED whether it is the claim's seat post` };
  }
  const hostLabels = (host.json.labels ?? []).map((l) => String(typeof l === 'string' ? l : l?.name).toLowerCase());
  if (!hostLabels.includes(SEAT_POST_LABEL)) return refuse(`${where} sits on ${post[1]}#${post[2]}, which carries no \`${SEAT_POST_LABEL}\` label: a scope record lives on the seat's own seat post, where the newest record for the zone governs`, record.words);
  const postSeat = seatOfPostTitle(host.json.title);
  const ownSeat = claimSeat(body);
  if (postSeat === null || ownSeat === null || postSeat !== ownSeat) {
    return refuse(`${where} sits on ${post[1]}#${post[2]}, the seat post of ${postSeat === null ? 'no seat its title names' : `\`${postSeat}\``}, and the claim is ${ownSeat === null ? 'no seat\'s (no `Seat:` line, no seat signature)' : `seat \`${ownSeat}\`'s`}: a zone cites its own seat's record`, record.words);
  }
  const later = [];
  for (let page = 1; ; page += 1) {
    const list = await read('scope-supersede-read', `/repos/${post[1]}/issues/${post[2]}/comments?since=${encodeURIComponent(got.json.created_at)}&per_page=${SCOPE_SUPERSEDE_PAGE_SIZE}&page=${page}`);
    if (list.verdict !== 'ok' || !Array.isArray(list.json)) {
      return { applies: true, ok: false, unread: true, why: `the seat post ${post[1]}#${post[2]} COULD NOT BE READ past ${where} (${list.call} -> HTTP ${list.status}) — NOT MEASURED whether a newer record supersedes it` };
    }
    later.push(...list.json);
    if (list.json.length < SCOPE_SUPERSEDE_PAGE_SIZE) break;
    if (page >= SCOPE_SUPERSEDE_PAGE_CAP) {
      return { applies: true, ok: false, unread: true, why: `the seat post ${post[1]}#${post[2]} has more than ${SCOPE_SUPERSEDE_PAGE_CAP * SCOPE_SUPERSEDE_PAGE_SIZE} comments after ${where} — NOT MEASURED whether a newer record supersedes it. Remedy: the seat posts the zone's record again on its seat post (the maintainer's same words) and the claim cites the new id` };
    }
  }
  const newer = newerRecord(later, { id: ref.id, createdAt: got.json.created_at, zone: record.zone, account: record.signature.account });
  if (newer) return refuse(`${where} is SUPERSEDED by the newer record ${post[1]}#issuecomment-${newer.id} for zone \`${record.zone}\` — the newest record is the zone's scope; cite it`, parseScopeRecord(newer.body).words);
  const covers = scopeCovers(record.match, { labels, parent, card: cardRef });
  const gradeMiss = gradeLineMiss(claim.grade, labels);
  const misses = [gradeMiss, ...covers.misses].filter(Boolean);
  // A blocker of a card the record covers is in scope (header: blocker) — asked only when the card's own labels miss.
  if (gradeMiss === null && !covers.ok) {
    const route = await blockerRoute({ match: record.match, repo, issue, read });
    if (route.covered) {
      const by = route.covered;
      return { applies: true, ok: true, line: `zone scope ✓ — ${cardRef} BLOCKS ${by.ref} (its \`Blocked-by:\` line names ${cardRef}), and ${by.ref} is inside zone \`${record.zone}\`'s ${where} (newest for the zone; ${by.by}): a blocker takes the highest grade among its own and the open cards it blocks (${BLOCKER_RULE_PATH}), so it is in scope before its own grade is raised; grade ${tick(liveGrades(labels))} as the claim's \`${GRADE_KEY}:\` line says` };
    }
    if (route.unread) return { applies: true, ok: false, unread: true, why: `${cardRef} is outside zone \`${record.zone}\`'s ${where} by its own labels, and ${route.unread} — NOT MEASURED whether it blocks an open card the record covers, so the claim is not judged` };
    misses.push(route.note);
  }
  if (misses.length) return refuse(`${cardRef} is outside zone \`${record.zone}\`'s ${where} (\`${SCOPE_MATCH_KEY}: ${cap(record.matchText)}\`): ${misses.join('; ')}`, record.words);
  return { applies: true, ok: true, line: `zone scope ✓ — ${cardRef} is inside zone \`${record.zone}\`'s ${where} (newest for the zone; ${covers.by}); grade ${tick(liveGrades(labels))} as the claim's \`${GRADE_KEY}:\` line says` };
}

/** `OWNER/NAME` of an issue object, from `repository.full_name` or `repository_url`, lower-cased; or null. Pure. */
export function repoOfIssue(issue) {
  const full = issue?.repository?.full_name ?? /\/repos\/([^/]+\/[^/]+)$/u.exec(String(issue?.repository_url ?? ''))?.[1];
  return typeof full === 'string' && full.includes('/') ? full.toLowerCase() : null;
}

/**
 * Does `text` carry a `Blocked-by:` line naming `repo#issue`, read from a card in `sourceRepo`? A bare `#N` is the
 * source's own repository, a bare `NAME#N` its owner's `NAME`, an `OWNER/NAME#N` itself — the reading
 * `check-half-states.mjs`'s reverse index gives the same line. Pure.
 */
export function namesAsBlocker(text, { sourceRepo, repo, issue }) {
  const source = String(sourceRepo ?? '').toLowerCase();
  const owner = source.split('/')[0];
  return blockedByTargets(String(text ?? '')).some((ref) => {
    if (ref.number !== Number(issue)) return false;
    const target = ref.repo === null ? source : ref.repo.includes('/') ? ref.repo.toLowerCase() : `${owner}/${ref.repo.toLowerCase()}`;
    return target === String(repo).toLowerCase();
  });
}

/**
 * The open issues a card's timeline shows mentioning it, as `{ ref, issue, repo, named, needsComments }`: `named`
 * when the body's `Blocked-by:` line names the card; `needsComments` for a `pm:blocked` card whose body carries no
 * such line at all (the line may sit in a comment). Pull requests, closed cards and the card itself are not
 * candidates; each source is listed once. Pure.
 */
export function blockerCandidates(timeline = [], { repo, issue }) {
  const self = cardRefOf(repo, issue);
  const seen = new Map();
  for (const event of Array.isArray(timeline) ? timeline : []) {
    if (event?.event !== 'cross-referenced') continue;
    const src = event?.source?.issue;
    const srcRepo = repoOfIssue(src);
    if (!src || srcRepo === null || src.pull_request || src.state !== 'open' || !Number.isInteger(src.number)) continue;
    const ref = `${srcRepo}#${src.number}`;
    if (ref === self || seen.has(ref)) continue;
    const labels = (src.labels ?? []).map((l) => String(typeof l === 'string' ? l : l?.name).toLowerCase());
    const named = namesAsBlocker(src.body, { sourceRepo: srcRepo, repo, issue });
    seen.set(ref, { ref, issue: src, repo: srcRepo, named, needsComments: !named && !hasBlockedByLine(src.body ?? '') && labels.includes(BLOCKED_STATE_LABEL) });
  }
  return [...seen.values()];
}

/**
 * The blocker route (header: blocker): `{ covered: { ref, by } }` when an open card the record covers names this card
 * in a `Blocked-by:` line, `{ unread }` when a read it needed was not answered and nothing else covered it, else
 * `{ note }` — the refusal clause saying what was checked.
 */
export async function blockerRoute({ match, repo, issue, read }) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const got = await read('blocker-timeline-read', `/repos/${repo}/issues/${issue}/timeline?per_page=${BLOCKER_TIMELINE_PAGE_SIZE}&page=${page}`);
    if (got.verdict !== 'ok' || !Array.isArray(got.json)) return { unread: `its timeline COULD NOT BE READ (${got.call} -> HTTP ${got.status})` };
    rows.push(...got.json);
    if (got.json.length < BLOCKER_TIMELINE_PAGE_SIZE) break;
    if (page >= BLOCKER_TIMELINE_PAGE_CAP) return { unread: `its timeline runs past ${BLOCKER_TIMELINE_PAGE_CAP * BLOCKER_TIMELINE_PAGE_SIZE} events` };
  }
  const blocked = [];
  const unread = [];
  for (const c of blockerCandidates(rows, { repo, issue })) {
    let named = c.named;
    if (!named && c.needsComments) {
      const [owner, name] = c.repo.split('/');
      const bodies = [];
      for (let page = 1; ; page += 1) {
        const list = await read('blocker-comments-read', `/repos/${owner}/${name}/issues/${c.issue.number}/comments?per_page=100&page=${page}`);
        if (list.verdict !== 'ok' || !Array.isArray(list.json)) {
          unread.push(`${c.ref}'s comments COULD NOT BE READ (${list.call} -> HTTP ${list.status})`);
          break;
        }
        bodies.push(...list.json.map((x) => x?.body ?? ''));
        if (list.json.length < 100) break;
        if (page >= BLOCKER_COMMENT_PAGE_CAP) {
          unread.push(`${c.ref} has more than ${BLOCKER_COMMENT_PAGE_CAP * 100} comments`);
          break;
        }
      }
      named = bodies.some((b) => namesAsBlocker(b, { sourceRepo: c.repo, repo, issue }));
    }
    if (named) blocked.push(c);
  }
  for (const c of blocked) {
    const labels = (c.issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
    const covers = scopeCovers(match, { labels, parent: parentRefOf(c.issue), card: c.ref });
    if (covers.ok) return { covered: { ref: c.ref, by: covers.by || `the record lists ${c.ref}` } };
  }
  if (unread.length) return { unread: unread.join('; ') };
  return {
    note: blocked.length
      ? `and none of the ${blocked.length} open card(s) it blocks (${blocked.map((c) => c.ref).join(', ')}) is inside the record either`
      : 'and no open card names it in a `Blocked-by:` line (its timeline read), so it is no blocker of a card the record covers',
  };
}
