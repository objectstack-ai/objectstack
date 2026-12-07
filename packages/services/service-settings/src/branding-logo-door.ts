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
 *    `/api/v1/storage/files/ID` exactly, and the person who saved the setting
 *    uploaded it: the image's bytes, read server-side
 *    through the storage service's standalone-image reader
 *    (`@objectstack/service-storage` `standalone-image-read.ts`), which serves
 *    only a committed, record-free PNG, JPEG, WebP or SVG of at most 1 MB whose
 *    content is the type its name says. The file id comes from the saved
 *    setting alone, never from the request, so no other file is reachable here,
 *    and a replaced logo stops being served on the next request.
 *  - an absolute `http(s)` URL: a `302` to it. The door never fetches it.
 *  - nothing set, any other value, or a file the reader refuses: `404`.
 *
 * The door serves a stored file only when the person who saved the setting
 * uploaded it. That is judged here, on every read, from the stored setting
 * row's writer and organization ({@link SavedBrandingLogo}) and the file's
 * uploader and organization, not taken from the save: a row written without
 * the save's check, a value from an `OS_*` override or a declared default (no
 * row, so no writer), a file another person uploaded, or a file of an
 * organization other than the row's all answer the `404` an unset logo does,
 * with one warning per value. The door ({@link judgeSavedLogo}) and its
 * address service ({@link createBrandingLogoAddressService}) apply the same
 * rule ({@link uploaderSavedIt}) to the same file row, so the address is never
 * handed out for a value the door refuses by its row. The address service
 * reads the row alone and no byte, because runtime config asks it on every
 * console load; the bytes' checks (the sniffed type, the size read) are the
 * door's, on each fetch.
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
  /** The image's bytes, judged by its `sys_file` row and by the bytes. The door reads here. */
  read(fileId: string): Promise<
    | { ok: true; image: { contentType: string; bytes: Uint8Array; organizationId: string | null; ownerId: string | null } }
    | { ok: false; refusal: string }
  >;
  /** The same row rule as `read`, with no byte read. The address service reads here. */
  inspect(fileId: string): Promise<
    | { ok: true; file: { organizationId: string | null; ownerId: string | null } }
    | { ok: false; refusal: string }
  >;
}

/**
 * The saved `branding.logo_url` and the stored setting row that holds it.
 *
 * `savedBy` is the row's writer (`updated_by`) and `organizationId` its
 * organization. Both are `null` when no stored row answers the value (an
 * `OS_*` override in force, or a declared default), and `savedBy` is `null`
 * for a row that names no writer.
 */
export interface SavedBrandingLogo {
  value: string;
  savedBy: string | null;
  organizationId: string | null;
}

