// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// Fixture of ../../shared-test-limits.test.ts: a root block that chose a low test
// limit, a project that extends it, and a project that inherits nothing.
import { defineConfig } from 'vitest/config';
import { withSharedTestLimits } from '../../../../../../vitest.preset.mjs';

export default withSharedTestLimits(defineConfig({
  test: {
    testTimeout: 300,
    projects: [
      { extends: true, test: { name: 'extending', disableConsoleIntercept: true, include: ['never-ends.probe.ts'] } },
      { test: { name: 'inline', disableConsoleIntercept: true, include: ['slow.probe.ts'] } },
    ],
  },
}));
