/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which door a `type: 'api'` click goes through (objectstack#27611, step 3 of
 * the ruling on objectstack#27506: people and agents use one system).
 * Module-internal: the two api handlers — `useConsoleActionRuntime`'s and
 * `RecordDetailView`'s — call it, and nothing outside this package can import
 * it (it is not re-exported from `utils/index` or the package entry).
 *
 * ## Two doors, chosen by a lookup, not a guess
 *
 * - **the action door**, `POST /api/v1/actions/:object/:action` — for a click
 *   whose object and `name` resolve to a DECLARED `type: 'api'` action whose
 *   `target` is a path on this origin ({@link findDeclaredApiAction}). The
 *   server resolves the declaration by name and runs every gate it carries —
 *   the sign-in floor, its `requiredPermissions` (ADR-0066 D4), its activation
 *   switch (ADR-0126 §8: a switched-off action answers `409 ACTION_DISABLED`
 *   and its target is never called), its param contract and a caller-scoped
 *   load of the subject row — then forwards the request to `target` in-process
 *   with the caller's credentials. The server assembles the target's body from
 *   the declaration (`recordIdParam` / `recordIdField` from the subject row,
 *   `bodyShape.wrap`, the `outputs.*` fold, `organizationId` for an
 *   `/api/v1/auth/` target, `bodyExtra`, `method`, the target's
 *   placeholders), by the rules the direct fetch applies. So the click sends
 *   only what the browser alone holds: the subject row's id, the params bag,
 *   its `{{page.<var>}}` tokens already resolved, and the viewer's time zone
 *   (`browserTimeZone`, which fills the target's `${ctx.browserTimeZone}`,
 *   objectstack#41301).
 * - **the target itself**, fetched by the browser — for every other api click.
 *   An off-origin `target` is never governed by this server (its doors refuse
 *   it), and a click that names no declared action — an inline page
 *   `action:button` whose `name` is optional — has no gate to apply. That is
 *   not a fallback for a door that failed: for those clicks the target IS the
 *   door.
 *
 * ⚠️ **What the lookup cannot see, said rather than assumed.** It reads the
 * object metadata the host already holds, as the flow launch's lookup does
 * (`utils/flowLaunch`): an object's own `actions[]`, which includes every
 * `defineAction({ objectName })` declared beside it. An object-LESS declared
 * action (`/actions/global/:action`) and a standalone authored action row no
 * object embeds are absent from it, so such a click keeps the direct fetch it
 * always made.
 *
 * ## Who owns which half of the exchange
 *
 * The `/actions` REQUEST belongs to `@object-ui/core`'s dispatcher —
 * `createServerActionHandler` owns name-only identity (ADR-0110 D1), the
 * `{ recordId, params }` body and the `_rowRecord` strip, and app-shell names
 * that route nowhere else (`actions-envelope.ratchet.test.ts`). Its ANSWER is
 * the forwarded target's, so it is read by the host's api rules — the
 * entitlement dialog, `apiActionFailureMessage` and `refreshAfter` — and the
 * raw answer is handed back here for that. A 2xx is read once, here, for both
 * hosts ({@link readApiActionDoorSuccess}).
 *
 * ## A file answer is saved, not read (objectstack#38894, ruling A)
 *
 * The door relays a target's `2xx` non-JSON answer that carries
 * `Content-Disposition: attachment` byte for byte (a print route's PDF, an
 * export), and refuses every other non-JSON `2xx` as its own `502`; a JSON
 * answer stays JSON whatever its disposition. So a door answer that is a
 * non-JSON attachment is saved as a download
 * ({@link saveAttachmentAnswer}) and reads as a success with no data; the
 * direct fetch saves a target's own attachment answer the same way.
 */

import { createServerActionHandler, interpretActionResponse, readBrowserTimeZone } from '@object-ui/core';
import type { ActionDef, ActionResult, ServerActionFetch } from '@object-ui/core';
import {
  changesOrganizationDetails,
  movesActiveOrganization,
  notifyActiveOrganizationMayHaveMoved,
  notifyOrganizationDetailsMayHaveChanged,
} from '@object-ui/auth';

/**
 * `true` for a `target` the action door forwards to: a path on this origin.
 * The server's own predicate, restated so the two answer alike: `//host` is
 * protocol-relative (another origin), and `/\host` is the same thing spelled
 * for browsers that read a backslash as a slash.
 */
export function isSameOriginApiTarget(target: unknown): target is string {
  if (typeof target !== 'string' || target.length < 2 || !target.startsWith('/')) return false;
  const second = target.charAt(1);
  return second !== '/' && second !== '\\';
}

/** The keys of a declared action the lookup reads. */
interface DeclaredActionShape {
  name?: unknown;
  type?: unknown;
  target?: unknown;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Is `clicked` the target `declared` produces? The runner substitutes every
 * `${param.*}` / `${ctx.*}` token before a registered api handler sees the
 * target (`ActionRunner.interpolateTarget`), each value percent-encoded, so a
 * substituted token spans no `/`, `?` or `#`. `{field}` row placeholders reach
 * the handler unsubstituted and compare as written.
 */
function declaredTargetMatches(declared: string, clicked: string): boolean {
  if (declared === clicked) return true;
  if (!declared.includes('${')) return false;
  const pattern = declared.split(/\$\{[^}]*\}/).map(escapeRegExp).join('[^/?#]*');
  return new RegExp(`^${pattern}$`).test(clicked);
}

/**
 * The declared same-origin api action a click names, or `undefined` when it
 * names none.
 *
 * A match needs all five: the object is in `objects`, it declares an action of
 * this `name`, that action's `type` is `'api'`, its `target` is a path on this
 * origin, and the click's target is the one that declaration produces. A
 * same-named action of another type, or one aimed elsewhere, is not the
 * click's declaration — sending the click to it would run something the click
 * did not ask for.
 */
export function findDeclaredApiAction(
  objects: readonly unknown[] | undefined,
  objectName: string | undefined,
  actionName: string | undefined,
  clickedTarget: string,
): (DeclaredActionShape & { name: string; target: string }) | undefined {
  if (!objectName || !actionName || !Array.isArray(objects)) return undefined;
  const objectDef = objects.find(
    (o) => (o as { name?: unknown } | null | undefined)?.name === objectName,
  ) as { actions?: unknown } | undefined;
  const actions: unknown[] = Array.isArray(objectDef?.actions) ? objectDef.actions : [];
  const declared = actions.find(
    (a) => (a as DeclaredActionShape | null | undefined)?.name === actionName,
  ) as DeclaredActionShape | undefined;
  if (!declared || declared.type !== 'api' || !isSameOriginApiTarget(declared.target)) return undefined;
  if (!declaredTargetMatches(declared.target, clickedTarget)) return undefined;
  return declared as DeclaredActionShape & { name: string; target: string };
}

export interface ApiActionDoorInput {
  /** The host's authenticated transport. */
  fetch: ServerActionFetch;
  baseUrl: string;
  /** The clicked action; its `name` is the declaration's. */
  action: ActionDef;
  /** The object the declaration belongs to. */
  objectName: string;
  /**
   * The SUBJECT ROW's id, resolved by the host. The door loads the row by it
   * and reads `recordIdField` and the target's `{field}` placeholders off that
   * row, so this is the row's `id`, never the `recordIdField` value.
   */
  recordId: unknown;
  /** The params bag, `_rowRecord` stripped and `{{page.<var>}}` tokens resolved. */
  params: Record<string, unknown>;
}

/** The file a door or target answer was saved as. */
export interface SavedAttachment {
  filename: string;
  size: number;
}

/** The door's answer, raw, or the dispatcher's own result when none arrived. */
export type ApiActionDoorExchange =
  | { answered: true; res: { ok: boolean; status: number }; json: unknown; download?: SavedAttachment }
  | { answered: false; result: ActionResult };

/**
 * The slice of an answer the attachment reader uses: a WHATWG `Response`.
 * Both members are optional so a transport stand-in that has neither reads
 * as a JSON answer, as before.
 */
interface AttachmentReadable {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  blob?: () => Promise<Blob>;
}

/** `true` when a `Content-Type` value names JSON: `application/json` or a `+json` type (RFC 6839). */
function isJsonMediaType(type: string | null): boolean {
  if (typeof type !== 'string') return false;
  const media = type.split(';', 1)[0].trim().toLowerCase();
  return media === 'application/json' || media.endsWith('+json');
}

/**
 * `true` for a file to save: a `2xx` answer with a body (not `204` / `205`)
 * whose `Content-Disposition` type is `attachment` (RFC 6266: the token
 * before the first `;`, case-insensitive) and whose `Content-Type` is not
 * JSON. A JSON answer is read as data whatever its disposition (the data
 * export's `format=json` answers JSON as `attachment`), exactly as the
 * action door reads it.
 */
export function isAttachmentAnswer(res: AttachmentReadable): boolean {
  if (!res.ok || res.status === 204 || res.status === 205) return false;
  if (typeof res.headers?.get !== 'function' || typeof res.blob !== 'function') return false;
  const disposition = res.headers.get('content-disposition');
  if (typeof disposition !== 'string' || disposition.split(';', 1)[0].trim().toLowerCase() !== 'attachment') return false;
  return !isJsonMediaType(res.headers.get('content-type'));
}

/**
 * `true` for the door's `2xx` answer that is a relayed file: an attachment,
 * or, when the browser cannot read `Content-Disposition` (a cross-origin
 * console whose server does not expose it), a body whose `Content-Type` is not
 * JSON — the door answers nothing else that way.
 */
function isDoorFileAnswer(res: AttachmentReadable): boolean {
  if (isAttachmentAnswer(res)) return true;
  if (!res.ok || res.status === 204 || res.status === 205) return false;
  if (typeof res.headers?.get !== 'function' || typeof res.blob !== 'function') return false;
  const type = res.headers.get('content-type');
  if (typeof type !== 'string' || type.trim() === '') return false;
  return !isJsonMediaType(type);
}

const FALLBACK_FILENAME = 'download';

/**
 * How long a saved file's object URL lives after the click. Some engines
 * (older Safari and Firefox) lose a blob download whose URL is revoked on the
 * same tick, so it is revoked well after the browser has taken the file.
 */
export const OBJECT_URL_REVOKE_DELAY_MS = 10_000;

/** A filename safe to hand the browser: no path separator, no control character. */
function safeFilename(name: string): string {
  const cleaned = Array.from(name.replace(/[\\/]/g, '_'))
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code > 0x1f && code !== 0x7f;
    })
    .join('')
    .trim();
  return cleaned === '' ? FALLBACK_FILENAME : cleaned;
}