/** The address the anonymous readers are handed, registered by the settings plugin. */
export interface BrandingLogoAddressService {
  /**
   * The door's absolute address for `logoUrl` at `origin`; `undefined` when
   * the value is not a stored logo (it is served as saved); `null` when it is
   * a stored logo the door does not serve (no logo is handed out).
   */
  publicAddress(logoUrl: string, origin: string): Promise<string | null | undefined>;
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

/** What the door answers for a saved logo. */
export type SavedLogoVerdict =
  | { kind: 'none' }
  | { kind: 'external'; url: string }
  | { kind: 'image'; image: { contentType: string; bytes: Uint8Array } }
  | { kind: 'withheld'; warning: string };

/**
 * The rule the door and the address service share: the person who saved the
 * setting uploaded the file, and the file's organization does not differ from
 * the setting row's. A value no stored row holds has no such person.
 */
export function uploaderSavedIt(
  saved: SavedBrandingLogo,
  file: { ownerId: string | null; organizationId: string | null },
): boolean {
  const uploaderSaved = saved.savedBy !== null && file.ownerId !== null && file.ownerId === saved.savedBy;
  const orgDiffers = saved.organizationId !== null && file.organizationId !== null && file.organizationId !== saved.organizationId;
  return uploaderSaved && !orgDiffers;
}

/**
 * The door's judgment of a saved logo. A stored file is served only when its
 * row and bytes pass the storage reader and {@link uploaderSavedIt} holds.
 */
export async function judgeSavedLogo(
  saved: SavedBrandingLogo | undefined,
  reader: BrandingLogoImageReader | undefined,
): Promise<SavedLogoVerdict> {
  if (saved === undefined || saved.value === '') return { kind: 'none' };
  const fileId = storedLogoFileId(saved.value);
  if (fileId === undefined) {
    const url = externalLogoUrl(saved.value);
    return url === undefined ? { kind: 'none' } : { kind: 'external', url };
  }
  if (!reader) {
    return { kind: 'withheld', warning: 'Branding logo door: the saved logo is an uploaded file, but this deployment has no '
      + 'storage service to read it from, so the sign-in page shows no logo. Mount the storage service, '
      + 'or set the logo to an image address.' };
  }
  const read = await reader.read(fileId);
  if (!read.ok) {
    return { kind: 'withheld', warning: `Branding logo door: the saved logo file is not served (${read.refusal}), so the sign-in `
      + 'page shows no logo. Upload a PNG, JPG, WebP or SVG image of at most 1 MB on the Branding page.' };
  }
  // The logo door serves a stored file only when the person who saved the
  // setting uploaded it: a value no stored row holds has no such person.
  if (!uploaderSavedIt(saved, read.image)) {
    return { kind: 'withheld', warning: 'Branding logo door: the saved logo file is not served, because it was not '
      + 'uploaded by the person who saved the setting in the same organization, so the sign-in page shows no logo. '
      + 'Upload the logo on the Branding page and save it there.' };
  }
  return { kind: 'image', image: { contentType: read.image.contentType, bytes: read.image.bytes } };
}

/**
 * The address service the settings plugin registers: the door's address for
 * a stored logo whose file row the storage reader admits and whose uploader
 * saved the setting ({@link uploaderSavedIt}), `null` otherwise. It reads the
 * file's row and no byte; the door judges the bytes when the address is
 * fetched.
 */
export function createBrandingLogoAddressService(
  sources: Pick<BrandingLogoDoorOptions, 'readLogo' | 'reader'>,
): BrandingLogoAddressService {
  return {
    async publicAddress(logoUrl, origin) {
      const fileId = storedLogoFileId(logoUrl);
      if (fileId === undefined) return undefined;
      const saved = await sources.readLogo();
      if (saved === undefined || saved.value !== logoUrl.trim()) return null;
      const reader = sources.reader();
      if (!reader) return null;
      const row = await reader.inspect(fileId);
      if (!row.ok || !uploaderSavedIt(saved, row.file)) return null;
      return brandingLogoPublicAddress(logoUrl, origin) ?? null;
    },
  };
}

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
  /** The saved `branding.logo_url`, trimmed, with its row; `undefined` when nobody set one or the namespace is not offered. */
  readLogo(): Promise<SavedBrandingLogo | undefined>;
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

      const saved = await opts.readLogo();
      const verdict = await judgeSavedLogo(saved, opts.reader());
      if (verdict.kind === 'external') {
        // A client redirect: the browser fetches the URL, this server never does.
        res.status(302);
        res.header('Location', verdict.url);
        res.header('Cache-Control', `public, max-age=${BRANDING_LOGO_MAX_AGE_SECONDS}`);
        res.send('');
        return;
      }
      if (verdict.kind !== 'image') {
        if (verdict.kind === 'withheld' && saved) warnOnce(saved.value, verdict.warning);
        notFound(res);
        return;
      }
      const image = verdict.image;

      res.status(200);
      res.header('Content-Type', image.contentType);
      res.header('Content-Length', String(image.bytes.byteLength));
      res.header('Content-Security-Policy', BRANDING_LOGO_CSP);
      res.header('X-Content-Type-Options', 'nosniff');
      res.header('Cache-Control', `public, max-age=${BRANDING_LOGO_MAX_AGE_SECONDS}`);
      res.header('Content-Disposition', 'inline');
      res.send(image.bytes);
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
