// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash } from 'node:crypto';
import type { IHttpRequest, IHttpResponse, IHttpServer, RouteHandler } from '@objectstack/spec/contracts';
import { sendError, sendServerFault } from '@objectstack/types';
import type { SettingsWritePredicate, SettingsWriteRefusal } from './settings-service.types.js';

/**
 * The branding logo door — `GET /api/v1/branding/logo`, the one anonymous read
 * of an uploaded logo (the maintainer's ruling D on the logo-upload card).
 *
 * The sign-in page, the loading screen and a link preview's `og:image` show
 * the logo before anyone signs in. An uploaded file is stored `acl: 'private'`
 * and the storage download doors refuse it to an anonymous caller, which stays
 * so: no upload is made publicly readable. This door serves the bytes of the
 * file the saved `branding.logo_url` names, and of no other file.
 *
 * ## What it answers
 *
 *  - `branding.logo_url` is this deployment's storage file,
 *    `/api/v1/storage/files/ID` exactly: the image's bytes, read server-side
 *    through the storage service's standalone-image reader
 *    (`@objectstack/service-storage` `standalone-image-read.ts`), which serves
 *    only a committed, record-free PNG, JPEG, WebP or SVG of at most 1 MB whose
 *    content is the type its name says. The file id comes from the saved
 *    setting alone, never from the request, so no other file is reachable here,
 *    and a replaced logo stops being served on the next request.
 *  - an absolute `http(s)` URL: a `302` to it. The door never fetches it.
 *  - nothing set, any other value, or a file the reader refuses: `404`.
 *
 * Every image answer carries `Content-Security-Policy` with `sandbox` and no
 * script source, `X-Content-Type-Options: nosniff`, the content type sniffed
 * from the bytes, and a short public cache lifetime.
 *
 * Its closed query set is {@link BRANDING_LOGO_QUERY_PARAMS}: `v`, the cache
 * key the anonymous readers are handed ({@link brandingLogoPublicAddress}),
 * which names nothing and changes nothing in the answer.
 */

/** The door's path. Fixed: it is the address handed to every anonymous reader. */
export const BRANDING_LOGO_DOOR_PATH = '/api/v1/branding/logo';

/** The door's closed query-parameter set. */
export const BRANDING_LOGO_QUERY_PARAMS: readonly string[] = Object.freeze(['v']);

/** The service the settings plugin registers {@link BrandingLogoAddressService} under. */
export const BRANDING_LOGO_ADDRESS_SERVICE = 'settings.branding-logo-door';

/**
 * The storage reader's service name, `STANDALONE_IMAGE_SERVICE` in
 * `@objectstack/service-storage`, which this package does not depend on.
 */
export const STANDALONE_IMAGE_SERVICE_NAME = 'storage.standalone-image';

/** How long a browser or proxy may reuse an answer, in seconds. */
export const BRANDING_LOGO_MAX_AGE_SECONDS = 60;

/** The policy every image answer carries: nothing runs, nothing loads. */
export const BRANDING_LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** A stored logo: this deployment's storage file path, exactly. */
const STORED_LOGO_PATH = /^\/api\/v1\/storage\/files\/([A-Za-z0-9_-]{1,128})$/;

/** The slice of the storage reader this door uses, declared structurally. */
export interface BrandingLogoImageReader {
  read(fileId: string): Promise<
    | { ok: true; image: { contentType: string; bytes: Uint8Array; organizationId: string | null; ownerId: string | null } }
    | { ok: false; refusal: string }
  >;
}

/** The address the anonymous readers are handed, registered by the settings plugin. */
export interface BrandingLogoAddressService {
  /** The door's absolute address for `logoUrl` at `origin`, or `undefined` when the value is not a stored logo. */
  publicAddress(logoUrl: string, origin: string): string | undefined;
}

/** The `sys_file` id a logo value names, when it is this deployment's storage file. */
export function storedLogoFileId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return STORED_LOGO_PATH.exec(value.trim())?.[1];
}

/**
 * The door's absolute address for a stored logo at `origin`, with a cache key
 * that changes when the logo does; `undefined` for any other value.
 */
export function brandingLogoPublicAddress(logoUrl: string, origin: string): string | undefined {
  if (storedLogoFileId(logoUrl) === undefined) return undefined;
  const key = createHash('sha256').update(logoUrl.trim()).digest('hex').slice(0, 12);
  return `${origin.replace(/\/+$/, '')}${BRANDING_LOGO_DOOR_PATH}?v=${key}`;
}

/** The address service the settings plugin registers. */
export const brandingLogoAddressService: BrandingLogoAddressService = {
  publicAddress: brandingLogoPublicAddress,
};

/** An absolute `http(s)` URL, or `undefined`. */
function externalLogoUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export interface BrandingLogoDoorOptions {
  /** The saved `branding.logo_url`, trimmed; `undefined` when nobody set one or the namespace is not offered. */
  readLogoUrl(): Promise<string | undefined>;
  /** The storage reader, read per request; `undefined` when the kernel has none. */
  reader(): BrandingLogoImageReader | undefined;
  logger?: { warn?(message: string): void };
}

const NO_LOGO_MESSAGE = 'No logo is served here.';

/**
 * Mount the door on `http`. It is anonymous by design and is NOT a member of
 * the settings family door (`registerSettingsRoutes`), whose floor refuses an
 * anonymous caller.
 */