/**
 * The parameters of a `Content-Disposition` value (RFC 6266 section 4.1), by
 * lower-cased name, read left to right: each is `name=value`, where the value
 * is a token or a quoted string (RFC 9110 section 5.6.4, a backslash escaping
 * the next character). A `;` or a `name=` inside a quoted string is part of
 * that string, never a parameter of its own. A parameter named twice keeps its
 * first value; a piece with no `=` is skipped.
 */
function dispositionParameters(disposition: string): Map<string, string> {
  const params = new Map<string, string>();
  const length = disposition.length;
  // The disposition type is a token: it holds no quote, so its end is the first `;`.
  let i = disposition.indexOf(';');
  if (i < 0) return params;
  while (i < length) {
    // At a `;` (or past the end): step over it and the whitespace after it.
    i++;
    while (i < length && /\s/.test(disposition[i])) i++;
    let nameEnd = i;
    while (nameEnd < length && disposition[nameEnd] !== '=' && disposition[nameEnd] !== ';') nameEnd++;
    const name = disposition.slice(i, nameEnd).trim().toLowerCase();
    i = nameEnd;
    if (i >= length || disposition[i] === ';') continue;
    i++; // the `=`
    while (i < length && /\s/.test(disposition[i])) i++;
    let value: string;
    if (disposition[i] === '"') {
      value = '';
      i++;
      while (i < length && disposition[i] !== '"') {
        if (disposition[i] === '\\' && i + 1 < length) i++;
        value += disposition[i];
        i++;
      }
      i++; // the closing quote
      // Anything between the closing quote and the next `;` is not part of the value.
      while (i < length && disposition[i] !== ';') i++;
    } else {
      let end = i;
      while (end < length && disposition[end] !== ';') end++;
      value = disposition.slice(i, end).trim();
      i = end;
    }
    if (name !== '' && !params.has(name)) params.set(name, value);
  }
  return params;
}

