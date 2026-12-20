// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The install-local door's progress board: which phase an install that is
 * still running has reached, so the Console can say more than "working" for
 * the 20–40 s a managed install takes.
 *
 * `POST /api/v1/marketplace/install-local` answers once, when the install is
 * done or refused. A caller that wants to show the phases makes its own
 * progress id, sends it as the body's `progressId`, and while that request is
 * open reads `GET /api/v1/marketplace/install-local/progress/:progressId`
 * ({@link InstallProgressBoard.read}).
 *
 * What the board holds, and what it does not:
 *
 * - one entry per running install that sent a well-formed id, in memory, on
 *   this runtime only — never persisted, never shared between replicas (the
 *   door refuses declared replicas over the Redis driver anyway);
 * - each entry is its caller's: it is read back only by the user who started
 *   the install, and every other caller gets the same answer as an id that
 *   was never sent, so an id is no oracle for someone else's install;
 * - bounded: at most {@link INSTALL_PROGRESS_CAP} entries (the oldest goes
 *   first) and none older than {@link INSTALL_PROGRESS_TTL_MS} since its last
 *   phase. The door drops an entry when its install answers.
 *
 * A malformed id is ignored, never refused: it decides nothing about the
 * install, and a caller that sent one reads the same `404` an older runtime
 * answers, which keeps the elapsed-time display it always had.
 */

/**
 * The phases of an install, in the order the door runs them (closed). Named
 * for what the door does in each, not for a step number:
 *
 * - `fetch` — reading the package: the snapshot from the catalog, or the
 *   inline manifest of a file import;
 * - `check` — the door's checks on the manifest against this environment (id,
 *   namespace, protocol handshake, dependencies, conflicts, confirmations);
 * - `register` — a managed install: the package registered with the running
 *   kernel and written to the install ledger;
 * - `copy` — an unmanaged install: the package copied into a new writable
 *   base of the environment;
 * - `migrate` — a managed install: tables and columns brought to the
 *   package's objects, its datasources connected, its handlers bound and its
 *   stored computed fields filled;
 * - `seed` — the package's translations and sample data loaded;
 * - `finish` — a managed install: the boot's sweeps re-run for the package,
 *   its connector credentials and pending permission-set suggestions read.
 */
export const INSTALL_PROGRESS_PHASES = Object.freeze(['fetch', 'check', 'register', 'copy', 'migrate', 'seed', 'finish'] as const);

export type InstallProgressPhase = (typeof INSTALL_PROGRESS_PHASES)[number];

/** What one install will walk through, in order: its `total` is this list's length. */
export function installProgressPhasesFor(install: {
    installMode: 'managed' | 'unmanaged';
    dryRun: boolean;
    seedSampleData: boolean;
}): readonly InstallProgressPhase[] {
    if (install.dryRun) return ['fetch', 'check'];
    if (install.installMode === 'unmanaged') {
        return install.seedSampleData ? ['fetch', 'check', 'copy', 'seed'] : ['fetch', 'check', 'copy'];
    }
    return ['fetch', 'check', 'register', 'migrate', 'seed', 'finish'];
}

/** The most installs the board tracks at once; the entry least recently started goes first. */
export const INSTALL_PROGRESS_CAP = 256;

/** How long an entry outlives its last phase change before it is dropped. */
export const INSTALL_PROGRESS_TTL_MS = 10 * 60_000;

/**
 * The shape of a progress id: what `crypto.randomUUID()` makes, and any other
 * 8–64 characters of letters, digits, `-` and `_`.
 */
export const INSTALL_PROGRESS_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * The closed query-parameter set of `GET …/install-local/progress/:progressId`
 * (AGENTS.md, route rule 5): it reads none.
 */
export const INSTALL_PROGRESS_QUERY_PARAMS: readonly string[] = Object.freeze([]);

/** One phase reading, as the progress route serves it. */
export interface InstallProgressReading {
    phase: InstallProgressPhase;
    /** 1-based position of `phase` among the install's phases. */
    step: number;
    total: number;
    startedAt: string;
    updatedAt: string;
}

interface Entry {
    id: string;
    ownerId: string;
    phases: readonly InstallProgressPhase[];
    phase: InstallProgressPhase;
    startedAt: number;
    updatedAt: number;
}

export class InstallProgressBoard {
    private readonly entries = new Map<string, Entry>();
    /** The entry each install request opened, by its route context. */
    private readonly byCall = new WeakMap<object, Entry>();
    private readonly cap: number;
    private readonly ttlMs: number;
    private readonly now: () => number;

    constructor(options: { cap?: number; ttlMs?: number; now?: () => number } = {}) {
        this.cap = options.cap ?? INSTALL_PROGRESS_CAP;
        this.ttlMs = options.ttlMs ?? INSTALL_PROGRESS_TTL_MS;
        this.now = options.now ?? Date.now;
    }

    /**
     * Open the entry of the install `call` runs, at its first phase. Nothing
     * is opened for an id that is absent or malformed, nor for one another
     * caller's running install already holds. Answers whether it opened one.
     */
    begin(call: object, rawId: unknown, ownerId: string, phases: readonly InstallProgressPhase[]): boolean {
        this.sweep();
        if (typeof rawId !== 'string' || !INSTALL_PROGRESS_ID_PATTERN.test(rawId) || phases.length === 0) return false;
        const held = this.entries.get(rawId);
        if (held && held.ownerId !== ownerId) return false;
        if (held) this.entries.delete(rawId);
        while (this.entries.size >= this.cap) {
            const oldest = this.entries.keys().next();
            if (oldest.done) break;
            this.entries.delete(oldest.value);
        }
        const at = this.now();
        const entry: Entry = { id: rawId, ownerId, phases, phase: phases[0], startedAt: at, updatedAt: at };
        this.entries.set(rawId, entry);
        this.byCall.set(call, entry);
        return true;
    }

    /** Move the install `call` runs to `phase`. A phase its install does not walk is ignored. */
    mark(call: object, phase: InstallProgressPhase): void {
        const entry = this.byCall.get(call);
        if (!entry || this.entries.get(entry.id) !== entry || !entry.phases.includes(phase)) return;
        entry.phase = phase;
        entry.updatedAt = this.now();
    }

    /**
     * Drop the entry of the install `call` ran, once it has answered — never
     * an entry a later install by the same caller opened under the same id.
     */
    end(call: object): void {
        const entry = this.byCall.get(call);
        if (!entry) return;
        this.byCall.delete(call);
        if (this.entries.get(entry.id) === entry) this.entries.delete(entry.id);
    }

    /**
     * The running install's phase, for the user who started it. `null` for an
     * id nobody sent, one that has ended or expired, and one another user's
     * install holds — the same answer for all three.
     */
    read(id: string, ownerId: string): InstallProgressReading | null {
        this.sweep();
        const entry = this.entries.get(id);
        if (!entry || entry.ownerId !== ownerId) return null;
        return {
            phase: entry.phase,
            step: entry.phases.indexOf(entry.phase) + 1,
            total: entry.phases.length,
            startedAt: new Date(entry.startedAt).toISOString(),
            updatedAt: new Date(entry.updatedAt).toISOString(),
        };
    }

    /** How many installs the board tracks now (expired ones dropped first). */
    size(): number {
        this.sweep();
        return this.entries.size;
    }

    private sweep(): void {
        const cutoff = this.now() - this.ttlMs;
        for (const [id, entry] of this.entries) {
            if (entry.updatedAt <= cutoff) this.entries.delete(id);
        }
    }
}
