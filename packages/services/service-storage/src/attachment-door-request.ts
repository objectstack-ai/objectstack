// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ErrorCode } from '@objectstack/spec/api';
import {
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
  evaluateAuthGate,
  isApiKeyLifecycleRefusalError,
  isAuthzStoreUnavailableError,
  shouldDenyAnonymous,
} from '@objectstack/core';
import type { IHttpRequest, IHttpResponse } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { resolveThrownHttpError, sendError, sendServerFault } from '@objectstack/types';

/** An admitted request on one of the attachment's own doors. */
export interface AdmittedAttachmentRequest {
  context: ExecutionContext;
  id: string;
}

/**
 * What the rename door and the version doors ask before anything of their own:
 * the caller, by the removal door's own resolution, no query parameter, and an
 * id in the path. Answers the request and returns `null` when it refuses.
 * `act` names the door in its sentences ("Renaming an attachment").
 */
export async function admitAttachmentRequest(
  req: IHttpRequest,
  res: IHttpResponse,
  deps: { resolveCaller(req: IHttpRequest): Promise<ExecutionContext | undefined> },
  door: { method: string; path: string; act: string; send: string },
): Promise<AdmittedAttachmentRequest | null> {
  const where = { method: door.method, path: door.path };
  let context: ExecutionContext | undefined;
  try {
    context = await deps.resolveCaller(req);
  } catch (err) {
    if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
      sendError(res, err.status, err.code, err.message);
      return null;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The caller of this request could not be resolved.', err, where);
    return null;
  }

  if (!context || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
    sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
    return null;
  }

  const authGate = evaluateAuthGate(context, '');
  if (authGate) {
    sendError(res, 403, authGate.code as ErrorCode, authGate.message);
    return null;
  }

  const query = Object.keys(req.query ?? {});
  if (query.length > 0) {
    sendError(
      res,
      400,
      'VALIDATION_ERROR',
      `${door.act} takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. ${door.send}`,
    );
    return null;
  }
  const id = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
  if (id === '') {
    sendError(res, 400, 'VALIDATION_ERROR', `${door.act}: name the attachment by its id in the path.`);
    return null;
  }
  return { context, id };
}

/** Answer what a door's verb threw: a refusal with its code and status, anything else as a fault in the door's own `sentence`. */
export function answerThrown(
  res: IHttpResponse,
  err: unknown,
  sentence: string,
  where: { method: string; path: string },
): void {
  const thrown = resolveThrownHttpError(err, 500);
  if (thrown.status < 500) {
    sendError(res, thrown.status, thrown.code, thrown.message);
    return;
  }
  sendServerFault(res, thrown.status, thrown.code, sentence, err, where);
}
