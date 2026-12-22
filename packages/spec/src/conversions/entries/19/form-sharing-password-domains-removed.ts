// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection, mapViewPayloads } from '../../walk.js';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '../../../ui/assembled-views.zod.js';
import { type Dict, isDict, stripKeys } from '../shared.js';

/**
 * `sharing.password` and `sharing.allowedDomains` leave a form's sharing
 * block (ADR-0049 enforce-or-remove; maintainer ruling 2026-12-11: remove
 * both). A public form is served to an anonymous caller, so the form doors
 * judge no password and no email domain: a form's public access is its
 * address, `enabled`, `allowAnonymous` and `expiresAt`, and nothing else. A
 * password on a shared record is a share link's.
 *
 * Authoring refuses both keys by their `retiredKey()` tombstones
 * (`ui/sharing.zod.ts`). Deleting is the whole edit: the form keeps its
 * address, its switches and its expiry exactly as written.
 *
 * **Reach: the `sharing` block of every FORM payload**, as
 * `form-view-modal-size-removed`: {@link mapViewPayloads} (`form`,
 * `formViews.*`, a form view item's `config`, a flattened form overlay), the
 * assembled-manifest `viewItems` channel ({@link ASSEMBLED_VIEW_ITEMS_KEY}),
 * and a `forms[]` item (ADR-0159), whose body keys are the form view's by
 * reference. A list payload is never judged, and a `sharing` that is not an
 * object is left for the parse.
 *
 * The schema accepted both keys through 19.0.0 and a metadata save persists
 * forms, so a stored row CAN carry them. **Retired from the load path from
 * day one**: a live author meets the parse's prescription, and this entry
 * serves stored-row rehydration, assembled artifacts and
 * `os migrate meta --from 19.0`. Idempotent by construction (`stripKeys`).
 *
 * Applies AFTER `view-forms-to-form-items` (ADR-0159 D7), as the form view's
 * other deletes do: the move hands each form a source authors in `views[]` to
 * `forms[]`, where this entry deletes the keys, and its notice names the
 * address the form stands at on 19.
 *
 * Its D3 entry is `ui-form-sharing-password-domains-retired`.
 */
const RETIRED_SHARING_KEYS = ['password', 'allowedDomains'] as const;

const formSharingPasswordDomainsRemoved: MetadataConversion = {
  id: 'form-sharing-password-domains-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface:
    'view.form.sharing.password / view.form.sharing.allowedDomains / form.sharing.password / '
    + 'form.sharing.allowedDomains',
  summary:
    'form `sharing.password` and `sharing.allowedDomains` removed (a public form is served to anonymous '
    + 'callers, so its access is its address, `enabled`, `allowAnonymous` and `expiresAt`; a password on a '
    + 'shared record is a share link\'s). Both keys are deleted; the rest of the sharing block is kept as '
    + 'written',
  apply(stack, emit) {
    const convertForm = (form: Dict, path: string): Dict => {
      const sharing = form.sharing;
      if (!isDict(sharing)) return form;
      const stripped = stripKeys(sharing, RETIRED_SHARING_KEYS, emit, `${path}.sharing`);
      return stripped === sharing ? form : { ...form, sharing: stripped };
    };
    const withViews = mapViewPayloads(stack, (payload, kind, path) =>
      kind === 'form' ? convertForm(payload, path) : payload);
    const withViewItems = mapCollection(withViews, ASSEMBLED_VIEW_ITEMS_KEY, (item, path) => {
      if (item.viewKind !== 'form') return item;
      if (isDict(item.config)) {
        const config = convertForm(item.config, `${path}.config`);
        return config === item.config ? item : { ...item, config };
      }
      // A flattened form overlay — the body IS the payload. A present but
      // malformed `config` is neither shape and is left for the parse.
      return item.config === undefined ? convertForm(item, path) : item;
    });
    // A `form` item's body sits at its top level (ADR-0159: no `config` wrapper).
    return mapCollection(withViewItems, 'forms', convertForm);
  },
  fixture: {
    before: {
      // As `form-view-modal-size-removed`'s fixture: written over the surfaces
      // a form stands at once `view-forms-to-form-items` (ordered first) has
      // run, so `views[]` holds a list payload only, which is never judged.
      views: [
        { name: 'fsp_case.all', object: 'fsp_case', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } },
      ],
      viewItems: [
        // An assembled flattened form overlay — the body IS the payload.
        {
          name: 'fsp_case.side',
          object: 'fsp_case',
          viewKind: 'form',
          sharing: { enabled: true, allowAnonymous: true, publicLink: 'case-side', password: 'p' },
        },
        // An assembled form item record: the payload is `config`.
        {
          name: 'fsp_case.peek',
          object: 'fsp_case',
          viewKind: 'form',
          config: { sharing: { enabled: false, allowedDomains: ['example.com'] } },
        },
      ],
      forms: [
        // Both keys go; the address, switches and expiry ride through.
        {
          name: 'fsp_case.intake',
          object: 'fsp_case',
          sections: [{ fields: ['subject'] }],
          sharing: {
            enabled: true,
            allowAnonymous: true,
            publicLink: 'case-intake',
            expiresAt: '2030-01-01T00:00:00Z',
            password: 'p',
            allowedDomains: ['example.com'],
          },
        },
        // A sharing block without either key rides through by reference.
        { name: 'fsp_case.open', object: 'fsp_case', sharing: { enabled: true, allowAnonymous: true, publicLink: 'case-open' } },
        // A form without a sharing block rides through.
        { name: 'fsp_case.plain', object: 'fsp_case', title: 'Plain' },
      ],
    },
    after: {
      views: [
        { name: 'fsp_case.all', object: 'fsp_case', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } },
      ],
      viewItems: [
        {
          name: 'fsp_case.side',
          object: 'fsp_case',
          viewKind: 'form',
          sharing: { enabled: true, allowAnonymous: true, publicLink: 'case-side' },
        },
        { name: 'fsp_case.peek', object: 'fsp_case', viewKind: 'form', config: { sharing: { enabled: false } } },
      ],
      forms: [
        {
          name: 'fsp_case.intake',
          object: 'fsp_case',
          sections: [{ fields: ['subject'] }],
          sharing: {
            enabled: true,
            allowAnonymous: true,
            publicLink: 'case-intake',
            expiresAt: '2030-01-01T00:00:00Z',
          },
        },
        { name: 'fsp_case.open', object: 'fsp_case', sharing: { enabled: true, allowAnonymous: true, publicLink: 'case-open' } },
        { name: 'fsp_case.plain', object: 'fsp_case', title: 'Plain' },
      ],
    },
    // One per key: the overlay's `password`, the record's `allowedDomains`,
    // and `intake`'s two. `open`, `plain` and the list emit none.
    expectedNotices: 4,
  },
};

export { formSharingPasswordDomainsRemoved };
