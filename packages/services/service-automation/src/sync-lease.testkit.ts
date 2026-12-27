// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The leases of a suite that is not about them: a lock of its own, as one server with no cluster service has. */

import { MemoryLock } from '@objectstack/service-cluster';
import type { ILock } from '@objectstack/spec/contracts';
import { SyncLeases, type SyncLeasesInit } from './sync-lease.js';

export function testLeases(lock: ILock = new MemoryLock(), over: Partial<SyncLeasesInit> = {}): SyncLeases {
    return new SyncLeases({ lock: () => lock, warn: () => undefined, ...over });
}
