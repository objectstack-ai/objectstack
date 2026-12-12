// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40893] The task and note delete doors, served transport-neutrally:
 * `ITaskNoteDoorsService.handleTaskNoteDoor` (`@objectstack/spec/contracts`),
 * the occupant of the `task-notes` slot, for a kernel with no `http.server`
 * (the runtime dispatcher's `/work` domain forwards to it). The shape of
 * `personal-view-door-member.ts`: the member runs the SAME registrar the
 * self-hosted mount runs (`registerTaskNoteRoutes`) over the SAME deps, on a
 * private route table that never listens, so every answer is the mount's own.
 */

import type { OwnRowDeleteRoutesDeps } from '@objectstack/core';
import type { IHttpServer, ITaskNoteDoorsService } from '@objectstack/spec/contracts';
import { createDoorTableMember, type DoorTableRoute } from '@objectstack/plugin-hono-server';

import { NOTE_REMOVE_ROUTE, TASK_REMOVE_ROUTE, registerTaskNoteRoutes } from './task-note-routes.js';

/** The two doors, as the self-hosted mount registers them. */
export const TASK_NOTE_DOOR_ROUTES: readonly DoorTableRoute[] = Object.freeze([
  { method: 'DELETE', route: TASK_REMOVE_ROUTE },
  { method: 'DELETE', route: NOTE_REMOVE_ROUTE },
] as const);

/** The `task-notes` service over `deps`, the deps the self-hosted mount is composed over. */
export function createTaskNoteDoorsService(deps: () => OwnRowDeleteRoutesDeps): Required<ITaskNoteDoorsService> {
  const member = createDoorTableMember(TASK_NOTE_DOOR_ROUTES, (http: IHttpServer) =>
    registerTaskNoteRoutes(http, deps()),
  );
  return { handleTaskNoteDoor: member };
}

/**
 * The self-hosted mount of both doors on `http`, as `AuthPlugin` mounts the
 * personal-view door. A server that registers no DELETE verb mounts nothing,
 * and says so by name.
 */
export function mountTaskNoteDoors(
  http: IHttpServer,
  deps: OwnRowDeleteRoutesDeps,
  logger: { info(message: string): void; warn(message: string): void },
): void {
  if (typeof (http as Partial<IHttpServer>).delete !== 'function') {
    logger.warn(
      `The HTTP server registers no DELETE routes, so the task and note delete doors (DELETE ${TASK_REMOVE_ROUTE}, ` +
        `DELETE ${NOTE_REMOVE_ROUTE}) are not mounted, and a member cannot delete their own task or note.`,
    );
    return;
  }
  registerTaskNoteRoutes(http, deps);
  logger.info(`Task and note delete doors mounted at DELETE ${TASK_REMOVE_ROUTE} and DELETE ${NOTE_REMOVE_ROUTE}`);
}
