// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The server setting with which the apps a server starts load none of their
 * seed data: `OS_SKIP_SEED_DATA=1`. [#48059] Except the datasets an app needs on
 * every installation (`sample: false`): those load as without the setting.
 *
 * ## What it speaks of
 *
 * The apps the server starts itself (the configuration's app, `--artifact`, a
 * plugin's bundled app): `AppPlugin` reads it where it would load or offer
 * their datasets, so the boot seed, the `os dev` hot-reload seeder and the
 * replay for a new organization all leave them out. A package an administrator
 * installs is not such an app: its install, its reseed and its share of a new
 * organization's replay are as without the setting.
 *
 * ## Not `skipSeedData`
 *
 * `AppPlugin`'s `skipSeedData` option is the read-only planning boot of `os
 * migrate`: it suppresses the seed source, which then counts as pending for
 * the life of the process, so nothing certifies a store that boot only read.
 * A server that serves is done with its seed when there is none to load. Under
 * this setting the source SETTLES with nothing written, and everything that
 * waits for the seed goes on, as for an app that declares none.
 */

/** Set to `1`, the apps this server starts load none of their seed data but the datasets with `sample: false`. */
export const SKIP_SEED_DATA_ENV = 'OS_SKIP_SEED_DATA';

/** Whether the host asked for that. Only `1` does, as for `OS_SKIP_SCHEMA_SYNC`. */
export function hostSkipsSeedData(env: Record<string, string | undefined> = process.env): boolean {
    return env[SKIP_SEED_DATA_ENV] === '1';
}
