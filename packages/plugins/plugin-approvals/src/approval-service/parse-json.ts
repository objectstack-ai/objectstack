// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The one lenient JSON reading of a stored column: `approval-service.ts` and
// the leaf modules beside it read config snapshots and stamps through it. A
// leaf module: it imports nothing from `../approval-service.ts`, which imports
// what it reads from here.

export function parseJson<T = any>(raw: unknown, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  return raw as T;
}
