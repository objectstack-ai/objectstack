// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a resume carries of the person whose request sent it, beside who the
 * run goes on as: the session that admitted them (`admitted-session.ts`,
 * `@objectstack/core`) and the language they read (`ResumeSignal.locale`). The
 * steps the resume runs answer them, so a refusal one of them meets is in their
 * language, not in that of the person who started the flow.
 *
 * Both are the request's own and are never journalled: a continuation the
 * platform replays later answers nobody, and the run then renders in its own
 * language. So does a batch woken by a record delete or by the settling of a
 * stopped approval: neither act reads the answer, and neither comes through
 * here. A context that names no language (the clock's, an action link's)
 * adds none.
 */

import { carryAdmittedSession } from '@objectstack/core';

/** `signal` as `context`'s request sends it. */
export function sentBy<S extends object>(context: unknown, signal: S): S & { locale?: string } {
  const carried = carryAdmittedSession(context, signal);
  const locale = (context as { locale?: unknown } | null | undefined)?.locale;
  return typeof locale === 'string' && locale.trim() !== '' ? { ...carried, locale } : carried;
}
