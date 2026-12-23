// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/receive — the always-on receiver of the fleet's write requests. STEP 1: it records and writes nothing.
 *
 *   POST /webhook   a delivery of the fleet App's webhook
 *   GET  /version   the commit and source digest this service was built from, and that it only records
 *
 * It holds the webhook secret and nothing else: no App key, no GitHub token, and no call to GitHub. The relay
 * (`.github/workflows/fleet-write.yml`) still does every write, and nothing here can reach one.
 *
 * ## Answers, and why a failed insert is one
 *
 * GitHub ends a delivery it waits 10 s for and never resends a failed one by itself, but it lists every failure on the
 * App's page. So the insert is awaited and its failure is a 503: a lost record is then visible on GitHub's side too.
 * A redelivery carries the same `X-GitHub-Delivery`, so it raises `receipts` and adds no row.
 *
 *   202 recorded · 204 signed, and not a relay dispatch · 400 unreadable · 401 not signed by GitHub · 404 / 405 no such
 *   door · 413 over the size cap · 503 not configured, or the record could not be stored
 *
 * ⛔ Nothing is logged. An error is answered by its class alone: its message could quote the payload.
 */

import { isRelayDispatch, recordOf, signatureHolds } from './record.mjs';
import { STAMP } from './stamp.mjs';

/** Over GitHub's 64 KB `client_payload` cap plus the repository, organization and sender objects around it. */
export const MAX_BODY_BYTES = 1_000_000;

const DELIVERY_ID_SHAPE = /^[0-9A-Za-z-]{8,64}$/;

/** One row a delivery. A second receipt of the same delivery changes nothing but the count. */
export const INSERT_SQL = `INSERT INTO deliveries
  (delivery_id, request_id, dispatched_at, received_at, sender, target_repo, ops, answer, problem_count, source_commit)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (delivery_id) DO UPDATE SET receipts = receipts + 1`;

export function insertValues(record) {
  return [record.delivery_id, record.request_id, record.dispatched_at, record.received_at, record.sender, record.target_repo, JSON.stringify(record.ops), record.answer, record.problem_count, record.source_commit];
}

const answer = (status, text) => new Response(status === 204 ? null : `${text}\n`, { status });

async function receive(request, env, nowMs) {
  if (!env.OS_FLEET_WEBHOOK_SECRET || !env.DB) return answer(503, 'not configured');
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return answer(413, 'too large');
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return answer(413, 'too large');
  if (!(await signatureHolds({ secret: env.OS_FLEET_WEBHOOK_SECRET, body, signature: request.headers.get('x-hub-signature-256') }))) return answer(401, 'signature refused');

  const deliveryId = request.headers.get('x-github-delivery') ?? '';
  if (!DELIVERY_ID_SHAPE.test(deliveryId)) return answer(400, 'no delivery id');
  let delivery;
  try {
    delivery = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return answer(400, 'not JSON');
  }
  if (!isRelayDispatch(request.headers.get('x-github-event'), delivery)) return answer(204);

  const record = recordOf({ deliveryId, delivery, receivedAtMs: nowMs, sourceCommit: STAMP.commit });
  try {
    await env.DB.prepare(INSERT_SQL).bind(...insertValues(record)).run();
  } catch {
    return answer(503, 'not stored');
  }
  return answer(202, 'recorded');
}

export async function handle(request, env, { now = Date.now } = {}) {
  const nowMs = now();
  const { pathname } = new URL(request.url);
  if (pathname === '/version') {
    return request.method === 'GET' ? Response.json({ service: 'fleet-write-service', mode: 'record-only', ...STAMP }) : answer(405, 'GET only');
  }
  if (pathname !== '/webhook') return answer(404, 'no such door');
  if (request.method !== 'POST') return answer(405, 'POST only');
  try {
    return await receive(request, env, nowMs);
  } catch {
    return answer(503, 'failed');
  }
}
