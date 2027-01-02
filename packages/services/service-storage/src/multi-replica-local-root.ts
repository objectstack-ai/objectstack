// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A local storage root under declared replicas (cloud#3814, its R3 condition).
 *
 * The local adapter writes uploads to a directory on the machine it runs on.
 * One node, one directory: correct. Several replicas behind one load balancer,
 * each with its own directory: a file uploaded through one replica is a 404 on
 * every other, and nothing in the boot says so — every replica looks healthy.
 *
 * So, where the operator declares several replicas over the redis cluster
 * driver (`declaresMultiReplicaOnRedis`, the one condition every multi-replica
 * change keys on), the local adapter is refused unless the operator states that
 * its root is ONE volume every replica mounts — {@link LOCAL_ROOT_SHARED_ENV}.
 * That variable is a declaration, never a probe: nothing here checks that the
 * volume really is shared. A single node, any other cluster driver, and the S3
 * adapter see no difference.
 *
 * A shared root is half of it: the links the local adapter signs must also open
 * on every replica, so a signing key only this process holds is refused under
 * the same condition (`local-signing-key.ts` says where the key comes from).
 *
 * Deployment config only, deliberately not a key of the `storage` settings
 * namespace: that namespace is writable from inside the deployment, and the
 * topology the process runs in is not a value an admin there can assert.
 */

import { declaresMultiReplicaOnRedis } from '@objectstack/service-cluster';
import type { StorageTarget } from './storage-target.js';

/**
 * The operator's statement that the local root is one volume shared by every
 * replica. Only `true` (any case, surrounding space ignored) declares it — the
 * same reading the split-brain guard gives `OS_EXPECT_MULTI_NODE`.
 */
export const LOCAL_ROOT_SHARED_ENV = 'OS_STORAGE_LOCAL_ROOT_SHARED';

/** Whether `env` declares the local root shared ({@link LOCAL_ROOT_SHARED_ENV}). */
export function declaresSharedLocalRoot(env: Readonly<Record<string, string | undefined>>): boolean {
  return String(env[LOCAL_ROOT_SHARED_ENV]).trim().toLowerCase() === 'true';
}

/**
 * Whether a storage target of `kind` is refused: the local adapter, under
 * several replicas declared over the redis cluster driver, with no shared-root
 * declaration. Pure — every input is an argument.
 */
export function refusesUnsharedLocalRoot(input: {
  readonly kind: StorageTarget['kind'];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clusterDriver: string | undefined;
}): boolean {
  return input.kind === 'local'
    && declaresMultiReplicaOnRedis(input.env, input.clusterDriver)
    && !declaresSharedLocalRoot(input.env);
}

/**
 * The refusal, one text for both places it is said (the boot, and a settings
 * change that would switch to the local adapter): what is declared, what the
 * local adapter would break, and the two fixes — S3, or the shared-root
 * declaration.
 */
export const MULTI_REPLICA_LOCAL_STORAGE_REFUSAL =
  'StorageServicePlugin: several replicas are declared (OS_EXPECT_MULTI_NODE / OS_CLUSTER_REPLICAS>1) over the '
  + 'redis cluster driver, but file storage is the local adapter — each replica would write uploads to its own '
  + 'disk, and a file uploaded through one replica would be missing on the others. Fix: use S3 '
  + '(OS_STORAGE_ADAPTER=s3 with OS_STORAGE_S3_BUCKET and OS_STORAGE_S3_REGION, plus OS_STORAGE_S3_ENDPOINT / '
  + 'OS_STORAGE_S3_ACCESS_KEY_ID / OS_STORAGE_S3_SECRET_ACCESS_KEY as your store needs, or '
  + `Setup → Integrations & Developer → File Storage), or, when every replica mounts the same volume at the local root, set ${LOCAL_ROOT_SHARED_ENV}=true.`;

/**
 * The refusal for a shared local root whose signing key is this process's own:
 * names the variable that gives every replica the same key, never a value.
 */
export const MULTI_REPLICA_LOCAL_SIGNING_KEY_REFUSAL =
  'StorageServicePlugin: several replicas are declared (OS_EXPECT_MULTI_NODE / OS_CLUSTER_REPLICAS>1) over the '
  + 'redis cluster driver and file storage is the local adapter, but OS_AUTH_SECRET is not set — each replica would '
  + 'sign upload and download links with its own random key, and a link signed on one would be refused on the '
  + 'others. Fix: generate one and set the same value on every replica, e.g. OS_AUTH_SECRET=$(openssl rand -hex 32). '
  + 'A host that builds the plugin itself can pass the same local.signingSecret on every replica instead.';

/**
 * Why a storage target of `kind` may not serve this deployment, or `undefined`
 * when it may: an unshared root first, then a signing key the replicas do not
 * share. Asked at the boot and again before a settings change is applied.
 */
export function multiReplicaLocalStorageRefusal(input: {
  readonly kind: StorageTarget['kind'];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clusterDriver: string | undefined;
  readonly signingKeyShared: boolean;
}): string | undefined {
  if (refusesUnsharedLocalRoot(input)) return MULTI_REPLICA_LOCAL_STORAGE_REFUSAL;
  if (
    input.kind === 'local'
    && !input.signingKeyShared
    && declaresMultiReplicaOnRedis(input.env, input.clusterDriver)
  ) {
    return MULTI_REPLICA_LOCAL_SIGNING_KEY_REFUSAL;
  }
  return undefined;
}
