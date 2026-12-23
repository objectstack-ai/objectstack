// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Clone to customize" for a permission set — the call to the server's clone
 * door (objectui#7611, PR-4). The dialog that asks for the copy's new machine
 * name and label is `PermissionSetCloneDialog.tsx`.
 *
 * ## The door
 *
 * `POST /api/v1/security/permission-sets/:name/clone`, body `{ name, label, description?, package? }`
 * (objectstack#22881, ADR-0126 §7.1). The server reads the source set from the
 * security catalog, copies its WHOLE definition under the new name, drops the
 * keys it declares (the provenance envelope, `packageId`, `managedBy`,
 * `protection`, `adminScope`, `isDefault`), and saves the copy in the package
 * it decides (ADR-0146 D6, "new similar"): a set a read-only package X ships
 * lands in X's paired `<X>.custom`, a set in a writable package in that
 * package; an environment-authored set or a set a kernel package ships has no
 * package to land in and is refused (below). It answers
 * `{ permissionSet, package, notice }`: the saved copy, the package it landed
 * in, and a sentence saying where it went and what was not copied.
 *
 * Where the copy LANDS is the server's to default: the body's optional
 * `package` key is sent only when the administrator chose one (below), and
 * where the copy landed is read back off the answer, never derived here from
 * the source's package.
 *
 * ## No package to land in (objectstack#38174, ADR-0070 D1)
 *
 * A copy is a new item, and a new item is saved into a writable package. A
 * source with nowhere for its copy to land (a loose set, or a kernel set with
 * no paired customization package) is refused `422 WRITABLE_PACKAGE_REQUIRED`,
 * nothing saved. That refusal rejects as a {@link PermissionSetLandingRequired};
 * the dialog shows the server's sentence with one button per package the
 * administrator can write, and the clone is sent again with the chosen one as
 * the body's `package`. ⛔ Nothing is chosen for the administrator, and no
 * exemption lets the copy land loose.
 *
 * ## Which source (objectstack#32537, ADR-0150 D3/D5)
 *
 * `?package=PKG` names the SOURCE's package, for a name more than one package
 * holds (`permission-set-holder.ts` says when a page names one). Without it the
 * door refuses such a name `409 RESOURCE_CONFLICT`, naming every holder; that
 * refusal rejects as a {@link PermissionSetHolderConflict}, which the dialog
 * shows as a pick, and the clone is sent again with the chosen package. A name
 * one package holds is cloned by the name alone, as before.
 *
 * So this module sends a name and a label (the seat's ruling on objectui#7611,
 * 6097763840: "objectui calling it with a name and a label"), and the landing
 * `package` only when the administrator picked one after the refusal above.
 * ⛔ No facet is read or sent from here: which keys ride onto a copy is the
 * server's one declaration, and a client list of them would be a second home
 * for a security policy. ⛔ No `sys_permission_set` row is read either — the
 * door reads the catalog, so a set with no row clones like any other.
 *
 * The door is server-only (there is no client SDK method for it), so it is
 * called the way this package calls its sibling server-only doors
 * (`catalog-activation.ts`, Setup's packaged-automation clone): `fetch` against
 * {@link apiBase}, the ADR-0112 envelope read by `actionErrorDetail`.
 *
 * ## Refusals reach the admin verbatim
 *
 * `400` (a malformed name, the name rule), `401`, `403` (no `manage_metadata`),
 * `404` (no such source), `409` (the name is taken — the message explains why
 * and suggests a free one), `501` and `503`: every one is the server's own
 * sentence, shown in the dialog as sent. The fallback string is used only when
 * the answer carried no message at all. The findings a refused publish names
 * (`error.details.issues`) ride on the rejection as `issues`, as the metadata
 * client's own error carries them, so a dialog can tell one rule's refusal
 * from another without reading the sentence (objectstack#42658).
 */

import { actionErrorDetail } from '@object-ui/core';
import { apiBase } from '../../utils/apiBase.js';
import { envelopeData, envelopeRefused } from '../setup/packagedFlows.js';
import { t, tFormat } from './i18n.js';
import { holderCandidatesOf, packageQuery, PermissionSetHolderConflict } from './permission-set-holder.js';
import { createAuthenticatedFetch } from '@object-ui/auth';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/** What a clone that the server accepted reports back. */
export interface PermissionSetCloned {
  /** The copy's machine name, as the server saved it. */
  name: string;
  /**
   * The package the server saved the copy in: its id, `null` when the answer
   * says environment-wide, and `undefined` when the answer carries no
   * `package` at all (a server older than the "new similar" door). Read as
   * sent; a caller that opens the copy opens it only where this names.
   */
  package?: string | null;
  /** The server's sentence on what was not copied; empty when it sent none. */
  notice: string;
  /**
   * objectstack#29727 — the code the server names {@link notice}'s sentence
   * by (`data.noticeCode`, one per landing), as sent; absent when it sent
   * none. {@link permissionSetCloneNoticeText} reads it.
   */
  noticeCode?: string;
}

/**
 * objectstack#29727 — the clone notice in the console's language. The door
 * names its sentence by a code, one per landing (the server's
 * `PERMISSION_SET_CLONE_NOTICE_CODES`), and the package that sentence names is
 * the answer's `package`. A known code reads the console's own sentence; a
 * code this console does not know, an answer with none, or a package-landing
 * code whose answer names no package shows the server's `notice` as sent —
 * the wire text stays the one source for a sentence this console has no copy
 * of. Same pattern as `CloudConnectionPanel`'s `translateFailureCode`: the
 * keys are string literals so `check:i18n-keys` resolves them.
 */
export function permissionSetCloneNoticeText(
  cloned: Pick<PermissionSetCloned, 'notice' | 'noticeCode' | 'package'>,
  locale?: string,
): string {
  const pkg = typeof cloned.package === 'string' && cloned.package !== '' ? cloned.package : null;
  switch (cloned.noticeCode) {
    case 'PERMISSION_SET_CLONE_ENVIRONMENT_WIDE':
      return t('perm.clone.notice.environmentWide', locale);
    case 'PERMISSION_SET_CLONE_IN_PACKAGE':
      return pkg === null ? cloned.notice : tFormat('perm.clone.notice.inPackage', locale, { package: pkg });
    case 'PERMISSION_SET_CLONE_IN_CREATED_PACKAGE':
      return pkg === null ? cloned.notice : tFormat('perm.clone.notice.inCreatedPackage', locale, { package: pkg });
    default:
      return cloned.notice;
  }
}

/**
 * objectstack#38174 — the door refused the copy because it has no package to
 * land in (`422 WRITABLE_PACKAGE_REQUIRED`): the server's sentence, for the
 * dialog to show beside a pick of the packages the administrator can write.
 */
export class PermissionSetLandingRequired extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionSetLandingRequired';
  }
}

/** The envelope's code, whichever body shape the server sent. */
function refusalCode(json: unknown): unknown {
  const body = json as { code?: unknown; error?: unknown } | null;
  const error = body?.error as { code?: unknown } | null | undefined;
  return error && typeof error === 'object' ? error.code : body?.code;
}

/** The refusal's findings (`error.details.issues`), or `undefined` when it names none. */
function refusalIssues(json: unknown): unknown[] | undefined {
  const issues = (json as { error?: { details?: { issues?: unknown } | null } | null } | null)?.error?.details?.issues;
  return Array.isArray(issues) ? issues : undefined;
}

/**
 * Clone `source` through the door — `sourcePackage`'s set of that name when
 * one is given. Resolves to the saved copy's name (empty when the answer names
 * none), the package it landed in, and the server's notice. A refusal rejects
 * with the server's own message, and its findings as `issues` when it names
 * any; `fallback` words one only when the answer has
 * none. A refusal naming the name's holders rejects as a
 * {@link PermissionSetHolderConflict}; a copy with no package to land in
 * rejects as a {@link PermissionSetLandingRequired}. `landingPackage`, when
 * given, is sent as the body's `package`: the package the copy is saved in.
 */
export async function clonePermissionSet(
  source: string,
  target: { name: string; label: string; description?: string },
  fallback: (status: number) => string,
  sourcePackage?: string,
  landingPackage?: string,
): Promise<PermissionSetCloned> {
  const url = `${apiBase()}/security/permission-sets/${encodeURIComponent(source)}/clone${packageQuery(sourcePackage)}`;
  const res = await authFetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    // ⛔ Only keys the clone body declares (`name`, `label`, `description`,
    // `package`); the door refuses any other by name. `description` is the
    // administrator's own words for the copy (objectstack#41215): sent when
    // given, so a copy never keeps the source's English sentence by default.
    body: JSON.stringify({
      name: target.name,
      label: target.label,
      ...(target.description !== undefined ? { description: target.description } : {}),
      ...(landingPackage !== undefined && landingPackage !== '' ? { package: landingPackage } : {}),
    }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || envelopeRefused(json)) {
    const message = actionErrorDetail(json, fallback(res.status));
    const candidates = res.status === 409 ? holderCandidatesOf(json) : null;
    if (candidates) throw new PermissionSetHolderConflict(message, candidates);
    if (res.status === 422 && refusalCode(json) === 'WRITABLE_PACKAGE_REQUIRED') {
      throw new PermissionSetLandingRequired(message);
    }
    const issues = refusalIssues(json);
    throw issues ? Object.assign(new Error(message), { issues }) : new Error(message);
  }
  const data = envelopeData(json);
  const created = (data.permissionSet as { name?: unknown } | null | undefined)?.name;
  const landed = data.package;
  return {
    name: typeof created === 'string' ? created : '',
    package: typeof landed === 'string' && landed !== '' ? landed : landed === null ? null : undefined,
    notice: typeof data.notice === 'string' ? data.notice : '',
    ...(typeof data.noticeCode === 'string' && data.noticeCode !== '' ? { noticeCode: data.noticeCode } : {}),
  };
}
