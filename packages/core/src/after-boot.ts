// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Work a boot owes but no request waits for: the boot reports, which read
 * stored rows and say what they found. A hosted kernel is rebuilt while a
 * visitor waits, and each database round trip of that boot is part of the
 * wait, so a report belongs here and not in an awaited boot-phase hook.
 *
 * ## What may be handed over
 *
 * Only work that a request served at once cannot depend on. ⛔ Never a check
 * that can refuse the boot, a grant or its withdrawal, the end of a session, a
 * column a request reads, or a hook binding: those stay in the awaited hooks.
 *
 * ## How it runs
 *
 * One queue per kernel. It opens at `kernel:listening`, so every
 * `kernel:ready` and `kernel:bootstrapped` handler has settled. Tasks run one
 * after another, in the order they were handed over, and the boot never awaits
 * them. A task that throws is logged by name at `warn` and the next one runs.
 * `kernel:shutdown` drops the tasks not yet started and gives the running one
 * a moment to end before the plugins close what it reads. A task
 * handed over once `kernel:ready` has settled, on a kernel that had no queue
 * yet, runs at once: that kernel may already be past `kernel:listening`.
 *
 * A kernel built with `bootPhaseHooks: false` runs none of them. That option
 * withholds the audits a boot runs, and these are such audits.
 */
import type { PluginContext } from './types.js';

/** How long `kernel:shutdown` waits for the task that is running. */
const AFTER_BOOT_SHUTDOWN_WAIT_MS = 2_000;

interface AfterBootQueue {
    open: boolean;
    stopped: boolean;
    waiting: Array<{ name: string; task: () => unknown }>;
    /** Settles when every task started so far has ended. Never rejects. */
    running: Promise<void>;
}

const queues = new WeakMap<object, AfterBootQueue>();

function start(ctx: PluginContext, queue: AfterBootQueue): void {
    for (const { name, task } of queue.waiting.splice(0)) {
        queue.running = queue.running.then(async () => {
            if (queue.stopped) return;
            try {
                await task();
            } catch (error) {
                ctx.logger.warn(`[after-boot] '${name}' did not finish; the next boot runs it again`, {
                    task: name,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        });
    }
}

function queueOf(ctx: PluginContext): AfterBootQueue {
    const known = queues.get(ctx);
    if (known) return known;
    // Too late for `kernel:listening` to be sure to come: start open.
    const open = ctx.getKernel?.()?.hasBootPhaseSettled?.('kernel:ready') === true;
    const queue: AfterBootQueue = { open, stopped: false, waiting: [], running: Promise.resolve() };
    queues.set(ctx, queue);
    ctx.hook('kernel:listening', () => {
        queue.open = true;
        start(ctx, queue);
    });
    ctx.hook('kernel:shutdown', async () => {
        queue.stopped = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            queue.running,
            new Promise<void>((resolve) => { timer = setTimeout(resolve, AFTER_BOOT_SHUTDOWN_WAIT_MS); }),
        ]);
        clearTimeout(timer);
    });
    return queue;
}

/**
 * Hand `task` to the kernel's after-boot queue (module doc). `name` is what a
 * failure is logged under. Handed over once the queue is open, it runs next.
 */
export function runAfterBoot(ctx: PluginContext, name: string, task: () => unknown): void {
    const queue = queueOf(ctx);
    queue.waiting.push({ name, task });
    if (queue.open) start(ctx, queue);
}

/** Settles when every after-boot task started so far on this kernel has ended. Never rejects. */
export async function afterBootSettled(ctx: PluginContext): Promise<void> {
    const queue = queues.get(ctx);
    if (!queue) return;
    let seen: Promise<void> | undefined;
    while (seen !== queue.running) {
        seen = queue.running;
        await seen;
    }
}