/**
 * The filename a `Content-Disposition` value names: its RFC 5987
 * `filename*` (`charset'language'percent-encoded`, UTF-8 decoded), else its
 * plain `filename` (quoted or a token), else `download`. The value is read as
 * RFC 6266 parameters ({@link dispositionParameters}), so a quoted `filename`
 * that itself holds `; filename*=` names its own text and never a second
 * parameter.
 */
export function attachmentFilename(disposition: string | null | undefined): string {
  if (typeof disposition !== 'string') return FALLBACK_FILENAME;
  const params = dispositionParameters(disposition);
  const extended = params.get('filename*');
  if (extended !== undefined) {
    const parts = extended.trim().split("'");
    if (parts.length === 3) {
      try {
        const decoded = decodeURIComponent(parts[2]);
        if (decoded.trim() !== '') return safeFilename(decoded);
      } catch {
        // A malformed escape: fall back to the plain parameter.
      }
    }
  }
  const plain = params.get('filename');
  if (plain !== undefined && plain.trim() !== '') return safeFilename(plain);
  return FALLBACK_FILENAME;
}

/**
 * Save an attachment answer as a download: its body as a `Blob`, an object
 * URL for it, an anchor whose `download` names the file
 * ({@link attachmentFilename}), clicked, then the URL revoked.
 */
