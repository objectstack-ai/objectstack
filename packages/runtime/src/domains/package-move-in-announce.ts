// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The announcement of `POST /packages/:id/move-in`: the positions a move made
 * live in the package, said once as `metadata:reloaded`, after the move has
 * committed.
 *
 * Positions only, as the save door announces a position and no other type
 * saved straight to active: a position's one boot-cached consumer is
 * plugin-security's `renamedFrom` holder carry, which hears this signal alone.
 * Every other moved type has told its consumers through the mutation event.
 *
 * ⛔ Never from inside the move. The signal is awaited, and the schema sync
 * that answers it asks for a connection of its own; the move's transaction
 * holds the only one on SQLite, so each would wait for the other for good. The
 * save door stands its own announcement down for the move for that reason, and
 * a move that rolls back answers `refused` or throws, so it announces nothing.
 */

import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

/** What the announcement reads of the move's answer (`MoveIntoPackageResponseSchema`). */
export interface MoveInAnswer {
    readonly outcome?: string;
    readonly moved?: ReadonlyArray<{ readonly type: string; readonly name: string; readonly states?: readonly string[] }>;
}

/** `position/NAME` for each position the move left active in the package. A moved draft is live nowhere. */
export function movedPositionsAnnounced(answer: MoveInAnswer | undefined): string[] {
    if (answer?.outcome !== 'moved') return [];
    return (answer.moved ?? [])
        .filter((m) => m.type === 'position' && m.states?.includes('active'))
        .map((m) => `${m.type}/${m.name}`);
}

/**
 * Announce a move's positions, awaited, so the answer means their holders were
 * carried. Never throws: the move is stored either way, so a failed re-sync is
 * a functional degradation, said once at `warn`, as the sibling package doors
 * say it.
 */
export async function announceMovedPositions(
    deps: Pick<DomainHandlerDeps, 'announceKernelEvent' | 'logger'>,
    context: HttpProtocolContext,
    id: string,
    answer: MoveInAnswer | undefined,
): Promise<void> {
    const changed = movedPositionsAnnounced(answer);
    if (changed.length === 0) return;
    try {
        await deps.announceKernelEvent(context, 'metadata:reloaded', { changed });
    } catch (e: any) {
        (deps.logger ?? console).warn(
            `[Packages] ${changed.join(', ')} moved into package '${id}', but the 'metadata:reloaded' announce FAILED — `
            + 'holders of a position it renamed stay on the old name until this process restarts. Nothing retries this '
            + `announce; restart the process to carry them. Cause: ${e?.message ?? String(e)}`,
        );
    }
}
