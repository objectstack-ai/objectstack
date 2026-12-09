// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { legacyTelemetrySiblingPath, resolveTelemetryDbPath } from './telemetry-datasource.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: `telemetry-datasource.ts` reaches them through dynamic
// `import()`s inside function bodies (`scripts/check-test-source-alias.mjs`).
import '@objectstack/service-datasource';
import '@objectstack/runtime';

describe('resolveTelemetryDbPath (ADR-0057 §3.6)', () => {
  it('no mode has a default sibling: with no OS_TELEMETRY_DB there is no telemetry file', () => {
    expect(resolveTelemetryDbPath({ env: {} })).toBeUndefined();
    expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: '' } })).toBeUndefined();
    expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: '   ' } })).toBeUndefined();
  });

  it('OS_TELEMETRY_DB=<path> names the file, and strips url prefixes', () => {
    expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: '/srv/prod.telemetry.db' } })).toBe('/srv/prod.telemetry.db');
    expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: 'file:/tmp/t.db' } })).toBe('/tmp/t.db');
    expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: 'sqlite:/tmp/t.db' } })).toBe('/tmp/t.db');
  });

  it('OS_TELEMETRY_DB=0|false|off opts out', () => {
    for (const off of ['0', 'false', 'off', 'OFF']) {
      expect(resolveTelemetryDbPath({ env: { OS_TELEMETRY_DB: off } })).toBeUndefined();
    }
  });
});

describe('legacyTelemetrySiblingPath — the file the old development default left behind', () => {
  it('is `<primary>.telemetry.<ext>`, in the same directory', () => {
    expect(legacyTelemetrySiblingPath('/p/.objectstack/data/dev.db')).toBe('/p/.objectstack/data/dev.telemetry.db');
    expect(legacyTelemetrySiblingPath('./app.sqlite')).toBe('./app.telemetry.sqlite');
    expect(legacyTelemetrySiblingPath('data/store')).toBe('data/store.telemetry.db');
  });

  it('names nothing for a primary that is not an on-disk file', () => {
    expect(legacyTelemetrySiblingPath(':memory:')).toBeUndefined();
    expect(legacyTelemetrySiblingPath('')).toBeUndefined();
  });
});
