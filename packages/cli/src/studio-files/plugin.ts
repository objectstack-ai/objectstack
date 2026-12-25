// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os dev --studio-files`: what Studio publishes is written to the project's
 * files (`packages/ID/`), and a change made to those files is served without a
 * restart.
 *
 * `os dev` turns it on for the `os serve` child it starts, on the CLI's own
 * channel. No other command sets the channel, so nothing here runs under
 * `os serve`, `os start` or a deployed environment.
 */

import path from 'node:path';
import type { PluginContext } from '@objectstack/core';
import { ARTIFACT_RELOAD_SERVICE, type ArtifactReloadService } from '@objectstack/metadata';
import { PACKAGES_DIRECTORY } from '../utils/package-directories.js';
import { StudioFiles, type StudioFilesEngine, type StudioFilesMetadata } from './store.js';

/** The channel from `os dev` to its `os serve` child: `1`, or not there. */
export const STUDIO_FILES_ENV = 'OS_INTERNAL_STUDIO_FILES';

/** Set or clear the channel on the child's environment. */
export function writeStudioFilesChannel(childEnv: NodeJS.ProcessEnv, on: boolean): void {
  delete childEnv[STUDIO_FILES_ENV];
  if (on) childEnv[STUDIO_FILES_ENV] = '1';
}

/** Whether this process was started with the switch on, taken out of its environment so no child of its own reads it. */
export function takeStudioFilesChannel(env: NodeJS.ProcessEnv = process.env): boolean {
  const on = env[STUDIO_FILES_ENV] === '1';
  delete env[STUDIO_FILES_ENV];
  return on;
}

export function createStudioFilesPlugin(options: {
  root: string;
  binPath: string;
  /** The operator's own `NODE_ENV`, which `os serve` fills in for itself: a compile runs as `os build` would. */
  nodeEnv: string | undefined;
}) {
  let close: (() => Promise<void>) | undefined;
  return {
    name: 'com.objectstack.cli.studio-files',
    version: '1.0.0',
    init: async (): Promise<void> => {},
    start: async (ctx: PluginContext): Promise<void> => {
      // Once everything is up: the reload service is registered as the server starts.
      ctx.hook('kernel:ready', async () => {
        let artifact: ArtifactReloadService;
        try {
          artifact = ctx.getService<ArtifactReloadService>(ARTIFACT_RELOAD_SERVICE);
        } catch {
          ctx.logger.error('[studio-files] this server runs from no local artifact, so Studio publishes stay in the database: --studio-files has no effect');
          return;
        }
        const engine = ctx.getService<StudioFilesEngine>('objectql');
        const env: NodeJS.ProcessEnv = { ...process.env };
        if (options.nodeEnv === undefined) delete env.NODE_ENV;
        else env.NODE_ENV = options.nodeEnv;
        const files = new StudioFiles({
          root: options.root,
          binPath: options.binPath,
          env,
          engine,
          metadata: ctx.getService<StudioFilesMetadata>('metadata'),
          artifact,
          log: {
            info: (line) => console.log(`  [studio-files] ${line}`),
            error: (line) => console.error(`  [studio-files] ${line}`),
          },
        });
        engine.packageSourceFiles = files;
        close = await watchPackages(options.root, () => files.filesChanged());
      });
    },
    stop: async (): Promise<void> => { await close?.(); },
  };
}

/** Calls `changed` a moment after the last of a burst of edits below `packages/`. */
async function watchPackages(root: string, changed: () => Promise<void>): Promise<() => Promise<void>> {
  const { watch } = await import('chokidar');
  const directory = path.join(root, PACKAGES_DIRECTORY);
  const watcher = watch(root, {
    // The project itself is watched for the day `packages/` is created, and
    // nothing else in it is looked at.
    ignored: (at: string) => at !== root && at !== directory && !at.startsWith(directory + path.sep)
      || /(^|[\\/])node_modules([\\/]|$)/.test(at) || at.endsWith('.tmp'),
    ignoreInitial: true,
    // As `os dev`'s own watcher: polling, for the machines where watches run out.
    usePolling: true,
    interval: 500,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  watcher.on('all', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      changed().catch((error: unknown) => console.error('  [studio-files] a change in packages/ could not be taken', error));
    }, 200);
  });
  return async () => {
    clearTimeout(timer);
    await watcher.close();
  };
}
