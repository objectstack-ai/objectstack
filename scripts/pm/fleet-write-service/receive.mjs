// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/receive — the always-on receiver of the fleet's write requests.
 *
 *   POST /webhook   a delivery of the fleet App's webhook
 *   POST /drain     signed like a delivery: finish the stroke in hand and take no other for a while (the deploy's)
 *   GET  /version   the commit and source digest this service was built from, the deploy that brought it, and whether it writes
 *
 * A request for the relay (`fleet-write`) is recorded, and the relay (`.github/workflows/fleet-write.yml`) executes it.
 * A request for the service (`SERVICE_EVENT_TYPE`) goes to the writer (`writer.mjs`) when the service writes
 * (`writes`), and nowhere when it does not: its seat reads no answer and may send it again.
 *
 * ## Answers, and why a failed insert is one
 *
 * GitHub ends a delivery it waits 10 s for and never resends a failed one by itself, but it lists every failure on the
 * App's page. So the insert is awaited and its failure is a 503: a lost record is then visible on GitHub's side too.
 * A redelivery carries the same `X-GitHub-Delivery`, so it raises `receipts` and adds no row.
 *
 *   202 taken · 204 signed, and not a write request · 400 unreadable · 401 not signed by GitHub · 404 / 405 no such
 *   door · 413 over the size cap · 503 not configured, or the record could not be stored
 *
 * ⛔ Nothing is logged. An error is answered by its class alone: its message could quote the payload.
 */

import { SERVICE_EVENT_TYPE } from '../fleet-write/service-route.mjs';
import { isRelayDispatch, recordOf, signatureHolds } from './record.mjs';
import { STAMP } from './stamp.mjs';
import { WRITER_NAME, contentOf, writes } from './writer.mjs';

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

const toWriter = (env, door, body) => env.WRITER.get(env.WRITER.idFromName(WRITER_NAME)).fetch(`https://writer${door}`, { method: 'POST', body: JSON.stringify(body) });

/** The bytes GitHub, or the deploy, signed; or the answer that refuses them. */
async function signedBody(request, env) {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return answer(413, 'too large');
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return answer(413, 'too large');
  if (!(await signatureHolds({ secret: env.OS_FLEET_WEBHOOK_SECRET, body, signature: request.headers.get('x-hub-signature-256') }))) return answer(401, 'signature refused');
  return body;
}

async function drain(request, env) {
  if (!env.OS_FLEET_WEBHOOK_SECRET) return answer(503, 'not configured');
  const body = await signedBody(request, env);
  if (body instanceof Response) return body;
  if (!writes(env)) return Response.json({ idle: true });
  return toWriter(env, '/drain', JSON.parse(new TextDecoder().decode(body)));
}

async function receive(request, env, nowMs) {
  if (!env.OS_FLEET_WEBHOOK_SECRET || !env.DB) return answer(503, 'not configured');
  const body = await signedBody(request, env);
  if (body instanceof Response) return body;

  const deliveryId = request.headers.get('x-github-delivery') ?? '';
  if (!DELIVERY_ID_SHAPE.test(deliveryId)) return answer(400, 'no delivery id');
  let delivery;
  try {
    delivery = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return answer(400, 'not JSON');
  }
  const event = request.headers.get('x-github-event');
  const forService = isRelayDispatch(event, delivery, SERVICE_EVENT_TYPE);
  if (!forService && !isRelayDispatch(event, delivery)) return answer(204);

  const record = recordOf({ deliveryId, delivery, receivedAtMs: nowMs, sourceCommit: STAMP.commit });
  const origin = new URL(request.url).origin;
  if (forService) {
    if (!writes(env)) return answer(202, 'not writing');
    // Without a readable request id there is no name to answer under, and nothing is written.
    if (record.request_id === null) return answer(202, 'refused');
    const taken = await toWriter(env, '/write', { requestId: record.request_id, sender: record.sender, payload: delivery.client_payload, origin });
    return taken.ok ? answer(202, 'taken') : answer(503, 'not stored');
  }
  try {
    await env.DB.prepare(INSERT_SQL).bind(...insertValues(record)).run();
  } catch {
    return answer(503, 'not stored');
  }
  // The count alone: a relay request may carry a security report, and the writer has no use for its text. One the relay
  // will refuse or let lapse creates nothing.
  if (writes(env)) await toWriter(env, '/relay', { content: record.answer === 'accepted' ? contentOf(delivery.client_payload) : 0, origin }).catch(() => {});
  return answer(202, 'recorded');
}

export async function handle(request, env, { now = Date.now } = {}) {
  const nowMs = now();
  const { pathname } = new URL(request.url);
  if (pathname === '/version') {
    return request.method === 'GET' ? Response.json({ service: 'fleet-write-service', mode: writes(env) ? env.FLEET_WRITE_SERVICE_MODE : 'record-only', deploy: env.FLEET_WRITE_SERVICE_DEPLOY ?? null, ...STAMP }) : answer(405, 'GET only');
  }
  if (pathname !== '/webhook' && pathname !== '/drain') return answer(404, 'no such door');
  if (request.method !== 'POST') return answer(405, 'POST only');
  try {
    return pathname === '/drain' ? await drain(request, env) : await receive(request, env, nowMs);
  } catch {
    return answer(503, 'failed');
  }
}
