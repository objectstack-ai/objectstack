// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access overview a position page was opened from (objectstack#41282's
 * 按岗位查看 and its chips pass it as router state), or `undefined`.
 */
export function overviewReturnOf(state: unknown): { path: string; label: string } | undefined {
  const back = (state as { accessOverview?: { path?: unknown; label?: unknown } } | null)?.accessOverview;
  return back && typeof back.path === 'string' && back.path.startsWith('/') && typeof back.label === 'string'
    ? { path: back.path, label: back.label }
    : undefined;
}
