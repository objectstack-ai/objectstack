// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package install modes as a plain array.
 *
 * Moved out of `./manifest.zod.ts` (#40029, the enum twins) so a browser
 * consumer can read the modes without linking zod: `./manifest.zod.ts` builds
 * `InstallModeSchema` from this array (`z.enum(INSTALL_MODES)`, one declaration
 * of the values) and re-exports it, so `@objectstack/spec/kernel` serves the
 * SAME array `@objectstack/spec/browser-safe` does. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds
 * zod-free across every chunk it reaches — ⛔ no `zod` import here, direct or
 * through a relative hop.
 */

/**
 * [ADR-0131 D6] The two ways a package reaches a deployment — its INSTALL MODES.
 *
 *  - `managed`: the package is registered as code and stays the authority. It
 *    upgrades, and no door edits what it ships; the customer customises BESIDE
 *    it (an environment overlay, disable + clone, extend).
 *  - `unmanaged`: every metadata item is copied ONCE into the environment
 *    ledger, under a new writable base whose id differs from the package's.
 *    From then on it is the environment's own metadata and the next save
 *    edits it; it follows no upgrade. The package's protection lock is not
 *    copied, in either spelling (`_lock`, ADR-0010 §3.3, or a `protection`
 *    block, Phase 4.3): the import's answer names each lock it dropped, with
 *    the package's reason (the ruling on the D6 lock fork, record
 *    6119681934). A deployment whose tenancy posture walls organizations
 *    (`group`, `isolated`) refuses it, whatever the package permits.
 *
 * The spelling is the maintainer's ruling B on the D6 execution card
 * (2026-10-11): `managed` and `unmanaged` are the two states of one property,
 * whether the package stays the authority — the names Salesforce and Power
 * Platform give the same two states.
 */
export const INSTALL_MODES = ['managed', 'unmanaged'] as const;
