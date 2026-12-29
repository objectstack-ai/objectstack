// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Work a boot has to finish before it serves, and that no other handler of its
 * phase waits for. Handlers of a boot-phase hook run one after another, and a
 * hosted kernel is rebuilt while a visitor waits, so a pass that only checks
 * its own rows holds up every handler behind it for its database round trips.
 * Handed over here, it starts at once, and the boot goes on beside it.
 *
 * ## What is kept
 *
 * The phase ends only when the pass has ended: what settled before
 * `kernel:bootstrapped`, or before `kernel:listening`, still does. Only the
 * order WITHIN the phase is given up.
 *
 * ## What may be handed over
 *
 * A pass whose writes no later handler of the phase reads, and that reads
 * nothing a later one writes. A handler that does depend on one awaits the
 * promise this returns. ⛔ Never a check that can refuse the boot: a failure
 * here is logged and the boot goes on. Work no request waits for at all goes to
 * `runAfterBoot` instead.
 *
 * A boot that another handler fails does not wait for the passes under way: what
 * they had not written, the next boot does, as after a process that was killed. So
 * a pass is one that can run again.
 */
import type { PluginContext } from './types.js';

/** The phases a pass can be handed over in. `kernel:listening` has no phase after it to hold back. */
export type BesideBootPhase = 'kernel:ready' | 'kernel:bootstrapped';

/**
 * Start `task` now, from inside a handler of `phase`, and let the phase end
 * only once it has ended (module doc). `name` is what a failure is logged
 * under. The answer settles with the task and never rejects.
 */
export function runBesideBoot(
    ctx: PluginContext,
    phase: BesideBootPhase,
    name: string,
    task: () => unknown,
): Promise<void> {
    const pass = (async () => {
        try {
            await task();
        } catch (error) {
            ctx.logger.warn(`[beside-boot] '${name}' did not finish; the next boot runs it again`, {
                task: name,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    })();
    // Added during the dispatch, so it is the last handler of the phase so far:
    // the dispatcher picks up a handler registered mid-dispatch (`hook-dispatch.ts`).
    ctx.hook(phase, () => pass);
    return pass;
}
