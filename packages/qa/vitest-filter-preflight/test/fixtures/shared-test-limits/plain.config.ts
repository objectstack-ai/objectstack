// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// Fixture of ../../shared-test-limits.test.ts: a package config with no limit of its own.
import { defineConfig } from 'vitest/config';
import { withSharedTestLimits } from '../../../../../../vitest.preset.mjs';

export default withSharedTestLimits(defineConfig({
  test: { disableConsoleIntercept: true, include: ['slow.probe.ts'] },
}));
