// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineForm } from '@objectstack/spec';

/**
 * The PUBLIC web-to-lead form (ADR-0056 Option A), a `form` item (ADR-0159).
 *
 * `sharing.allowAnonymous: true` + a `publicLink` slug wires the anonymous
 * REST endpoints automatically:
 *
 *   GET  /api/v1/forms/contact-us          → resolved form + whitelisted schema
 *   POST /api/v1/forms/contact-us/submit   → INSERT a showcase_inquiry
 *
 * The submit route DERIVES authorization from this declaration — a narrow
 * `publicFormGrant: { object: 'showcase_inquiry' }` — so it works even though
 * the showcase boots with secure-by-default auth, and WITHOUT any
 * `guest_portal` profile. Only the `sections[].fields` below are accepted on
 * submit; `status` / `source` are stamped server-side by the guest-defaults
 * hook (`hooks/index.ts`). The whitelist below is the authoritative "what the
 * public may set"; everything else is stripped server-side.
 */
export const InquiryContactForm = defineForm({
  name: 'showcase_inquiry.contact',
  object: 'showcase_inquiry',
  type: 'simple',
  sections: [
    {
      name: 'tell_us_about_yourself',
      label: 'Tell us about yourself',
      columns: 1,
      fields: [
        { field: 'name', required: true },
        { field: 'email', required: true },
        { field: 'company' },
        { field: 'message', required: true },
      ],
    },
  ],
  sharing: {
    enabled: true,
    allowAnonymous: true,
    publicLink: '/forms/contact-us',
  },
  submitBehavior: {
    kind: 'thank-you',
    title: 'Thanks!',
    message: 'We received your message and a specialist will reach out shortly.',
  },
});
