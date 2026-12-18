// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

export * from './identity.zod';
export * from './protocol';
export * from './position.zod';
// [ADR-0168 D3.2] The customer's difference on an app's position (`position_extension`).
export * from './position-extension.zod';
export { positionForm } from './position.metadata-form';
export * from './organization.zod';
export * from './scim.zod';
export * from './eval-user.zod';
// #3723 / ADR-0108 — the closed membership-role vocabulary, read by both
// gatekeepers (better-auth's role registry and the `sys_invitation` /
// `sys_member` role selects). Organization grade only; capability = position.
export * from './membership-role';
// ADR-0108 D1 — the fourth fact beside the three above: which membership grade
// reaches which better-auth organization endpoint, and the action sugar lowered
// from it. Reach, not authority; never merged into the name list.
export * from './membership-reach';
// ADR-0105 D8 — which issuer grade may invite as which membership role: the
// table the invitation role cap enforces and the invite dialog's role picker
// offers from. One table, two readers; the cap stays the authority.
export * from './invitation-role-grant';
