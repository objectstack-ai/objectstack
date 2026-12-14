// Stub for @objectstack/runtime - resolved via vitest alias
//
// [#10835] Every method here must exist on the REAL `HttpDispatcher`
// (`packages/runtime/src/http-dispatcher.ts`). A stub method the subject does
// not have can never diverge from it — it is green by construction — and it
// reads to the next author grepping the name as evidence the runtime still has
// the method. `handleGraphQL` sat here for exactly that reason after `/graphql`
// was removed (#2462 follow-on) and was the last non-CHANGELOG hit for the name
// in `packages/**`. Declaring MORE than this adapter calls is fine (it calls
// only `getDiscoveryInfo`, `handleAuth` and `dispatch`); declaring something the
// dispatcher does not implement is not.
import { vi, type Mock } from 'vitest';

export class HttpDispatcher {
  getDiscoveryInfo: Mock = vi.fn().mockReturnValue({ version: '1.0', routes: {} });
  handleAuth: Mock = vi.fn().mockResolvedValue({ handled: true, response: { status: 200, body: { ok: true } } });
  handleMetadata: Mock = vi.fn().mockResolvedValue({ handled: true, response: { status: 200, body: { objects: [] } } });
  handleData: Mock = vi.fn().mockResolvedValue({ handled: true, response: { status: 200, body: { records: [] } } });

  constructor(_kernel: any) {}
}

export type ObjectKernel = any;
export type HttpDispatcherResult = any;

/**
 * The inbound limiter is runtime code this suite stubs away: a test here that
 * passes `rateLimit` reaches this and fails loudly. The rule's rows run against
 * the real runtime in `packages/qa/http-conformance`
 * (`hono-inbound-rate-limit.conformance.test.ts`).
 */
export function createKernelInboundRateLimitMiddleware(): never {
  throw new Error('createKernelInboundRateLimitMiddleware is stubbed in this suite; see packages/qa/http-conformance.');
}
export type InboundRateLimitBudget = any;
export type RateLimitLogger = any;
export type ClientAddressTrust = any;
export function readTrustProxy(): never {
  throw new Error('readTrustProxy is stubbed in this suite; see packages/qa/http-conformance.');
}
