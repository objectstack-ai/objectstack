// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Studio email-template pane's client of the server render door,
 * `POST /api/v1/email/render` (objectstack#39571, ruling B on #39412:
 * 「真实渲染加示例值预览」).
 *
 * The pane renders nothing itself. The door renders the SAVED template with
 * the send's own resolver and renderer against the sample values the
 * administrator types, and answers the subject and bodies a send would
 * produce, or the refusal a send would raise. This module builds the request
 * and reads the answer; it holds no copy of the hole rules beyond finding the
 * names to offer as sample inputs, and those are found with the one mail hole
 * grammar (`@objectstack/formula`'s `mailHolePattern` / `parseMailHole`), the
 * grammar the renderer itself reads.
 *
 * Three edge cases the pane decides (pins on objectstack#39571):
 *
 *  - N1: a locale tag `Intl` refuses makes the door answer 500 on a template
 *    with a format hole, so such a tag is never sent ({@link acceptedLocaleTag}).
 *  - N2 / N3: a `draft` answer with no `publishVerdict` (no by-name draft read
 *    on the host, or the draft was published or discarded during the preview)
 *    is UNVERIFIED, never clean, and the pane offers a refresh
 *    ({@link verdictStateOf}).
 *  - A refused render carries no version and no verdict: the refusal is shown
 *    as the door worded it, and nothing else is claimed about the draft.
 */

import { mailHolePattern, parseMailHole } from '@objectstack/formula';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { apiBase } from '../../../utils/apiBase.js';
import { holderPackageOf } from '../permission-set-holder.js';

/** The template faces the renderer substitutes holes in. */
export interface EmailTemplateFaces {
  subject?: unknown;
  bodyHtml?: unknown;
  bodyText?: unknown;
  variables?: unknown;
}

/**
 * The names the pane offers sample inputs for, sorted: every hole path in the
 * three faces (and the path a `currency:@path` argument reads), found with the
 * renderer's own grammar, then each declared variable no hole path already
 * covers (a declared `user` is covered by a `{{user.name}}` hole). Text the
 * grammar does not read as a hole (`${name}`, `{{ not a path }}`) offers no input,
 * because the renderer leaves it as written.
 */
export function sampleVariableNames(faces: EmailTemplateFaces): string[] {
  const holes = new Set<string>();
  for (const face of [faces.subject, faces.bodyHtml, faces.bodyText]) {
    if (typeof face !== 'string' || face === '') continue;
    for (const match of face.matchAll(mailHolePattern())) {
      const parsed = parseMailHole(match[2], match[0]);
      if (!parsed) continue;
      holes.add(parsed.path);
      if (parsed.codePath) holes.add(parsed.codePath);
    }
  }
  const names = new Set(holes);
  if (Array.isArray(faces.variables)) {
    for (const variable of faces.variables) {
      const name = (variable as { name?: unknown } | null)?.name;
      if (typeof name !== 'string' || name === '') continue;
      const covered = [...holes].some((path) => path === name || path.startsWith(`${name}.`));
      if (!covered) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * The door's `data`: each typed sample value at its dotted path. A blank input
 * is left out, so a required variable with no sample is refused exactly as a
 * send without it would be (`MISSING_VARIABLES`). A path that would descend
 * through a value already typed for a shorter path is left out too.
 */
export function sampleData(scope: Readonly<Record<string, string>>): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const path of Object.keys(scope).sort()) {
    const value = scope[path];
    if (value === undefined || value === '') continue;
    const parts = path.split('.');
    let node: Record<string, unknown> = data;
    let blocked = false;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      if (next === undefined) {
        const child: Record<string, unknown> = {};
        node[part] = child;
        node = child;
      } else if (next !== null && typeof next === 'object') {
        node = next as Record<string, unknown>;
      } else {
        blocked = true;
        break;
      }
    }
    const leaf = parts[parts.length - 1];
    if (!blocked && node[leaf] === undefined) node[leaf] = value;
  }
  return data;
}

/**
 * Pin N1: true when `Intl` accepts `tag` as a language tag. The door hands the
 * locale to `Intl` when it formats a hole, and a tag `Intl` refuses (`zh_CN`)
 * answers 500, not a refusal; the pane therefore never sends one.
 */
export function acceptedLocaleTag(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/**
 * The package whose template the pane asks for: the one the page is open on
 * (Studio's area host), else the one the draft is served under (`_packageId`).
 * Two packages may hold one template name (ADR-0150 D3), and the door refuses
 * a name two hold unless it is told which. `undefined` for an item of no
 * package, and where the page knows none.
 */
export function previewPackageOf(draft: Readonly<Record<string, unknown>>, openPackageId: string | null | undefined): string | undefined {
  const served = draft._packageId;
  if (typeof served === 'string' && served !== '' && holderPackageOf(served) === null) return undefined;
  return holderPackageOf(openPackageId) ?? holderPackageOf(served) ?? undefined;
}

/** One entry of a publish verdict (`MetadataValidationResult`). */
export interface PublishVerdictIssue {
  path?: string;
  message: string;
}

/** The publish verdict the door answers beside a draft rendering. */
export interface PublishVerdict {
  valid: boolean;
  errors?: PublishVerdictIssue[];
  warnings?: PublishVerdictIssue[];
}

/** What the door answered, as the pane reads it. */
export type EmailRenderOutcome =
  | {
      kind: 'rendered';
      subject: string;
      html: string;
      text: string;
      version: 'draft' | 'published';
      locale: string;
      publishVerdict?: PublishVerdict;
    }
  /** The door's refusal (a send would raise the same), worded by the server. */
  | { kind: 'refused'; status: number; code?: string; message: string }
  /** No answer the pane can read: a server fault, the network, an unreadable body. */
  | { kind: 'failed' };

/** What the pane asks the door for. */
export interface EmailRenderRequest {
  template: string;
  data: Record<string, unknown>;
  /** The template's locale member; absent when the template declares none. */
  locale?: string;
  /** The package holding the template ({@link previewPackageOf}); absent when none does. */
  packageId?: string;
}

/**
 * `POST {apiBase}/email/render` for the saved template, its pending draft
 * included (`previewDrafts`: the door answers the published rendering when the
 * caller is not admitted to drafts, and says so in `version`).
 */
export async function renderEmailTemplate(request: EmailRenderRequest, signal?: AbortSignal): Promise<EmailRenderOutcome> {
  let res: Response;
  try {
    res = await createAuthenticatedFetch()(`${apiBase()}/email/render`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template: request.template,
        data: request.data,
        ...(request.locale !== undefined ? { locale: request.locale } : {}),
        ...(request.packageId !== undefined ? { package: request.packageId } : {}),
        previewDrafts: true,
      }),
      signal,
    });
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'AbortError') throw error;
    return { kind: 'failed' };
  }
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    return { kind: 'failed' };
  }
  const body = (payload ?? {}) as { success?: unknown; data?: Record<string, unknown>; error?: { code?: unknown; message?: unknown } };
  if (res.ok) {
    const data = body.data;
    const version = data?.version;
    if (body.success !== true || !data || (version !== 'draft' && version !== 'published')) return { kind: 'failed' };
    return {
      kind: 'rendered',
      subject: typeof data.subject === 'string' ? data.subject : '',
      html: typeof data.html === 'string' ? data.html : '',
      text: typeof data.text === 'string' ? data.text : '',
      version,
      locale: typeof data.locale === 'string' ? data.locale : '',
      ...(isVerdict(data.publishVerdict) ? { publishVerdict: data.publishVerdict } : {}),
    };
  }
  const message = typeof body.error?.message === 'string' ? body.error.message : '';
  // A server fault is no verdict about the template: offer a refresh instead.
  // 501 is the door saying what this deployment lacks, which is worth reading.
  if (message === '' || (res.status >= 500 && res.status !== 501)) return { kind: 'failed' };
  return {
    kind: 'refused',
    status: res.status,
    ...(typeof body.error?.code === 'string' ? { code: body.error.code } : {}),
    message,
  };
}

function isVerdict(value: unknown): value is PublishVerdict {
  return !!value && typeof value === 'object' && typeof (value as { valid?: unknown }).valid === 'boolean';
}

/**
 * What the pane may say about the draft it shows:
 *  - `none` — the published template was rendered; there is no draft to judge;
 *  - `clean` — the publish of this draft would pass (a verdict with `valid: true`);
 *  - `refused` — the publish of this draft would be refused, and why;
 *  - `unverified` — a draft was rendered and no verdict came with it (pins N2,
 *    N3). Never read as clean: a clean draft carries a verdict.
 */
export function verdictStateOf(outcome: Extract<EmailRenderOutcome, { kind: 'rendered' }>): 'none' | 'clean' | 'refused' | 'unverified' {
  if (outcome.version !== 'draft') return 'none';
  if (!outcome.publishVerdict) return 'unverified';
  return outcome.publishVerdict.valid ? 'clean' : 'refused';
}
