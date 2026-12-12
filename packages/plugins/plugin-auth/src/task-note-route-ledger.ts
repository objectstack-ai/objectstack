// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Task and note route ledger — the audited disposition of every HTTP route
 * `registerTaskNoteRoutes` (`task-note-routes.ts`) mounts.
 *
 * WHY THIS EXISTS. `AuthPlugin` registers the owner's delete doors straight on
 * `IHttpServer`, so neither the dispatcher ledger nor the REST ledger sees
 * their routes, the shape of the personal-view ledger beside it.
 * `task-note-route-ledger.conformance.test.ts` fails when the registrar mounts
 * a route with no row here, and when a row names a route it no longer mounts.
 *
 * A GAP, NOT SDK SURFACE YET. The consumer is the Console's delete control on
 * a task or note, which does not call these doors yet, and
 * `@objectstack/client` has no method for them, so both rows are an
 * acknowledged `gap`.
 *
 * Package-internal and import-free, as the personal-view ledger is.
 */

/** Disposition of a single route. Same vocabulary as the REST ledger. */
export type TaskNoteRouteDisposition = 'sdk' | 'gap' | 'server-only' | 'public' | 'mismatch';

export interface TaskNoteRouteLedgerEntry {
  /** `VERB /api/v1/...` — the full wire path. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  disposition: TaskNoteRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

export const TASK_NOTE_ROUTE_LEDGER: readonly TaskNoteRouteLedgerEntry[] = [
  { route: 'DELETE /api/v1/work/tasks/:id', family: 'work', disposition: 'gap',
    note: "remove the caller's own sys_task row, needing no object delete grant; the Console's task delete control is the consumer and the SDK has no method yet" },
  { route: 'DELETE /api/v1/work/notes/:id', family: 'work', disposition: 'gap',
    note: "remove the caller's own sys_note row, needing no object delete grant; the Console's note delete control is the consumer and the SDK has no method yet" },
];
