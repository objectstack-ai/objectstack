// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Permission Protocol Exports
 * 
 * Fine-grained Access Control
 * - Permission Sets (CRUD + Field-Level Security)
 * - Sharing Rules (Record Ownership)
 * - Row-Level Security (RLS - PostgreSQL-style)
 *
 * [ADR-0105 D11] Territory Management was removed (enforce-or-remove, ADR-0049):
 * the schemas had no runtime object, stack field, or resolver. Matrix
 * requirements are served today by multi-position × business-unit anchoring; a
 * generalized dimension-security module will arrive with its own ADR.
 */

export * from './permission.zod';
export * from './permission-set-owner-binding';
// [ADR-0168 D3.3] The customer's difference on an app's permission set (`permission_extension`).
export * from './permission-extension.zod';
// [ADR-0168 D3.3] The adjustment door's contract: the edited set in, the composed set and its holders out.
export * from './set-adjustment-door.zod';
// [ADR-0168, epic phase 2] The access-impact door's contract: a proposed change in, who loses or gains what out.
export * from './access-impact.zod';
export * from './permission.metadata-form';
export * from './capabilities';
export * from './high-privilege';
// [objectstack#41281] Which stored direct grant the platform maintains (never a personal exception).
export * from './system-grant';
export * from './public-form';
export * from './explain.zod';
// [ADR-0117 D6] The company-coverage door's request: units and people in, the companies their posts cover out.
export * from './company-coverage.zod';
export * from './sharing.zod';
export * from './sharing.metadata-form';
// [ADR-0172 D4] Which field of an object a sharing rule may read a record's business unit from.
export * from './record-unit-field';
// [ADR-0142 D1/D2] The ownership queue: a named set of people records sit in.
export * from './queue.zod';
export * from './rls.zod';
export * from './tenancy-posture';
export * from './tenant-layer0-verdict';
