// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { definePicklist, type PicklistExtension } from '@objectstack/spec/data';

/**
 * Shared picklist demo — ONE option list that select fields on two objects
 * reference by name, instead of each field copying an `options` array
 * (Salesforce's Global Value Set, Dataverse's global choice).
 *
 * "How did they first reach us?" is asked twice in the showcase: of an account
 * (`showcase_account.lead_source`) and of a contact
 * (`showcase_contact.lead_source`), the way Salesforce shares one lead-source
 * value set across its objects. Both fields author
 * `Field.select({ picklist: 'showcase_lead_source' })`, so the two can never
 * drift apart: add a channel here and both forms offer it.
 *
 * The runtime resolves the reference at registration: each bound field is
 * served with `options` written onto it and `picklist` kept, and a write is
 * judged against that same resolved set.
 */
export const LeadSourcePicklist = definePicklist({
  name: 'showcase_lead_source',
  label: 'Lead Source',
  description: 'How a person first reached us — shared by accounts and contacts.',
  options: [
    { label: 'Website', value: 'web', color: 'blue' },
    { label: 'Referral', value: 'referral', color: 'green' },
    { label: 'Partner', value: 'partner', color: 'purple' },
  ],
});

/**
 * Picklist extension demo — the `objectExtensions` idiom applied to a list.
 *
 * An events team adds the channel it runs without editing the list it does
 * not own. The runtime APPENDS these options to `showcase_lead_source`, so
 * both bound fields are served with `trade_show` after the list's own three.
 * Additive only: re-declaring a value the list already carries is refused at
 * registration, never an overwrite.
 *
 * In a real deployment this entry ships from a second package that depends on
 * the list's owner; a customer adding a value to an INSTALLED package's list
 * writes a stored `picklist_extension` item instead (its values end in `__c`).
 */
export const EventsLeadSourceExtension: PicklistExtension = {
  extend: 'showcase_lead_source',
  options: [{ label: 'Trade Show', value: 'trade_show', color: 'orange' }],
};

export const allPicklists = [LeadSourcePicklist];
export const allPicklistExtensions = [EventsLeadSourceExtension];
