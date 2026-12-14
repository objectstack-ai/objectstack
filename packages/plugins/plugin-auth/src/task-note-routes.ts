// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  registerOwnRowDeleteRoute,
  removeOwnRow,
  type OwnRowDeleteDoor,
  type OwnRowDeleteEngine,
  type OwnRowDeleteRoutesDeps,
} from '@objectstack/core';
import type { IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/**
 * [#40893 — the maintainer's 2026-12-11 「能」, narrowing ruling 7131539862
 * for delete by owner] The owner's delete doors for the platform's built-in
 * tasks and notes (`@objectstack/platform-objects` `work/`):
 *
 *   DELETE /api/v1/work/tasks/:id   removes ONE `sys_task` row, the caller's own
 *   DELETE /api/v1/work/notes/:id   removes ONE `sys_note` row, the caller's own
 *
 * Both are `@objectstack/core`'s own-row delete door
 * (`own-row-delete-routes.ts`), which holds the order of its refusals, the
 * system removal attributed to the caller, and every answer; this file
 * supplies each object's part, as `personal-view-routes.ts` does.
 *
 *  - **Why a door, and not a delete bit.** `member_default` opens both objects
 *    to every member (read, create, edit; ruling 7131539862) and carries no
 *    delete bit: it is bound to the `everyone` anchor, where delete is
 *    forbidden (ADR-0090 D5), and the D5 note of ruling 6879388034 says a
 *    member withdrawing a row they own is served by an own-row delete door.
 *    So no set gains `allowDelete`, and the generic data door's `DELETE`
 *    keeps refusing a member as it did.
 *  - **What the read as the caller runs** (the door's step 5): the object
 *    grant and each object's private sharing. The creator and a task's
 *    assignee read the row; anyone else answers as an unknown id (`404`).
 *  - **The owner column** (step 6): `owner_id`, the creator unless the record
 *    was transferred. A row the caller reads and does not own (a task's
 *    assignee, a reader through any share) is refused loudly (`403`) and stays.
 *  - **Permanent.** The removal is the engine's ordinary delete of a platform
 *    object, which never enters the recycle bin (`recycleBinTakesObject`); the
 *    console's delete confirmation says a platform record's delete cannot be
 *    undone.
 *  - **The routes and their ledger rows** (`task-note-route-ledger.ts`), and
 *    the transport-neutral member for a kernel with no `http.server`
 *    (`task-note-door-member.ts`).
 */

/** The route the task door is mounted at. */
export const TASK_REMOVE_ROUTE = '/api/v1/work/tasks/:id';
/** The route the note door is mounted at. */
export const NOTE_REMOVE_ROUTE = '/api/v1/work/notes/:id';

/**
 * Step 7, the doors' own refusal: an agent principal (an OAuth-delegated
 * agent, an AI service account) never deletes through these doors, whoever
 * it acts for. The doors exist for a person withdrawing their own row; the
 * agent ceiling keeps the destructive class off every agent (ADR-0151 D3), and
 * a door whose authorization is structural must not hand it back.
 */
async function refuseAgentRemoval(_row: Record<string, unknown>, _engine: OwnRowDeleteEngine, context: ExecutionContext): Promise<void> {
  if (context.principalKind !== 'agent') return;
  const err = new Error(
    'An AI agent cannot delete a task or note through this door: only the person who owns it deletes it, themselves. The record is unchanged.',
  ) as Error & { code?: string; status?: number };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  throw err;
}

/** The task's part of the shared own-row delete door. */
export const TASK_DOOR: OwnRowDeleteDoor = {
  route: TASK_REMOVE_ROUTE,
  object: 'sys_task',
  ownerField: 'owner_id',
  words: { noun: 'task', shortNoun: 'task', owner: 'member' },
  refuseRemoval: refuseAgentRemoval,
};

/** The note's part of the shared own-row delete door. */
export const NOTE_DOOR: OwnRowDeleteDoor = {
  route: NOTE_REMOVE_ROUTE,
  object: 'sys_note',
  ownerField: 'owner_id',
  words: { noun: 'note', shortNoun: 'note', owner: 'member' },
  refuseRemoval: refuseAgentRemoval,
};

/** Both doors, in mount order. */
export const TASK_NOTE_DOORS: readonly OwnRowDeleteDoor[] = Object.freeze([TASK_DOOR, NOTE_DOOR]);

/** Mount both owner's delete doors on `http`. Nothing on `deps` is called until a request arrives. */
export function registerTaskNoteRoutes(http: IHttpServer, deps: OwnRowDeleteRoutesDeps): void {
  for (const door of TASK_NOTE_DOORS) registerOwnRowDeleteRoute(http, door, deps);
}

/**
 * Remove the caller's own task or note `id`: the door's steps 5 and 6, and the
 * removal. Throws `RECORD_NOT_FOUND` / `404` for a row the caller cannot read
 * or that does not exist, and `PERMISSION_DENIED` / `403` for a row whose
 * owner is someone else. `context` must name a user.
 */
export function removeOwnTaskOrNote(
  engine: OwnRowDeleteEngine,
  door: OwnRowDeleteDoor,
  id: string,
  context: ExecutionContext,
): Promise<void> {
  return removeOwnRow(engine, door, id, context);
}
