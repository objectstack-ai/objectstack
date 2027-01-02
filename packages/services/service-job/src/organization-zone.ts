// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Cron schedules that follow their organization's time zone
 * (`timezone: 'organization'`, `ORGANIZATION_TIME_ZONE` in the spec).
 *
 * A scheduled job runs in exactly one organization, and the reserved value means
 * that organization's clock. This turns it into a real zone, by the resolution
 * that gives a job body its `ctx.timezone`, and arms the job again when the
 * answer changes. The timer, the `sys_job` row and the handler only ever see
 * the real zone.
 *
 * ## When it is read again
 *
 *  - On the settings service's change event, which a cluster hands to every
 *    replica. The event names no organization, so every following job is asked.
 *  - Once the kernel has started: a job is armed while the boot is still
 *    going on, when the settings may not be readable yet.
 *  - After each run of a following job: the event is announced by the settings
 *    service, so a row written around it is heard of only here.
 *  - Half a minute after a read that failed. Until then the job keeps the zone
 *    it has.
 *
 * ## What a change does to the runs around it
 *
 * The job is due at its next time on the NEW clock, and nothing is made up for.
 * In a zone further east the clock jumps ahead, and every due time inside the
 * hours it jumps is missed; in one further west it goes back, and every due time
 * inside those hours comes again. Each further change does the same.
 */

import { AsyncResource } from 'node:async_hooks';
import { resolveLocalizationContext } from '@objectstack/core';
import type { JobSchedule } from '@objectstack/spec/contracts';
import { ORGANIZATION_TIME_ZONE } from '@objectstack/spec/system';

/** How long after a failed read the zone is asked for again: what the resolver keeps a failure for. */
const RETRY_MS = 30_000;

interface ZoneLogger {
  warn(msg: string, meta?: unknown): void;
  info?(msg: string, meta?: unknown): void;
}

export interface OrganizationZonesDeps {
  /** The engine the zone is read through; absent, the zone is the deployment's own, or UTC. */
  ql: () => unknown;
  /** The settings service, asked for at each read: it may register after the job service. */
  settings: () => unknown;
  logger?: ZoneLogger;
}

/** What {@link OrganizationZones.resolve} answers, and {@link OrganizationZones.follow} starts from. */
export interface ZonedSchedule {
  /** With the real zone in it, for the timer. */
  readonly armed: JobSchedule;
  /** The change events heard when the zone was asked for. */
  readonly asOf: number;
}

interface Following {
  /** As asked for, with the reserved value. */
  readonly schedule: JobSchedule;
  /** As the timer has it, with a real zone. */
  armed: JobSchedule;
  readonly rearm: (armed: JobSchedule) => Promise<void>;
}

/** Does this schedule follow its organization's time zone? */
export function followsOrganizationZone(schedule: JobSchedule): boolean {
  return schedule.type === 'cron' && schedule.timezone === ORGANIZATION_TIME_ZONE;
}

export class OrganizationZones {
  private readonly following = new Map<string, Following>();
  /** A refresh starts from a settings write: it must not inherit that request's transaction. */
  private readonly ownContext = new AsyncResource('OrganizationZones');
  private heardOn: unknown;
  private heard = 0;
  private unsubscribe?: () => void;
  private running?: Promise<void>;
  private again = false;
  private retry?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(private readonly deps: OrganizationZonesDeps) {}

  /** Ask for the zone of a schedule that is about to be armed. */
  async resolve(name: string, schedule: JobSchedule): Promise<ZonedSchedule> {
    const asOf = this.heard;
    const { organization, ...rest } = schedule;
    const { timezone, readFailed } = await this.zoneOf(organization);
    const armed: JobSchedule = { ...rest, timezone };
    if (readFailed) {
      this.deps.logger?.warn(
        `Job "${name}" follows its organization's time zone, which could not be read; it is scheduled in ` +
          `${armed.timezone} until the zone can be read.`,
      );
      this.retrySoon();
    }
    return { armed, asOf };
  }

