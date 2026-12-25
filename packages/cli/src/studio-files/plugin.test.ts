// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The switch reaches the server `os dev` starts, and nothing else. */

import { describe, expect, it } from 'vitest';
import { STUDIO_FILES_ENV, takeStudioFilesChannel, writeStudioFilesChannel } from './plugin.js';

// Off unless it is asked for: `test/dev-studio-files.integration.test.ts` runs `os dev` without it.
describe('os dev --studio-files', () => {
  it('is said on the channel only when it is on, whatever the shell exports', () => {
    const child: NodeJS.ProcessEnv = { [STUDIO_FILES_ENV]: '1' };
    writeStudioFilesChannel(child, false);
    expect(child).toEqual({});
    writeStudioFilesChannel(child, true);
    expect(takeStudioFilesChannel(child)).toBe(true);
  });

  it('is taken off the environment once read, so no child of the server reads it', () => {
    const env: NodeJS.ProcessEnv = { [STUDIO_FILES_ENV]: '1', PATH: 'x' };
    takeStudioFilesChannel(env);
    expect(env).toEqual({ PATH: 'x' });
    expect(takeStudioFilesChannel(env)).toBe(false);
  });
});
