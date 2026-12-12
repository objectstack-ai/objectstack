// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/task-note-doors-service
 *
 * Cross-package contract for the task and note doors' service slot. The
 * implementation lives in `@objectstack/plugin-auth`, beside the personal-view
 * door, and is registered as the `task-notes` service.
 *
 * The doors are `DELETE /api/v1/work/tasks/:id` and
 * `DELETE /api/v1/work/notes/:id` (#40893): a member removes a task or note
 * they own (`owner_id`), and only their own, with no object-level delete grant.
 *
 * A self-hosted kernel serves them from the plugin's own mount on the kernel's
 * `http.server`. A hosted tenant kernel owns no socket, so the runtime
 * dispatcher's `/work` domain reaches them instead, as
 * `IPersonalViewDoorsService.handlePersonalViewDoor` is reached (ruling A on
 * #22438). This slot is what the dispatcher forwards to.
 */

/**
 * The task and note doors' service: the occupant of the `task-notes` slot.
 *
 * Every member is optional. A kernel without `@objectstack/plugin-auth` leaves
 * the slot empty, and a caller probes for the member it needs before calling
 * it.
 */
export interface ITaskNoteDoorsService {
  /**
   * **The task and note delete doors, served transport-neutrally.**
   *
   * Exactly as the plugin's self-hosted mount serves them (one body, two
   * faces): the caller is resolved from the request's own credentials (`401`
   * with none, `403` for a sign-in that still owes a step); a row the caller
   * cannot read answers `404 RECORD_NOT_FOUND`, a row they read and do not own
   * `403 PERMISSION_DENIED`, and an agent principal `403 PERMISSION_DENIED`
   * even on a row it, or the person it acts for, owns; a removal answers
   * `{ id, deleted: true }`. A
   * request whose method and path are not a door's answers
   * `404 ENDPOINT_NOT_FOUND`; the dispatcher never forwards one.
   *
   * A web-standard `Request` goes in and a `Response` comes out; the request's
   * URL path is the door's own wire path. It takes no `ExecutionContext`.
   * An empty slot or an absent member answers a typed `501` at the
   * dispatcher, ⛔ never `404 ROUTE_NOT_FOUND`.
   *
   * @param request - The forwarded request: the caller's credentials are in its
   *   headers and the row's id in its path
   * @returns The door's JSON answer
   */
  handleTaskNoteDoor?(request: Request): Promise<Response>;
}
