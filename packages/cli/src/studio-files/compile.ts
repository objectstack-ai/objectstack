// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The project compiled by the build itself, beside the artifact the server runs
 * from: the same `os compile` a hand edit and `os build` run, so a publish is
 * refused by the rules a build is refused by, in the same words.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { packageFoldersNoteIn, type FileOverlay } from '../utils/package-directories.js';

export type ProjectCompile =
  | {
    ok: true;
    /** The artifact text it wrote. */
    text: string;
    /** What it says of the package folders the config does not import. */
    packageFolders?: string;
    /** Put the compiled artifact where the server runs from. */
    install(): Promise<void>;
    /** Remove what was compiled, installed or not. */
    dispose(): Promise<void>;
  }
  | { ok: false; output: string };

export interface CompileProjectOptions {
  readonly root: string;
  /** The CLI entry this process runs, which the compile child runs too. */
  readonly binPath: string;
  /** The artifact the server runs from. */
  readonly artifactPath: string;
  readonly env: NodeJS.ProcessEnv;
  /** The files as they would be; absent, as they are. */
  readonly overlay?: FileOverlay;
}

export async function compileProject(options: CompileProjectOptions): Promise<ProjectCompile> {
  const dist = path.dirname(options.artifactPath);
  await fs.mkdir(dist, { recursive: true });
  // A folder of its own: a compile clears the runtime bundles beside its
  // output, and the ones beside the running artifact are in use.
  const scratch = await fs.mkdtemp(path.join(dist, '.studio-files-'));
  const dispose = (): Promise<void> => fs.rm(scratch, { recursive: true, force: true });
  try {
    const output = path.join(scratch, path.basename(options.artifactPath));
    const env: NodeJS.ProcessEnv = { ...options.env, NO_COLOR: '1', FORCE_COLOR: '0' };
    const args = [options.binPath, 'compile', '--output', output];
    if (options.overlay) {
      const overlayFile = path.join(scratch, 'overlay.json');
      await fs.writeFile(overlayFile, JSON.stringify(options.overlay));
      args.push('--file-overlay', overlayFile);
    }
    const run = await runNode(args, options.root, env);
    if (run.code !== 0) {
      await dispose();
      return { ok: false, output: refusalText(run.output) };
    }
    const text = await fs.readFile(output, 'utf8');
    return {
      ok: true,
      text,
      packageFolders: packageFoldersNoteIn(run.output),
      dispose,
      install: async () => {
        for (const name of await fs.readdir(scratch)) {
          if (name === 'overlay.json' || name === path.basename(output)) continue;
          await fs.rename(path.join(scratch, name), path.join(dist, name));
        }
        // Last: the artifact names what was moved before it.
        await fs.rename(output, options.artifactPath);
      },
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

function runNode(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: string[] = [];
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, output: chunks.join('') }));
  });
}

/** What the build says of the refusal, from its first `✗` line on. The whole text when it printed none. */
export function refusalText(output: string): string {
  const lines = stripVTControlCharacters(output).split('\n').map((line) => line.trimEnd());
  const first = lines.findIndex((line) => /^\s*✗/.test(line));
  return lines.slice(Math.max(0, first)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
