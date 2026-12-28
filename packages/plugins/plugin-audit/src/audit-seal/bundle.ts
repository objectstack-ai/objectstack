// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { auditTrustedKeyOf } from './signature.js';
import type { CheckpointSignedBody } from './signed-body.js';
import {
  AUDIT_PROOF_BUNDLE_FORMAT,
  AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT,
  ChainCheck,
  judgingOrder,
  VerdictLedger,
  type AuditProofBundle,
  type AuditProofBundleLeaf,
  type AuditProofBundleObject,
  type AuditVerifyReport,
  type CheckpointHead,
} from './verifier.js';

/**
 * ADR-0154 D9 — the offline check of `os audit verify --bundle`: a proof
 * bundle a live run wrote (`--out`), re-judged with no boot and no database by
 * the verdict machine the live check uses. It proves that each row's leaf
 * input hashes to its checkpoint's leaf hash and the leaf hashes to the signed
 * root, that the links hold, that every signature verifies under a trusted
 * key, and that each expiry is honoured (D8) against the policy value its own
 * signature carries, at the offline check's time.
 *
 * Trust comes only from the fingerprints the caller gives (`--trusted-key`),
 * learnt out of band. A key the bundle carries is used only when its
 * fingerprint is one of them AND the key hashes to it, in one of the two
 * admitted encodings (`signature.ts`: Ed25519 raw, ES256 SPKI); the bundle can
 * name a key, never vouch for one. An ES256 key does not change the format: a
 * reader that admits Ed25519 only reads one as untrusted, the fail-closed
 * direction.
 *
 * What the bundle cannot prove is what no checkpoint it carries lists: the
 * rows of a sealed window the live run found unheld are carried as its
 * statement, and read `late` and unsealed here as there. So are the checkpoints
 * that run judged nothing against (`unchecked`, `unnamed_checkpoints`), which
 * fail here as there: they are information, under no signature, and a bundle
 * that carries them has a format number of its own (v2), which a reader that
 * does not know them refuses. And, as for any hash chain, a chain's newest
 * checkpoints left out leave no gap behind them.
 */

/** A bundle that is not well-formed in one of the two formats, v1 and v2: no verdict is given. */
export class AuditProofBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditProofBundleError';
  }
}

export interface AuditProofBundleVerifyOptions {
  /**
   * Fingerprints of the signing keys to trust (lowercase hex SHA-256 of the
   * public key's bytes — an Ed25519 key's raw 32, an ES256 key's SPKI DER — as
   * the live check prints them), at least one.
   */
  trustedKeys: readonly string[];
  now?: () => number;
}

const FINGERPRINT = /^[0-9a-f]{64}$/;
type Row = Record<string, unknown>;

/** Judge a proof bundle offline. Throws {@link AuditProofBundleError} when it is not a well-formed bundle, or no key is trusted. */
export async function verifyAuditProofBundle(bundle: unknown, options: AuditProofBundleVerifyOptions): Promise<AuditVerifyReport> {
  if (options.trustedKeys.length === 0) {
    throw new AuditProofBundleError('at least one trusted key fingerprint is required: the bundle\'s own keys are never trusted');
  }
  for (const key of options.trustedKeys) {
    if (!FINGERPRINT.test(key)) throw new AuditProofBundleError(`'${key}' is not a signing key fingerprint (64 lowercase hex digits)`);
  }
  return new BundleCheck(bundleOf(bundle), options).run();
}

/** `value`, checked to be a proof bundle's shape: the records inside are judged, not refused. */
function bundleOf(value: unknown): AuditProofBundle {
  const refuse = (message: string): never => {
    throw new AuditProofBundleError(`not a proof bundle: ${message}`);
  };
  const isObject = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
  const isInstant = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
  if (!isObject(value)) return refuse('a JSON object is required');
  const partial = value.format === AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT;
  if (!partial && value.format !== AUDIT_PROOF_BUNDLE_FORMAT) {
    return refuse(`format is ${JSON.stringify(value.format)}, not '${AUDIT_PROOF_BUNDLE_FORMAT}' or '${AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT}'`);
  }
  if (!isInstant(value.checked_at)) refuse('checked_at: an instant is required');
  if (value.signer !== undefined && value.signer !== 'local' && value.signer !== 'registered') refuse("signer: 'local' or 'registered' is required, where it is present");
  const scope = value.scope;
  if (!isObject(scope)) return refuse('scope: an object is required');
  if (scope.orgs !== null && (!Array.isArray(scope.orgs) || scope.orgs.some((org) => typeof org !== 'string' || org === ''))) {
    refuse('scope.orgs: null or a list of organization ids is required');
  }
  for (const bound of ['from', 'to'] as const) if (scope[bound] !== null && !isInstant(scope[bound])) refuse(`scope.${bound}: null or an instant is required`);
  if (!Array.isArray(value.keys) || value.keys.some((k) => !isObject(k) || typeof k.fingerprint !== 'string' || typeof k.public_key !== 'string')) {
    refuse('keys: a list of { fingerprint, public_key } is required');
  }
  if (!Array.isArray(value.objects)) return refuse('objects: a list is required');
  for (const [i, object] of value.objects.entries()) {
    const at = `objects[${i}]`;
    if (!isObject(object) || typeof object.object !== 'string' || object.object === '') return refuse(`${at}.object: an object name is required`);
    for (const list of ['checkpoints', 'amendments'] as const) {
      if (!Array.isArray(object[list]) || (object[list] as unknown[]).some((r) => !isObject(r))) refuse(`${at}.${list}: a list of records is required`);
    }
    for (const [j, cp] of (object.checkpoints as Row[]).entries()) {
      const leaves = cp.leaves;
      if (leaves !== undefined && (!Array.isArray(leaves) || leaves.some((l) => l !== null && l !== 'unreadable' && !isObject(l)))) {
        refuse(`${at}.checkpoints[${j}].leaves: a list of leaf inputs, null or 'unreadable' is required`);
      }
    }
    if (!Array.isArray(object.unsealed) || object.unsealed.some((u) => !isObject(u) || typeof u.chain !== 'string' || typeof u.row !== 'string')) {
      refuse(`${at}.unsealed: a list of { chain, row } is required`);
    }
  }
  const { unchecked, unnamed_checkpoints: unnamed } = value;
  if (!partial) {
    if (unchecked !== undefined || unnamed !== undefined) refuse(`unchecked and unnamed_checkpoints belong to '${AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT}'`);
  } else {
    if (!Array.isArray(unchecked) || unchecked.some((name) => typeof name !== 'string' || name === '')) return refuse('unchecked: a list of object names is required');
    if (typeof unnamed !== 'number' || !Number.isSafeInteger(unnamed) || unnamed < 0) return refuse('unnamed_checkpoints: a count is required');
    if (unchecked.length === 0 && unnamed === 0) refuse(`'${AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT}' names what its run left unchecked, and this bundle names nothing`);
  }
  return value as unknown as AuditProofBundle;
}

