// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The owner's delete doors for the platform's built-in tasks and notes
 * (`@objectstack/platform-objects` `work/`), as `client.work`:
 *
 *   work.tasks.delete(id)   DELETE /api/v1/work/tasks/:id
 *   work.notes.delete(id)   DELETE /api/v1/work/notes/:id
 *
 * Each removes ONE row the caller owns (its `owner_id`), and needs no object
 * `delete` grant: a member holds none on `sys_task` / `sys_note`, so the data
 * door's `DELETE /data/{object}/{id}` refuses them, and these doors are how a
 * member takes back a task or note they wrote. The door decides, in order: a
 * row the caller cannot read, or that does not exist, rejects with
 * `RECORD_NOT_FOUND` (404); a row someone else owns rejects with
 * `PERMISSION_DENIED` (403) and stays; an AI agent principal is refused 403
 * whoever it acts for. The removal is permanent: a platform object never
 * enters the recycle bin.
 *
 * Served by `@objectstack/plugin-auth` (`task-note-routes.ts`) on a self-hosted
 * kernel, and through the runtime dispatcher's `/work` domain on a hosted one.
 * A rejection carries the server's `code` and `httpStatus`, as every method of
 * the client does.
 */

/** What a door answers when it removed the row. */
export interface WorkRowDeleteResult {
  /** The id of the removed row. */
  id: string;
  /** Always `true`: a door that did not remove the row rejects instead. */
  deleted: true;
}

/** One owner's delete door, for one object. */
export interface WorkOwnRowDoor {
  /** Remove the caller's own row `id`, permanently. */
  delete(id: string): Promise<WorkRowDeleteResult>;
}

/** `client.work`: the task and note owner's delete doors. */
export interface WorkApi {
  /** `sys_task` rows: `DELETE /api/v1/work/tasks/:id`. */
  tasks: WorkOwnRowDoor;
  /** `sys_note` rows: `DELETE /api/v1/work/notes/:id`. */
  notes: WorkOwnRowDoor;
}

/** The client's transport, as the namespace reads it. */
export interface WorkApiTransport {
  _baseUrl(): string;
  _fetch(url: string, init?: RequestInit): Promise<Response>;
  _unwrap<T>(res: Response): Promise<T>;
}

/** The path each door is mounted at, below the API root. */
const WORK_DOOR_PATHS = { tasks: '/api/v1/work/tasks', notes: '/api/v1/work/notes' } as const;

function ownRowDoor(transport: WorkApiTransport, path: string): WorkOwnRowDoor {
  return {
    delete: async (id: string): Promise<WorkRowDeleteResult> => {
      const res = await transport._fetch(`${transport._baseUrl()}${path}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return transport._unwrap<WorkRowDeleteResult>(res);
    },
  };
}

/** Build `client.work` over the client's own transport. */
export function createWorkApi(transport: WorkApiTransport): WorkApi {
  return {
    tasks: ownRowDoor(transport, WORK_DOOR_PATHS.tasks),
    notes: ownRowDoor(transport, WORK_DOOR_PATHS.notes),
  };
}
