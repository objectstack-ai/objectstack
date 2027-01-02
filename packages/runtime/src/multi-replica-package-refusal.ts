// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#3814 D1] The refusal every runtime package door gives when this
 * deployment declares several replicas over the Redis cluster driver.
 *
 * A runtime package change reaches ONE replica until the others restart: the
 * package registry is loaded from the database at boot only, and so is the
 * enable/disable choice, from the package-state store the host registers
 * (`os serve` on a database server registers one in that database;
 * elsewhere it is a file under `OS_HOME/package-state/`,
 * `./package-state-store.ts`). Until then the replicas serve different
 * packages. The maintainer ruled 「多副本时拒绝」: under declared replicas these doors
 * refuse, `409` with `MULTI_REPLICA_PACKAGE_CHANGE_REFUSED`, naming the
 * maintenance-window recipe, before anything is written.
 *
 * Two clone doors create a package as a side effect: a "new similar" copy of a
 * flow or a permission set shipped by a read-only package lands in that
 * base's paired customization package — its App's pair, `pairOf(base)`
 * (ruling 6691022506) — ensured on the spot. Those doors are
 * refused only when the ensure would CREATE the pair on this replica
 * ({@link multiReplicaPairCreationRefusal}); a pair this replica already
 * serves is reused, which creates no package, and the copy itself is a
 * metadata write like any other.
 *
 * The condition is the cluster package's `declaresMultiReplicaOnRedis` — the
 * one every multi-replica card keys on, which the marketplace install-local
 * doors refuse under too, with the same code. The cluster service's driver is
 * read per request, where the answer is used. On a single node, the in-process
 * driver, any other driver, or with no cluster service composed, the doors are
 * byte-for-byte what they were.
 */

import { declaresMultiReplicaOnRedis, MULTI_REPLICA_PACKAGE_CHANGE_REFUSED } from '@objectstack/service-cluster';
import { installedManifestsOf, pairOf, type InstalledPackageSource } from '@objectstack/metadata-core';
import type { HttpDispatcherResult, HttpProtocolContext } from './http-dispatcher.js';

/** What the refusal needs from the domain's deps: service resolution and the error envelope. */
export interface MultiReplicaRefusalDeps {
    resolveService(context: HttpProtocolContext, name: string): any;
    error(message: string, status: number, details?: Record<string, unknown>): any;
}

/** True when this request runs on a deployment that declares replicas over the Redis cluster driver. */
export async function packageChangeReachesOneReplica(
    deps: Pick<MultiReplicaRefusalDeps, 'resolveService'>,
    context: HttpProtocolContext,
): Promise<boolean> {
    let driver: string | undefined;
    try {
        const cluster = await deps.resolveService(context, 'cluster');
        driver = typeof cluster?.driver === 'string' ? cluster.driver : undefined;
    } catch {
        // A cluster service that cannot be resolved names no driver: single node.
    }
    return declaresMultiReplicaOnRedis(process.env, driver);
}

/**
 * The refusal sentence. `subject` names the change in the gerund the walled
 * refusal uses (`Enabling package "crm"`).
 *
 * [#32265] The remedy names only steps that work. While the declaration
 * stands every replica refuses the change the same way, whichever client sends
 * it (Studio, the REST API, a script), so "run it on a single replica" is
 * refused again; and no `os` command reaches these doors at all. So the
 * remedy gives the steps the install-local doors name too
 * (`multiReplicaInstallLocalRefusalMessage`, `@objectstack/cloud-connection`):
 * one replica, the declaration lifted, the same request, then the count and
 * the declaration restored and every replica restarted. Lifted means
 * `declaresMultiNode` (`@objectstack/service-cluster`) reads false:
 * `OS_CLUSTER_REPLICAS` at 1 and `OS_EXPECT_MULTI_NODE` unset, the two
 * settings it reads. The two messages spell the steps separately: a shared
 * builder would be a new export of a published package, a public-surface
 * change this remedy-text fix does not carry.
 *
 * Then how the change reaches the other replicas, read where they read it at
 * boot: a package created, installed, edited or deleted here is a
 * `sys_packages` row that `PackageServicePlugin.start()` hydrates into the
 * registry, and the enable/disable choice is the package-state store
 * `AppPlugin` seeds from. Both are in the database the replicas share, so
 * [#48201] the message no longer asks them to share an `OS_HOME`. A host that
 * runs its own composition and registers no store keeps the choice in a file,
 * and so does a project whose own `DriverPlugin` connects the database after the
 * choice is read (`SharedPackageStatePlugin` says so at its start): the two
 * exceptions the message names.
 */