export function registerBrandingLogoDoor(http: IHttpServer, opts: BrandingLogoDoorOptions): void {
  // One warning per refused value, not one per page load.
  let warnedFor: string | undefined;
  const warnOnce = (value: string, message: string): void => {
    if (warnedFor === value) return;
    warnedFor = value;
    opts.logger?.warn?.(message);
  };

  const notFound = (res: IHttpResponse): void => {
    res.header('Cache-Control', 'no-store');
    sendError(res, 404, 'RESOURCE_NOT_FOUND', NO_LOGO_MESSAGE);
  };

  http.get(BRANDING_LOGO_DOOR_PATH, (async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const permitted = new Set(BRANDING_LOGO_QUERY_PARAMS);
      const unknown = Object.keys(req.query ?? {}).filter((k) => !permitted.has(k)).sort();
      if (unknown.length > 0) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          `Unknown query parameter${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `'${k}'`).join(', ')}. ` +
            `This route accepts only: ${BRANDING_LOGO_QUERY_PARAMS.map((k) => `'${k}'`).join(', ')}.`,
        );
        return;
      }

      const value = await opts.readLogoUrl();
      if (value === undefined || value === '') {
        notFound(res);
        return;
      }

      const fileId = storedLogoFileId(value);
      if (fileId === undefined) {
        const external = externalLogoUrl(value);
        if (external === undefined) {
          notFound(res);
          return;
        }
        // A client redirect: the browser fetches the URL, this server never does.
        res.status(302);
        res.header('Location', external);
        res.header('Cache-Control', `public, max-age=${BRANDING_LOGO_MAX_AGE_SECONDS}`);
        res.send('');
        return;
      }

      const reader = opts.reader();
      if (!reader) {
        warnOnce(value, 'Branding logo door: the saved logo is an uploaded file, but this deployment has no '
          + 'storage service to read it from, so the sign-in page shows no logo. Mount the storage service, '
          + 'or set the logo to an image address.');
        notFound(res);
        return;
      }
      const read = await reader.read(fileId);
      if (!read.ok) {
        warnOnce(value, `Branding logo door: the saved logo file is not served (${read.refusal}), so the sign-in `
          + 'page shows no logo. Upload a PNG, JPG, WebP or SVG image of at most 1 MB on the Branding page.');
        notFound(res);
        return;
      }

      res.status(200);
      res.header('Content-Type', read.image.contentType);
      res.header('Content-Length', String(read.image.bytes.byteLength));
      res.header('Content-Security-Policy', BRANDING_LOGO_CSP);
      res.header('X-Content-Type-Options', 'nosniff');
      res.header('Cache-Control', `public, max-age=${BRANDING_LOGO_MAX_AGE_SECONDS}`);
      res.header('Content-Disposition', 'inline');
      res.send(read.image.bytes);
    } catch (err) {
      sendServerFault(res, 500, 'INTERNAL', 'Failed to read the branding logo', err);
    }
  }) satisfies RouteHandler);
}

/** The refusals the write predicate gives a stored logo the door would not serve. */
const LOGO_WRITE_REFUSALS: Readonly<Record<string, string>> = {
  not_found: 'That uploaded file was not found. Upload the logo again.',
  not_committed: 'That upload did not finish. Upload the logo again.',
  record_owned: 'That file belongs to a record, so it cannot be the logo. Upload the logo image itself.',
  too_large: 'The logo must be at most 1 MB.',
  not_an_image: 'The logo must be a PNG, JPG, WebP or SVG image, and its content must match its file type.',
  not_yours: 'Upload the logo yourself on this page, then save.',
  no_storage: 'This deployment has no file storage to serve an uploaded logo from. Enter the address of an image instead.',
};

function logoRefusal(reason: string): SettingsWriteRefusal {
  return {
    message: LOGO_WRITE_REFUSALS[reason] ?? LOGO_WRITE_REFUSALS.not_an_image,
    constraint: { reason },
  };
}

/**
 * The write predicate on `branding.logo_url`: a stored logo is saved only when
 * the door would serve it, it is in the organization the setting is written
 * to, and the person saving uploaded it: a stored-file logo is saved only by
 * the person who uploaded it, so a write with no acting person (`ctx.userId`
 * unset) never saves one. A value that is not a stored logo, an external
 * `http(s)` URL among them, is left to the key's own `url` grammar.
 */
export function brandingLogoWritePredicate(reader: () => BrandingLogoImageReader | undefined): SettingsWritePredicate {
  return async ({ next, ctx, organizationId }) => {
    const fileId = storedLogoFileId(next);
    if (fileId === undefined) return undefined;
    const r = reader();
    if (!r) return logoRefusal('no_storage');
    const read = await r.read(fileId);
    if (!read.ok) return logoRefusal(read.refusal);
    const fileOrg = read.image.organizationId;
    // Another organization's file reads as one that does not exist.
    if (organizationId && fileOrg && fileOrg !== organizationId) return logoRefusal('not_found');
    // A stored-file logo is saved only by the person who uploaded it: a write
    // with no acting person cannot be that person.
    if (!ctx.userId) return logoRefusal('not_yours');
    if (ctx.userId && read.image.ownerId !== ctx.userId) return logoRefusal('not_yours');
    return undefined;
  };
}
