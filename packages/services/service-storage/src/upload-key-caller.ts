// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  extractApiKey,
  resolveRequestExecutionContext,
  type RequestAuthService,
  type TenancyServiceResolver,
} from '@objectstack/core';
import type { IHttpRequest } from '@objectstack/spec/contracts';
import type { StorageUploadSession } from './storage-routes.js';

/**
 * Package-internal: the caller an API key names on the upload doors, or `null`
 * when the request carries no key or the key admits nobody.
 *
 * Bound by `composeStorageRoutes` alone and a parameter of
 * `registerStorageFamily` rather than a `StorageRoutesOptions` key, like the
 * other storage gates, so no exported declaration moves.
 *
 * It throws what the shared key admission throws, branded: a key its own
 * lifecycle refuses (`ApiKeyLifecycleRefusalError`) and an authorization-store
 * outage (`AuthzStoreUnavailableError`). The door relays both.
 */
export type StorageUploadKeyCaller = (req: IHttpRequest) => Promise<StorageUploadSession | null>;

/** What the reader is composed over. */
export interface UploadKeyCallerSources {
  /** The data engine the key, its owner and the owner's membership are read through. */
  engine: unknown;
  authService: RequestAuthService;
  /** How the door reaches the `tenancy` service, for the posture-conditional key refusals. */
  tenancy: TenancyServiceResolver | undefined;
  headersOf(req: IHttpRequest): Headers | null;
  peerAddressOf(req: IHttpRequest): string | undefined;
}

/**
 * Who an API key uploads as: its owner, in the key's organization.
 *
 * The answer is the one request-to-context composition's, with the parameters
 * that decide admission as the download authorizer passes them
 * (`buildFileReadAuthorizer`; only the user and the organization are read here,
 * so no session bearer and no credential kind are asked for), so a key is admitted or
 * refused here exactly as it is on a download and on the data API: revoked,
 * expired and idle keys, a banned or absent owner, an ended membership and a
 * key the tenancy posture refuses. The upload doors then treat the owner as
 * they treat that person's own session.
 *
 * Asked only for a request whose session names nobody, so a signed-in request
 * keeps the identity it always had here whatever key it also carries. The doors
 * that serve a signed-in person alone (an upload link, the watermarked copy) do
 * not ask it.
 */
export function createUploadKeyCaller(sources: UploadKeyCallerSources): StorageUploadKeyCaller {
  return async (req) => {
    const headers = sources.headersOf(req);
    if (!headers || !extractApiKey(headers)) return null;
    const context = await resolveRequestExecutionContext({
      headers,
      ql: sources.engine,
      authService: sources.authService,
      tenancy: sources.tenancy,
      anonymous: 'fail-closed',
      // The family's door has already asked the ADR-0069 gate on this request.
      authGate: 'resolved',
      credentials: 'api-key-and-session',
      sessionApi: 'optional',
      session: 'request',
      localization: 'withhold',
      requestLocale: undefined,
      accessToken: 'withhold',
      oauth: undefined,
      onAdmission: undefined,
      // The transport's own peer address, for the `credential_use` row an
      // admitted API key writes; the auth service applies the trust rule.
      transport: { remoteAddress: sources.peerAddressOf(req) },
    });
    if (!context?.userId) return null;
    return { userId: context.userId, organizationId: context.tenantId || undefined };
  };
}