export function multiReplicaPackageChangeMessage(subject: string): string {
    return `${subject} was refused: this deployment declares several replicas (OS_CLUSTER_REPLICAS greater than 1, `
        + 'or OS_EXPECT_MULTI_NODE=true) on the Redis cluster driver, and a package change at runtime reaches only '
        + 'the replica that serves the request: the package registry and the enable/disable choice are read when a '
        + 'replica starts, so until they restart the others would keep serving the packages as they were. Every replica '
        + 'refuses the change the same way while the declaration stands, whichever client sends it. Make the change '
        + 'in a maintenance window instead: scale the deployment to one replica and restart it with '
        + 'OS_CLUSTER_REPLICAS=1 and OS_EXPECT_MULTI_NODE unset, repeat the request against that replica, then '
        + 'restore the replica count and the declaration and restart every replica. '
        + 'Each replica reads the packages changed at runtime and the enable/disable choice from the database when it '
        + 'starts, so they need no shared disk. Only a host that runs its own server without a package-state store, or '
        + 'a project that mounts its own database driver plugin, keeps the enable/disable choice in a file, under OS_HOME. '
        + 'Nothing was changed or written.';
}

/**
 * The door's answer under declared replicas on Redis, or `null` when the door
 * proceeds exactly as before.
 */
export async function refuseMultiReplicaPackageChange(
    deps: MultiReplicaRefusalDeps,
    context: HttpProtocolContext,
    subject: string,
): Promise<HttpDispatcherResult | null> {
    if (!(await packageChangeReachesOneReplica(deps, context))) return null;
    return {
        handled: true,
        response: deps.error(multiReplicaPackageChangeMessage(subject), 409, { code: MULTI_REPLICA_PACKAGE_CHANGE_REFUSED }),
    };
}

/**
 * [cloud#3814 D1] For a door that ensures `basePackageId`'s paired
 * customization package as a side effect: the refusal message when this
 * deployment declares replicas on Redis AND this replica's registry does not
 * hold the pair yet (so the ensure would create a package on this replica
 * alone), else `null`. The pair is `pairOf(base)` over this replica's
 * installed manifests — the App's pair for a member of an installed App — the
 * one the ensure lands in. A base that derives no pair is left to the
 * ensure's own refusal.
 */
export async function multiReplicaPairCreationRefusal(
    deps: Pick<MultiReplicaRefusalDeps, 'resolveService'>,
    context: HttpProtocolContext,
    ql: unknown,
    basePackageId: string,
    subject: string,
): Promise<string | null> {
    if (!(await packageChangeReachesOneReplica(deps, context))) return null;
    // The pair the ensure would land in, derived the way the ensure derives
    // it: the base's App's pair (ruling 6691022506), read from this replica's
    // installed manifests — never a local `<base>.custom` spelling.
    const registry = (ql as { registry?: InstalledPackageSource } | null | undefined)?.registry;
    const pair = pairOf(basePackageId, installedManifestsOf(registry));
    if (!pair.ok) return null;
    if (registry?.getPackage?.(pair.value)) return null;
    return multiReplicaPackageChangeMessage(`${subject} needs the paired customization package '${pair.value}', which `
        + 'does not exist yet, and creating it');
}

/** {@link multiReplicaPairCreationRefusal}'s answer as a thrown ADR-0112 refusal (`409`, the code). */
export function multiReplicaPackageChangeError(message: string): Error {
    return Object.assign(new Error(message), { statusCode: 409, code: MULTI_REPLICA_PACKAGE_CHANGE_REFUSED });
}
