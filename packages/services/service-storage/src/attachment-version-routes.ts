// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The version doors of one attachment:
 *
 *  - `GET /api/v1/attachments/:id/versions` lists its versions, newest first;
 *  - `POST /api/v1/attachments/:id/versions/:number/restore` makes an old one
 *    the current version again.
 *
 * They read the request and answer it. Who may, what the versions are and what
 * is written is `ICallerAttachmentVersionService` on the `file-attachments`
 * service. The bytes of an old version are served by the ordinary file doors,
 * by the `fileId` the list answers.
 *
 * The caller, the held sign-in, and an id the caller cannot read are answered
 * as the rename door answers them. Neither door takes a query parameter. The
 * restore's body is optional and carries `note` and `expectedFileId` only; any
 * other key is refused, never ignored.
 */

import type { IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { sendError, sendOk } from '@objectstack/types';
import { admitAttachmentRequest, answerThrown } from './attachment-door-request.js';
import type { ICallerAttachmentVersionService, RestoreAttachmentVersionInput } from './attachment-version-history.js';
import { MAX_VERSION_NOTE_LENGTH } from './attachment-new-version.js';

export const ATTACHMENT_VERSIONS_ROUTE = '/api/v1/attachments/:id/versions';
export const ATTACHMENT_RESTORE_ROUTE = '/api/v1/attachments/:id/versions/:number/restore';

/** What the version doors are composed over, read when a request arrives. */
export interface AttachmentVersionRoutesDeps {
  resolveCaller(req: IHttpRequest): Promise<ExecutionContext | undefined>;
  /** The `file-attachments` service; `undefined` when none is registered. */
  getVersions(): ICallerAttachmentVersionService | undefined;
}

export function registerAttachmentVersionRoutes(http: IHttpServer, deps: AttachmentVersionRoutesDeps): void {
  http.get(ATTACHMENT_VERSIONS_ROUTE, (req, res) => handleListVersions(req, res, deps));
  http.post(ATTACHMENT_RESTORE_ROUTE, (req, res) => handleRestoreVersion(req, res, deps));
}

function versionsOrAnswer(res: IHttpResponse, deps: AttachmentVersionRoutesDeps): ICallerAttachmentVersionService | null {
  const versions = deps.getVersions();
  if (versions) return versions;
  sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Attachment versions are not available right now: no file-attachments service is registered.');
  return null;
}

async function handleListVersions(req: IHttpRequest, res: IHttpResponse, deps: AttachmentVersionRoutesDeps): Promise<void> {
  const where = { method: 'GET', path: ATTACHMENT_VERSIONS_ROUTE };
  const admitted = await admitAttachmentRequest(req, res, deps, {
    ...where,
    act: 'Listing the versions of an attachment',
    send: 'Name the attachment by its id in the path.',
  });
  if (!admitted) return;
  const service = versionsOrAnswer(res, deps);
  if (!service) return;
  try {
    const versions = await service.listAttachmentVersionsAs(admitted.id, admitted.context);
    sendOk(res, { attachmentId: admitted.id, versions });
  } catch (err) {
    answerThrown(res, err, 'The versions of this attachment could not be read because of an error on the server.', where);
  }
}

/** The body's two optional keys, or the sentence that refuses it. */
function readRestoreBody(body: unknown): Pick<RestoreAttachmentVersionInput, 'note' | 'expectedFileId'> | { refusal: string } {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) {
    return { refusal: 'Restoring a version takes a JSON object with "note" and "expectedFileId", both optional, or no body.' };
  }
  const { note, expectedFileId, ...rest } = body as Record<string, unknown>;
  const unknown = Object.keys(rest);
  if (unknown.length > 0) {
    return {
      refusal: `Restoring a version takes "note" and "expectedFileId" only, and this body also carries ${unknown.map((k) => `"${k}"`).join(', ')}.`,
    };
  }
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_VERSION_NOTE_LENGTH)) {
    return { refusal: `"note" is text of at most ${MAX_VERSION_NOTE_LENGTH} characters.` };
  }
  if (expectedFileId !== undefined && (typeof expectedFileId !== 'string' || expectedFileId === '')) {
    return { refusal: '"expectedFileId" is the id of the file you last saw as the current version.' };
  }
  return {
    ...(note !== undefined && note.trim() !== '' ? { note } : {}),
    ...(expectedFileId !== undefined ? { expectedFileId } : {}),
  };
}

async function handleRestoreVersion(req: IHttpRequest, res: IHttpResponse, deps: AttachmentVersionRoutesDeps): Promise<void> {
  const where = { method: 'POST', path: ATTACHMENT_RESTORE_ROUTE };
  const admitted = await admitAttachmentRequest(req, res, deps, {
    ...where,
    act: 'Restoring a version of an attachment',
    send: 'Name the attachment and the version in the path.',
  });
  if (!admitted) return;
  const number = String(req.params?.number ?? '');
  if (!/^[1-9]\d{0,8}$/.test(number)) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Name the version to restore by its number in the path, as in /versions/2/restore.');
    return;
  }
  // Read outside any catch: a transport that refuses the body has answered.
  const parsed = readRestoreBody(req.body);
  if ('refusal' in parsed) {
    sendError(res, 400, 'VALIDATION_ERROR', parsed.refusal);
    return;
  }
  const service = versionsOrAnswer(res, deps);
  if (!service) return;
  try {
    sendOk(res, await service.restoreAttachmentVersionAs({ attachmentId: admitted.id, versionNumber: Number(number), ...parsed }, admitted.context));
  } catch (err) {
    answerThrown(res, err, 'The version could not be restored because of an error on the server.', where);
  }
}
