// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The file in which a running server says where it listens: its name, which
 * `os serve` writes it under, and the one reader of this CLI.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { processAlive } from './process-alive.js';
import { resolveStartHome } from './start-home.js';

/**
 * The identity a runtime state file is keyed by: the ROOT OF THE PROJECT this
 * process is serving, folded into one filename-safe component.
 *
 * ## The collision this ends, DRIVEN rather than reasoned (#15733)
 *
 * The state file used to be `runtime.<environment>.json`, and both halves of
 * that name are machine-global. `resolveObjectStackHome` takes NO
 * arguments — it reads `OS_HOME`, else `~/.objectstack` — and an environment
 * id is not a project identity, so two different projects on one machine, both
 * in the ordinary `local` environment, wrote ONE file. Two real boots, two
 * project roots, one home:
 *
 * ```text
 * project A boots  → runtime.env_local.json = { pid 9301, port 42693 }
 * project B boots  → runtime.env_local.json = { pid 9345, port 46175 }
 * A asks "is my server running, and where?"
 *                  → answered pid 9345 on :46175 — which is B — while A's own
 *                    server is still alive and still listening on 42693.
 * A shuts down     → its exit handler deletes the file that by then described
 *                    B, so B serves on with no supervision record at all.
 * ```
 *
 * Those are one defect seen twice: the NAME carried no answer to *whose*
 * server this is, so every project addressed the same file. Keying it by the
 * served app's root gives each project its own — a reader that finds a file
 * has found its own, and a process cleaning up on exit removes only its own.
 *
 * ⛔ NOT repaired by putting an identity in the PAYLOAD instead. #15374 ruled
 * that one deliberately: the identity of the file a process is serving is a
 * property of THAT PROCESS, and a payload key would turn a best-effort
 * supervision file into an identity contract while STILL leaving two projects
 * overwriting and deleting each other's records. The key is the defect; the
 * payload is unchanged here.
 *
 * ## Why the name carries a readable half as well as a digest
 *
 * The digest is what makes the name unique; the slug is what makes a home
 * directory legible to whoever is standing in front of it. A directory
 * answering `runtime.env_local.<12 hex>.json` twice tells a reader nothing
 * about which one is theirs, and answering that question is this file's whole
 * job. The slug is DERIVED, never trusted: uniqueness rests on the digest
 * alone, so a project root whose basename sanitises away to nothing is still
 * keyed correctly — it just reads as the digest.
 *
 * ⚠️ Boundary, stated rather than fixed: the key is the resolved path, not the
 * realpath, so two symlinked spellings of ONE project key differently (each
 * spelling gets its own file, and each is internally consistent). Two boots of
 * the SAME project also still share a file — that is the same-project case,
 * which is #15374's in-process watch, not this one.
 *
 * ⚠️ Second boundary, and the one an OUT-OF-TREE reader has to replicate to
 * find the record: WHICH root this is handed is `servedAppRootOrCwd`
 * (`commands/serve.ts`), which `anchorServedApp` there sets to the CONFIG'S
 * OWN DIRECTORY only when that config exists and that directory carries a
 * `package.json`, and to
 * `process.cwd()` otherwise. So one app served from two working directories
 * with no manifest beside its config keys TWO files, and a supervisor that
 * reconstructs the name out of tree has to apply that same rule rather than
 * assume the config's directory. That fallback is #11185's and is deliberate:
 * a directory that declares nothing is not anchored at, because anchoring
 * there could only turn a working boot into an `undeclared` refusal.
 */
export function projectStateKey(servedAppRoot: string): string {
  const absolute = path.resolve(servedAppRoot);
  const digest = createHash('sha256').update(absolute).digest('hex').slice(0, 12);
  const slug = path.basename(absolute).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return slug.length > 0 ? `${slug}-${digest}` : digest;
}

/**
 * The runtime state file's name: `runtime.<environment>.<project>.json`.
 *
 * Both components are identities the file has to carry, and neither is
 * sufficient alone — the environment id keeps a staging boot from answering
 * for a local one, and {@link projectStateKey} keeps ANOTHER PROJECT's local
 * boot from answering for this one.
 *
 * ⚠️ A reader that hard-codes the old `runtime.<environment>.json` now gets
 * ENOENT rather than a stale or foreign record. That is the intended trade: a
 * missing file is a loud, correct answer to "is my server running", where the
 * name it replaces could only give a confident wrong one.
 */
export function runtimeStateFileName(environmentId: string, servedAppRoot: string): string {
  return `runtime.${environmentId}.${projectStateKey(servedAppRoot)}.json`;
}

/**
 * Where a project's own server listens now, or undefined when none runs. It
 * looks in the home that `os dev` and `os serve` have by default, so a server
 * that was given another one is not found.
 */
export function runningServerUrl(projectRoot: string): string | undefined {
  const home = resolveStartHome(undefined, { hasProjectConfig: false, cwd: projectRoot });
  const file = path.join(home, runtimeStateFileName(process.env.OS_ENVIRONMENT_ID ?? 'env_local', projectRoot));
  try {
    const { pid, url } = JSON.parse(readFileSync(file, 'utf8')) as { pid: number; url: string };
    // A server that was killed left its file behind.
    return processAlive(pid) ? url : undefined;
  } catch {
    return undefined;
  }
}
