// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineForm } from '@objectstack/spec';

/**
 * PUBLIC / ANONYMOUS — Web-to-Lead, a `form` item (ADR-0159).
 *
 * Hosted at GET/POST `/api/v1/forms/web-to-lead` (+ `/submit`). An
 * unauthenticated visitor — or an `EmbeddableForm` iframe on a marketing
 * site — submits it to create a `crm_lead`. `sharing.allowAnonymous` opens
 * the public endpoint, and this declaration is also what authorizes the
 * write: the submit route derives a `publicFormGrant` on `crm_lead` from it
 * (create + read-back on that object only, ADR-0056 Option A). No
 * permission set is needed, `GuestPortalProfile` included (see its
 * comment). Only the fields in `sections` are written; the lead object's
 * field defaults fill what the form does not collect (`status`, `source`,
 * `lead_score`), and the server-managed anchors (`owner_id`,
 * `organization_id`, audit columns) are never taken from a submission.
 *
 * The name is `OBJECT.KEY` and its prefix is the form's `object`; the body is
 * at the top level, with no `data`. The lead's create and edit forms are not
 * `form` items: they lay a lead out by the object's `fieldGroups`
 * (objects/lead.object.ts).
 */
export const WebToLeadForm = defineForm({
  name: 'crm_lead.web_to_lead',
  object: 'crm_lead',
  type: 'simple',
  sections: [
    {
      name: 'contact_us',
      label: 'Contact us',
      columns: 1,
      fields: [
        { field: 'name', required: true },
        { field: 'company' },
        { field: 'email', required: true },
        { field: 'phone' },
        { field: 'title' },
      ],
    },
  ],
  sharing: {
    enabled: true,
    allowAnonymous: true,
    publicLink: '/forms/web-to-lead',
  },
});
