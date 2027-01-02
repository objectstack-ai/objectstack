// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Whether the process `pid` of this machine runs. */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // It runs, and belongs to somebody else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