  /** Keep `name` on its organization's clock: `rearm` is called with each new zone. */
  follow(name: string, schedule: JobSchedule, { armed, asOf }: ZonedSchedule, rearm: Following['rearm']): void {
    if (this.closed) return;
    this.following.set(name, { schedule, armed, rearm });
    // A change announced between the two calls found nobody to arm again.
    if (asOf !== this.heard) void this.refresh();
  }

  forget(name: string): void {
    this.following.delete(name);
  }

  /** What the timer of a following job has now. */
  armed(name: string): JobSchedule | undefined {
    return this.following.get(name)?.armed;
  }

  /**
   * Ask for every following job's zone again, and arm those whose zone moved.
   * Never rejects. Asked for while one is going on, it goes round once more.
   */
  refresh(): Promise<void> {
    if (this.closed || this.following.size === 0) return Promise.resolve();
    this.again = true;
    this.running ??= this.ownContext.runInAsyncScope(async () => {
      // The settings event is synchronous: let its other listeners, the one
      // that retires the cached zone among them, hear it first.
      await Promise.resolve();
      try {
        while (this.again && !this.closed) {
          this.again = false;
          await this.pass();
        }
      } finally {
        this.running = undefined;
      }
    });
    return this.running;
  }

  /** Stop following, and wait for a pass that is going on. */
  async close(): Promise<void> {
    this.closed = true;
    this.following.clear();
    if (this.retry) clearTimeout(this.retry);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await this.running;
  }

  private async pass(): Promise<void> {
    let owed = false;
    /** One read for each organization, however many jobs it has. */
    const zones = new Map<string | undefined, ReturnType<OrganizationZones['zoneOf']>>();
    for (const [name, job] of [...this.following]) {
      const { organization } = job.schedule;
      let zone = zones.get(organization);
      if (!zone) zones.set(organization, zone = this.zoneOf(organization));
      const { timezone, readFailed } = await zone;
      // Cancelled, scheduled again or shut down meanwhile.
      if (this.closed || this.following.get(name) !== job) continue;
      if (readFailed) {
        owed = true;
        continue;
      }
      const before = job.armed.timezone;
      if (timezone === before) continue;
      const armed = { ...job.armed, timezone };
      try {
        await job.rearm(armed);
        job.armed = armed;
        this.deps.logger?.info?.(
          `Job "${name}" now runs in the time zone ${armed.timezone} of its organization (was ${before}).`,
        );
      } catch (err) {
        owed = true;
        this.deps.logger?.warn(
          `Job "${name}": its organization's time zone is now ${armed.timezone}, but the job could not be scheduled ` +
            `in it and may not run until that succeeds. It is tried again in ${RETRY_MS / 1000} seconds.`,
          err,
        );
      }
    }
    if (owed) this.retrySoon();
  }

  private async zoneOf(organizationId: string | undefined): Promise<{ timezone: string; readFailed: boolean }> {
    const settings = this.deps.settings() ?? undefined;
    const { timezone, readFailed } = await resolveLocalizationContext({
      ql: this.deps.ql(),
      settings,
      organizationId,
    });
    // After the first read, which puts the resolver's own listener first.
    this.listen(settings);
    return { timezone: timezone ?? 'UTC', readFailed: readFailed === true };
  }

  private listen(settings: unknown): void {
    if (this.closed || !settings || settings === this.heardOn) return;
    const { subscribe } = settings as { subscribe?: (ns: string, handler: () => void) => () => void };
    if (typeof subscribe !== 'function') return;
    this.unsubscribe?.();
    this.unsubscribe = subscribe.call(settings, 'localization', () => {
      this.heard += 1;
      void this.refresh();
    });
    this.heardOn = settings;
  }

  private retrySoon(): void {
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.refresh();
    }, RETRY_MS);
    (this.retry as { unref?: () => void }).unref?.();
  }
}
