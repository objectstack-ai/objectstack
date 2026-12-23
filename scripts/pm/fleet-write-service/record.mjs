// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/record — a signed webhook delivery in, one record out. No network, no storage, no clock of its own.
 *
 * ## What a record may hold, and how that is kept true
 *
 * A payload can carry a security report's text, so a record never holds text from a payload. Every value taken from
 * one is held to a closed shape first and dropped when it does not fit:
 *
 *   - `request_id` and `target_repo` only in the relay's own shapes (`ops.mjs`), else `null`;
 *   - `dispatched_at` only as a readable dispatch stamp (`dead-letter.mjs`), else `null`;
 *   - op names only from the op table; any other becomes `"unknown"`;
 *   - the validator's answer as one word and a COUNT of its reasons. ⛔ Never the reasons: they quote the value they
 *     refuse.
 *
 * The sender is `sender.login` of the delivery GitHub signed, never a payload key.
 *
 * ## One source of rules
 *
 * The verdict is `validatePayload` and then `judgeRelayAge`, the two calls the relay's validate step makes, imported
 * from `scripts/pm/fleet-write/`. ⛔ Nothing here restates a key, a cap, an op or a limit.
 */

import { judgeRelayAge, stampMs } from '../fleet-write/dead-letter.mjs';
import { LOGIN_SHAPE, MAX_ACTIONS, MAX_REQUEST_ID_CHARS, OP_NAMES, RELAY_EVENT_TYPE, RELAY_REPO, REQUEST_ID_SHAPE, TARGET_REPO_SHAPE } from '../fleet-write/ops.mjs';
import { validatePayload } from '../fleet-write/validate.mjs';

/** The one webhook event the service records. */
export const WEBHOOK_EVENT = 'repository_dispatch';
/** The answers a record can carry. */
export const ANSWERS = Object.freeze(['accepted', 'refused', 'dead-letter']);
/** What an op outside the table is recorded as. */
export const UNKNOWN_OP = 'unknown';

const SIGNATURE_SHAPE = /^sha256=[0-9a-f]{64}$/;
const BOT_SUFFIX = '[bot]';

/** Whether GitHub signed exactly these bytes with this secret. `subtle.verify` compares in constant time. */
export async function signatureHolds({ secret, body, signature }) {
  if (typeof secret !== 'string' || secret.length === 0) return false;
  if (typeof signature !== 'string' || !SIGNATURE_SHAPE.test(signature)) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const mac = Uint8Array.from(signature.slice('sha256='.length).match(/../g), (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, mac, body);
}

/** Whether this delivery is a dispatch of that type on the board. By default the relay's: its workflow starts a run for it. */
export function isRelayDispatch(event, delivery, eventType = RELAY_EVENT_TYPE) {
  return event === WEBHOOK_EVENT && delivery?.action === eventType && delivery?.repository?.full_name === RELAY_REPO;
}

function loginOf(delivery) {
  const login = delivery?.sender?.login;
  if (typeof login !== 'string') return null;
  const base = login.endsWith(BOT_SUFFIX) ? login.slice(0, -BOT_SUFFIX.length) : login;
  return LOGIN_SHAPE.test(base) ? login : null;
}

function answerOf(payload, nowMs) {
  const judged = validatePayload(payload, { nowMs });
  if (!judged.ok) return { answer: 'refused', problem_count: judged.errors.length };
  const { verdict } = judgeRelayAge({ dispatchedAt: judged.payload.dispatched_at, deadLetterMs: judged.payload.dead_letter_ms, nowMs });
  return { answer: verdict === 'fresh' || verdict === 'unstamped' ? 'accepted' : 'dead-letter', problem_count: 0 };
}

/** The record of one relay dispatch. `delivery` is the parsed body whose signature already held. */
export function recordOf({ deliveryId, delivery, receivedAtMs, sourceCommit = null }) {
  const payload = delivery.client_payload;
  const { request_id: requestId, dispatched_at: dispatchedAt, repo, actions } = payload ?? {};
  const requestIdFits = typeof requestId === 'string' && requestId.length <= MAX_REQUEST_ID_CHARS && REQUEST_ID_SHAPE.test(requestId);
  return {
    delivery_id: deliveryId,
    request_id: requestIdFits ? requestId : null,
    dispatched_at: Number.isFinite(stampMs(dispatchedAt)) ? dispatchedAt : null,
    received_at: new Date(receivedAtMs).toISOString(),
    sender: loginOf(delivery),
    target_repo: answersToTarget(repo) ? repo : null,
    ops: Array.isArray(actions) ? actions.slice(0, MAX_ACTIONS).map((action) => (OP_NAMES.includes(action?.op) ? action.op : UNKNOWN_OP)) : [],
    ...answerOf(payload, receivedAtMs),
    source_commit: sourceCommit,
  };
}

/** The validator's own bound on a target; the length is GitHub's cap on an owner and a repository name. */
function answersToTarget(repo) {
  return typeof repo === 'string' && repo.length <= 140 && TARGET_REPO_SHAPE.test(repo) && !repo.includes('..');
}
