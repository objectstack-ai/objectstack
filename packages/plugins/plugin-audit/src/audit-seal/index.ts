// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0154 — the audit ledger's tamper evidence: the pure core (canonical
 * form, commitments, seed salts, Merkle tree, signed bodies), which reads and
 * writes no storage, and the live verifier built on it (`verifier.ts`, D9),
 * which only reads, with the offline check of its proof bundle (`bundle.ts`). The sealer (`sealer.ts`) and the default signer
 * (`signer.ts`) stay inside the package and are not re-exported here.
 */

export { canonicalJson, canonicalJsonBytes, CanonicalJsonError } from './jcs.js';
export type { CanonicalJsonOptions } from './jcs.js';
export {
  AUDIT_SEAL_CANON_VERSION,
  AUDIT_SEAL_TYPE_RULES,
  canonicalDatetime,
  canonicalValue,
  CanonicalFormError,
  canonRuleOf,
  commitValue,
  inLeafOrder,
  leafHash,
  leafInput,
  rowIdOf,
  sealedColumnSet,
  unsealableColumns,
} from './canonical.js';
export type {
  AuditSealCanonRule,
  ColumnSaltOf,
  SealedColumnSet,
  SealedFieldType,
  SealedFieldTypes,
  UnsealableColumn,
} from './canonical.js';
export {
  AUDIT_AMENDMENT_OBJECT,
  AUDIT_CHECKPOINT_OBJECT,
  AUDIT_SEAL_SCOPE,
  AUDIT_SEAL_SECRET_HOLDERS,
  AUDIT_SEAL_SEED_BYTES,
  AUDIT_SIGNING_KEY_OBJECT,
  checkpointSeedContext,
  columnSalt,
  columnSaltsOf,
  decodeCheckpointSeed,
  encodeCheckpointSeed,
  generateCheckpointSeed,
  isAuditSealSecretCoordinate,
  SecretCoordinateBoundError,
  signingKeyContext,
} from './seed.js';
export { merkleRoot, nodeHash } from './merkle.js';
export {
  amendmentBodyFromRow,
  amendmentRow,
  AUDIT_AMENDMENT_KINDS,
  AUDIT_CHECKPOINT_KINDS,
  chainKeyOf,
  checkpointBodyFromRow,
  checkpointDigest,
  checkpointLeafHashesFromRow,
  checkpointRow,
  DEPLOYMENT_CHAIN_KEY,
  signedBodyBytes,
  SignedBodyError,
} from './signed-body.js';
export type {
  AmendmentSignedBody,
  AuditAmendmentKind,
  AuditCheckpointKind,
  CheckpointSignedBody,
  ExpiryAmendmentBody,
  RedactionAmendmentBody,
} from './signed-body.js';
export { AUDIT_PROOF_BUNDLE_FORMAT, AUDIT_PROOF_BUNDLE_PARTIAL_FORMAT, AUDIT_ROW_VERDICTS, verifyAuditLedger } from './verifier.js';
export type {
  AuditChainFault,
  AuditChainFaultKind,
  AuditChainReport,
  AuditDanglingRedaction,
  AuditProofBundle,
  AuditProofBundleCheckpoint,
  AuditProofBundleLeaf,
  AuditProofBundleObject,
  AuditRowFinding,
  AuditRowVerdict,
  AuditUncoveredRows,
  AuditUncoveredStop,
  AuditVerdictCounts,
  AuditVerifierEngine,
  AuditVerifyOptions,
  AuditVerifyReport,
} from './verifier.js';
export { AuditProofBundleError, verifyAuditProofBundle } from './bundle.js';
export type { AuditProofBundleVerifyOptions } from './bundle.js';
// D3 amended (seat ruling 6885005594): the audit seal lock an `os migrate audit-* --apply` run holds for its whole run.
export { AUDIT_SEAL_LOCK_NAME, AUDIT_SEAL_LOCK_WAIT_MS, AUDIT_SEAL_PG_LOCK_KEY, holdAuditSealLock } from './seal-lock.js';
export type { AuditSealLockEngine, AuditSealLockFinish, AuditSealLockHold, AuditSealLockHoldOptions } from './seal-lock.js';
// D7: the one redaction amendment writer, for an `os migrate` command that rewrites an app's own sealed rows.
export { RedactionAmender } from './amendment-writer.js';
export type { AuditRedactionSeal, RedactionDecision, SealedRowReader } from './amendment-writer.js';