export async function saveAttachmentAnswer(res: AttachmentReadable): Promise<SavedAttachment> {
  const blob = await res.blob!();
  const filename = attachmentFilename(res.headers?.get('content-disposition'));
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Well after the click has handed the URL to the download, never before it.
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
  }
  return { filename, size: blob.size };
}

/**
 * Whether the action may have renamed an organization through a route of the
 * deployment's own (objectstack#43980): it ran on an organization record, it
 * declares `refreshAfter: true`, which says that it changed that record, and
 * its target is outside `/api/v1/auth/`. An auth endpoint is judged by its path
 * alone, so an invitation sent from the same record costs no extra read.
 */
function rewritesOrganizationRecord(input: ApiActionDoorInput, target: string, method: string): boolean {
  return input.objectName === 'sys_organization'
    && input.recordId != null
    && input.action.refreshAfter === true
    && method.toUpperCase() !== 'GET'
    && !target.startsWith('/api/v1/auth/');
}

/** Send a declared same-origin api click through the action door. */
export async function sendApiActionThroughDoor(input: ApiActionDoorInput): Promise<ApiActionDoorExchange> {
  let answered: { res: { ok: boolean; status: number }; json: unknown; download?: SavedAttachment } | undefined;
  const keepAnswer: ServerActionFetch = async (url, init) => {
    const res: AttachmentReadable & { json(): Promise<unknown> } = await input.fetch(url, init);
    // A relayed file is saved and reads as a success with no data: its body
    // is bytes, never handed to the JSON reader.
    if (isDoorFileAnswer(res)) {
      const download = await saveAttachmentAnswer(res);
      answered = { res: { ok: res.ok, status: res.status }, json: null, download };
      return { ok: res.ok, status: res.status, json: async () => null };
    }
    const json = await res.json().catch(() => null);
    answered = { res: { ok: res.ok, status: res.status }, json };
    return { ok: res.ok, status: res.status, json: async () => json };
  };
  const dispatch = createServerActionHandler({
    fetch: keepAnswer,
    baseUrl: input.baseUrl,
    // The host already resolved the subject row; the dispatcher must not
    // re-derive it from a grid selection.
    resolveRecordId: () => ({ recordId: input.recordId }),
    // objectstack#41301 — the door rebuilds the target from the declaration,
    // so a `${ctx.browserTimeZone}` hole in it is filled there, from this body
    // member: the browser is the zone's only holder.
    browserTimeZone: readBrowserTimeZone,
  });
  const result = await dispatch({ ...input.action, objectName: input.objectName, params: input.params });
  // objectstack#41383 — the browser's only request here is `/actions/...`, so
  // the data lane's URL-keyed organization hint never sees the better-auth
  // call the door forwards to. A successful door call whose declared target
  // (the host's lookup proved the click's target is the one the declaration
  // produces) is an active-organization moving endpoint raises the same hint,
  // forwarded with the same method the server uses (`method`, default `POST`).
  // The hint is never the verdict: `AuthProvider` reads the session and adopts
  // what the server now names.
  // objectstack#43980 — a target that changes an organization's name, slug or
  // logo raises its own hint, on which the provider reads the list alone.
  if (answered?.res.ok) {
    const target = String(input.action.target ?? '');
    const method = input.action.method ?? 'POST';
    if (movesActiveOrganization(target, method)) notifyActiveOrganizationMayHaveMoved();
    else if (changesOrganizationDetails(target, method) || rewritesOrganizationRecord(input, target, method)) {
      notifyOrganizationDetailsMayHaveChanged();
    }
  }
  return answered ? { answered: true, ...answered } : { answered: false, result };
}

/**
 * Read the door's 2xx answer. The door answers the target's payload as its own
 * `data`, already unwrapped from the target's `{ success, data }`, so `data`
 * here is what the direct fetch hands back for a target that answers bare (a
 * stock better-auth body): a `resultDialog` path such as `client_secret` reads
 * alike on both roads. A target's HTTP 200 rejection rides inside that `data`,
 * and the `/actions` envelope rule reads it.
 */
export function readApiActionDoorSuccess(
  answer: { res: { ok: boolean; status: number }; json: unknown },
  label: string,
): { ok: true; data: unknown } | { ok: false; error: string } {
  // objectstack#38894 — a saved file is the success, with no data to read.
  if ((answer as { download?: SavedAttachment }).download && answer.res.ok) return { ok: true, data: undefined };
  const outcome = interpretActionResponse(answer.res, answer.json, label);
  return outcome.ok ? { ok: true, data: outcome.envelope } : { ok: false, error: outcome.error ?? `${label} failed` };
}
