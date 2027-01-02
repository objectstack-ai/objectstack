// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a run is charged for one slice, a stretch in which its body computes
 * (ADR-0102 D1): the processor time of this thread, and never more than the time
 * on the clock.
 *
 * The clock alone also counts the time in which the operating system runs another
 * process. A hook that needs 30 ms is then over its 250 ms on a machine with nine
 * busy processes for each core, and is stopped half way.
 *
 * `process.threadCpuUsage` is not in every Node 22. Without it the process is
 * measured, other threads included; the clock stays the upper bound, so a busy
 * worker beside this thread makes the charge at most what the clock says.
 */

const readCpu: (since?: NodeJS.CpuUsage) => NodeJS.CpuUsage =
  typeof process.threadCpuUsage === 'function' ? (since) => process.threadCpuUsage(since) : (since) => process.cpuUsage(since);

export class SliceClock {
  private clock = 0;
  private cpu!: NodeJS.CpuUsage;

  constructor() {
    this.begin();
  }

  /** A slice begins now. */
  begin(): void {
    this.clock = Date.now();
    this.cpu = readCpu();
  }

  /**
   * The milliseconds the slice has cost up to now. A caller that asks over and
   * over names what is `left` to spend: as long as the clock is inside it, the
   * answer is the clock's, and the processor time is not read.
   */
  charge(left = 0): number {
    const elapsed = Date.now() - this.clock;
    if (elapsed <= left) return elapsed;
    const { user, system } = readCpu(this.cpu);
    return Math.min(elapsed, (user + system) / 1000);
  }
}
