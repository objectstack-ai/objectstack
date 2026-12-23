// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { declaredNotReady, sendError } from '@objectstack/types';
import { mapDataError, nestedRefusalEnvelope } from './error-response.js';

/**
 * Answer a caught "environment is still starting" throw, for a route family
 * whose catch builds its own terminal instead of asking `handleRouteError`.
 *
 * Those terminals answer `500 <FAMILY>_FAILED`, which tells the caller the
 * request broke when it was never run. This asks the `/data` door's own
 * classification and writes it in the declared nested envelope, `Retry-After`
 * included. Returns `true` when it answered; every other throw is left to the
 * family's own arms, unchanged.
 */
export function answerNotReady(res: any, error: unknown): boolean {
    if (!declaredNotReady(error)) return false;
    const nested = nestedRefusalEnvelope(mapDataError(error));
    sendError(res, nested.status, nested.code, nested.message, nested.extra);
    return true;
}
