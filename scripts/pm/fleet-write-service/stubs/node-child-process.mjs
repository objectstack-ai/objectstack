// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Workers runtime has no `node:child_process`. The validator's import chain names it (its self-tests and gates
 * spawn git), and nothing the service calls reaches it: a call here is a defect, so it throws.
 */
const refuse = () => {
  throw new Error('fleet-write-service: no child process exists in a Worker');
};
export const exec = refuse;
export const execFile = refuse;
export const execFileSync = refuse;
export const execSync = refuse;
export const fork = refuse;
export const spawn = refuse;
export const spawnSync = refuse;
export default { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync };
