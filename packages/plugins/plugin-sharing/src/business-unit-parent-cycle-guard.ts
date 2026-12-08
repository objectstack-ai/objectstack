// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

export const BU_PARENT_CYCLE_GUARD_PACKAGE = 'plugin-sharing:bu-parent-cycle-guard';

interface MinimalEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  find(object: string, query?: any): Promise<any[]>;
}

export function bindBusinessUnitParentCycleGuard(_engine: MinimalEngine): void {
  // red-first stub
}