class BundleCheck extends VerdictLedger {
  private readonly trusted: ReadonlySet<string>;

  constructor(private readonly bundle: AuditProofBundle, options: AuditProofBundleVerifyOptions) {
    super(
      {
        ...(bundle.scope.orgs ? { orgs: bundle.scope.orgs } : {}),
        ...(bundle.scope.from ? { from: new Date(bundle.scope.from) } : {}),
        ...(bundle.scope.to ? { to: new Date(bundle.scope.to) } : {}),
      },
      (options.now ?? Date.now)(),
    );
    this.trusted = new Set(options.trustedKeys);
  }

  async run(): Promise<AuditVerifyReport> {
    for (const object of this.bundle.objects) await new BundleObjectCheck(this, object).run();
    return this.report(this.bundle.objects.map((o) => o.object), {
      unchecked: this.bundle.unchecked ?? [],
      unnamed: this.bundle.unnamed_checkpoints ?? 0,
    });
  }

  /** A key the caller trusts, whose public half the bundle carries and hashes to that fingerprint. */
  protected async publicKeyOf(keyId: string): Promise<string | null> {
    if (!this.trusted.has(keyId)) return null;
    for (const { fingerprint, public_key } of this.bundle.keys) {
      if (fingerprint === keyId && auditTrustedKeyOf(keyId, public_key)) return public_key;
    }
    return null;
  }
}

class BundleObjectCheck extends ChainCheck<BundleCheck> {
  /** The rows a checkpoint that holds nothing here lists and the live run read present: `late` and unsealed. */
  private readonly unholding = new Map<string, string>();
  private readonly leavesById = new Map<string, readonly AuditProofBundleLeaf[] | undefined>();

  constructor(check: BundleCheck, private readonly source: AuditProofBundleObject) {
    super(check, source.object);
  }

  async run(): Promise<void> {
    const taken = new Map<string, CheckpointHead>();
    const judged: Array<{ row: Row; head: CheckpointHead }> = [];
    for (const row of this.source.checkpoints) {
      const admitted = await this.admitCheckpoint(row, taken);
      if (!admitted) continue;
      this.leavesById.set(admitted.head.id, row.leaves as readonly AuditProofBundleLeaf[] | undefined);
      if (this.check.inScope(admitted.head.chain) && this.check.inRange(admitted.head.windowStart)) judged.push({ row, head: admitted.head });
    }
    await this.admitAmendments(this.source.amendments);
    this.checkLinks();
    for (const { row, head } of judged.sort((a, b) => judgingOrder(a.head, b.head))) {
      await this.judgeCheckpoint(row, head, async (body) => this.leavesOf(head, body));
    }
    const reported = new Set<string>();
    const unsealed = (chain: string, row: string) => {
      if (!this.check.inScope(chain)) return;
      reported.add(row);
      this.check.judge({ object: this.name, chain, row, verdict: 'late', sealed: false, sequence: null });
    };
    // The live run's statement, taken whole: a checkpoint here may list the same id and answer for another row.
    for (const { chain, row } of this.source.unsealed) unsealed(chain, row);
    const elsewhere = this.listedOutsideRange(this.source.checkpoints);
    for (const [row, chain] of this.unholding) if (!this.held.has(row) && !elsewhere.has(row) && !reported.has(row)) unsealed(chain, row);
  }

  private leavesOf(head: CheckpointHead, body: CheckpointSignedBody): readonly AuditProofBundleLeaf[] | string {
    const leaves = this.leavesById.get(head.id);
    if (leaves === undefined) return 'the bundle carries no leaf inputs for it (its seed did not open where the bundle was written)';
    if (leaves.length !== body.row_ids.length) {
      throw new AuditProofBundleError(`not a proof bundle: checkpoint ${head.id} carries ${leaves.length} leaf input(s) for ${body.row_ids.length} row id(s)`);
    }
    return leaves;
  }

  protected holdsNothing(head: CheckpointHead, body: CheckpointSignedBody): void {
    const leaves = this.leavesById.get(head.id);
    if (!leaves) return;
    for (const [i, id] of body.row_ids.entries()) if (leaves[i] !== null && leaves[i] !== undefined) this.unholding.set(id, head.chain);
  }
}
