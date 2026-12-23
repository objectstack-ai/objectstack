// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §7.2] One engine's activation-ledger writes, one at a time.
 *
 * A switch of a packaged flow judges the §7.3 subflow guard, writes the durable
 * row, then moves the in-process projection and the flow's trigger. The write
 * is awaited, so two switches sent together used to interleave: the database
 * committed them in one order and answered them in the other, and the stored
 * row then said off while the flow still ran (or the reverse) until the next
 * switch or restart. Each task here starts once every earlier one has settled,
 * so the last switch decides the row and the running state alike.
 *
 * One line per engine, not one per flow: the subflow guard reads the state of
 * OTHER flows (a child's callers, a caller's children), and what it read must
 * still hold when its own row is written.
 *
 * Within one process only. Another replica has its own engine and its own line.
 *
 * ⛔ A task must never await another task of the same engine: it would wait
 * for itself.
 */
export class FlowSwitchOrder {
    /** Settles, and never rejects, once every task so far has; absent while none is running. */
    private tail: Promise<void> | undefined;

    /**
     * Run `task` once every earlier task has settled, and hand back its own
     * outcome. With none running it starts at once, in this call. A task that
     * fails releases the next one as a successful one does, and its error
     * reaches only its own caller.
     */
    run<T>(task: () => Promise<T>): Promise<T> {
        const outcome = this.tail === undefined ? task() : this.tail.then(task);
        const tail = outcome.then(settled, settled);
        this.tail = tail;
        void tail.then(() => {
            if (this.tail === tail) this.tail = undefined;
        });
        return outcome;
    }
}

const settled = (): void => undefined;
