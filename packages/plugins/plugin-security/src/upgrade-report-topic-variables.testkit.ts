// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Renders every variable a topic descriptor declares against a payload the
 * report really emitted, through the messaging service's own interpolation
 * (`interpolate`, the plain-text face, handed in by the test: this file is not
 * a test file, so it imports nothing the package's manifest only declares as a
 * devDependency) over the context its renderer builds:
 * the payload's members at the top level and under `payload`. A declared
 * variable must render the payload's value as text, never as nothing and never
 * as an object's string; and the scalar members the payload sends must all be
 * declared, so a count the report gains is a red pin until it is described.
 */

import { expect } from 'vitest';
import type { UpgradeReportTopicDescriptor } from './upgrade-report-notification-topics.js';

function at(value: unknown, path: string): unknown {
  let cur = value;
  for (const key of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Every path to a string, number or boolean member of `payload`. */
function scalarPaths(value: unknown, prefix = ''): string[] {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, member]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof member === 'string' || typeof member === 'number' || typeof member === 'boolean') return [path];
    return scalarPaths(member, path);
  });
}

export function expectDeclaredVariablesRender(
  descriptor: UpgradeReportTopicDescriptor,
  payload: Record<string, unknown>,
  interpolate: (template: string, context: Record<string, unknown>) => string,
): void {
  const context = { ...payload, payload, topic: descriptor.topic };
  const declared = descriptor.variables.map((v) => v.name);
  for (const name of declared) {
    const value = at(payload, name);
    expect(['string', 'number'], `${descriptor.topic}: ${name} is not text the payload sends`).toContain(typeof value);
    expect(interpolate(`{{ ${name} }}`, context), `${descriptor.topic}: {{ ${name} }}`).toBe(String(value));
    expect(interpolate(`{{ payload.${name} }}`, context), `${descriptor.topic}: {{ payload.${name} }}`).toBe(String(value));
  }
  expect([...declared].sort()).toEqual(scalarPaths(payload).sort());
}
