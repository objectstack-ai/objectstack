// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/work` domain — the task and note delete doors, reached through the
 * dispatcher on a kernel with no `http.server` (#40893; ruling A on #22438,
 * applied to this member of the class). The bridge itself is
 * `own-door-bridge.ts`; this file names what it forwards.
 *
 * `DELETE /work/tasks/:id` and `DELETE /work/notes/:id` remove one `sys_task`
 * or `sys_note` row, and only the caller's own (`owner_id`). A self-hosted
 * kernel serves them already: plugin-auth mounts them on the kernel's
 * `http.server`. A hosted tenant kernel owns no `http.server`, so this domain
 * forwards the request to the request kernel's `task-notes` slot, the
 * transport-neutral `ITaskNoteDoorsService.handleTaskNoteDoor`, and returns its
 * `Response` as it is. Only those two method and path shapes are claimed;
 * every other one under `/work` keeps the ordinary miss.
 */

import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { createOwnDoorBridgeDomain, type OwnDoorBridge } from './own-door-bridge.js';

/** What the bridge forwards, and to whom. */
export const TASK_NOTES_BRIDGE: OwnDoorBridge = Object.freeze({
    prefix: '/work',
    doors: Object.freeze([
        { method: 'DELETE', pattern: '/work/tasks/:id' },
        { method: 'DELETE', pattern: '/work/notes/:id' },
    ] as const),
    slot: 'task-notes',
    member: 'handleTaskNoteDoor',
    producer: '@objectstack/plugin-auth (AuthPlugin)',
    noun: 'the task and note delete doors',
    // The catalog key of `noun`: the bridge's `501` follows the request's language.
    nounKey: 'own_door_task_note_delete',
    // Two doors: the `501` says "are".
    nounPlural: true,
    tag: 'work',
});

export function createTaskNotesDomain(deps: DomainHandlerDeps): DomainRoute {
    return createOwnDoorBridgeDomain(deps, TASK_NOTES_BRIDGE);
}
