// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44106] The scenarios of a group of companies, each with where it is proven.
//
// Numbers and names are the card's. A scenario is one of three:
//   HERE       a case of group-scenarios-44106.dogfood.test.ts carries its number;
//   there(…)   a case of another file proves it: the file, and the exact title.
//              The test reads the file and is red when the title is gone;
//   cannot(…)  the platform does not do it: the reason, for an administrator.
// What the card had not looked at has the same three, and `outside(…)` for what
// the platform has no part in. A note says what a row does not show, or where
// the rest of it is.
//
// To add one: a line here, and for HERE a case that says `proves('<key>', …)`.

export interface Case { file: string; title: string }
export type Proof = { here: true } | { there: Case[] } | { cannot: string } | { outside: string };
export interface Scenario { key: string; name: string; proof: Proof; note?: string }

const HERE: Proof = { here: true };
const there = (...cases: Array<[file: string, title: string]>): Proof =>
  ({ there: cases.map(([file, title]) => ({ file: `${file}.dogfood.test.ts`, title })) });
const cannot = (reason: string): Proof => ({ cannot: reason });
const outside = (reason: string): Proof => ({ outside: reason });

const WAYS = 'record-ways-by-company-44098';
const EVERY_WAY = 'two companies: every way gives what the rule gives';
const DEFAULT = 'own-company-default-46270';
const DEFAULT_OF_TWO = '⭐ with two, the other company reads a customer and cannot change it, and does not see a quote or an order';
const DEPTH = 'company-depth-44094';
const STAMP = 'owning-company-stamp-44081';

const scenario = (no: number, name: string, proof: Proof, note?: string): Scenario => ({ key: String(no), name, proof, ...(note ? { note } : {}) });

export const SCENARIOS: Scenario[] = [
  scenario(1, 'Customers of each company hidden from the others', there([WAYS, EVERY_WAY], [DEPTH, 'every door agrees with the plain calculation'])),
  scenario(2, 'Customers read by the whole group, changed by the own company only', there([DEFAULT, DEFAULT_OF_TWO])),
  scenario(3, 'Shared customer, but quotes, contracts, invoices for the own company only',
    there([DEFAULT, DEFAULT_OF_TWO], [STAMP, 'an account the group shares keeps its company; its quotes take the seller\'s, its contacts take the account\'s']),
    'Whole only with the story here: its step 2 has the quotes and their lines, its step 4 the order and the invoice.'),
  scenario(4, 'Only some customers shared with the group', HERE),
  scenario(5, 'Two companies work on one deal; the other sees this one document', HERE),
  scenario(6, 'Rep sees own, manager the company, head office all', there([WAYS, EVERY_WAY])),
  scenario(7, 'Departments of one company hidden from each other', HERE),
  scenario(8, 'Reads the company\'s, changes only own', HERE),
  scenario(9, 'Products shared, a price list per company', HERE),
  scenario(10, 'Objects without an owner apart by company',
    cannot('A record gets its company from its owner. An object whose records have no owner records no company, so nothing says whose a record is. Give the object an owner.')),
  scenario(11, 'One person with posts in two companies', HERE),
  scenario(12, 'Head-office finance and audit read all, change nothing', there([WAYS, EVERY_WAY])),
  scenario(13, 'A shared centre serves some of the companies', HERE),
  scenario(14, 'A parent company sees its subsidiaries, not the reverse', HERE),
  scenario(15, 'A manager whose report sits in another company', HERE),
  scenario(16, 'A temporary secondment', HERE),
  scenario(17, 'A person moves to another company', HERE),
  scenario(18, 'An account in no unit, AI accounts too',
    { ...HERE, ...there([DEFAULT, DEFAULT_OF_TWO], [DEPTH, 'an agent whose own sets say `company` is held to the companies of the units the person belongs to'],
      ['post-companies-44093', 'a person in no unit covers nothing by a right without one, an administrator of the organization included']) },
    'The case here asks a person. That an AI account in no unit gets nothing either is read in the code: the agent of the second file acts for a person who has a unit.'),
  scenario(19, 'An external customer in the portal', HERE),
  scenario(20, 'A subsidiary\'s own administrator', HERE),
  scenario(21, 'A new record gets its company',
    there([STAMP, 'the owner\'s company, and from there the documents made out of the record'], [STAMP, 'an invoice the head office makes from an order takes the order\'s company'])),
  scenario(22, 'A record moves to another company',
    there(['move-company-44086', 'the preview counts the details by company and changes nothing; the move changes the named record only'],
      ['move-company-44086', 'without the transfer grant the record stays, however the move is asked for'])),
  scenario(23, 'An approval goes to the record\'s company',
    there(['approval-approvers-by-company-44096', '⭐ South\'s quote goes to South\'s manager; East\'s is not asked, cannot open the record and is refused'])),
  scenario(24, 'A rule to a position gives the record\'s company only',
    there(['sharing-rule-within-company-46271', 'a record of East is refused to the holder at South, and one of South to the holder at East; a rule without the option refuses neither'])),
  scenario(25, 'A record cannot be filed under a company one does not reach',
    there(['name-only-reached-company-46272', 'a create: the own company is stored, another is refused with a sentence that names none'])),
  scenario(26, 'A public queue per company', HERE),
  scenario(27, 'An approver reads what waits for them',
    there(['approval-approvers-by-company-44096', '⭐ South\'s quote goes to South\'s manager; East\'s is not asked, cannot open the record and is refused'])),
  scenario(28, 'List, search, report, export, print, attachments, comments agree', there([WAYS, EVERY_WAY])),
  scenario(29, 'Recycle bin, audit log and outbound push by company',
    cannot('The recycle bin, the audit log and the right to set up a webhook belong to the whole organization: who holds one of them holds it for the records of every company. Give them to few people. One webhook can be limited to the records of one company.')),
  scenario(30, 'A total on a shared customer for one company only',
    cannot('A total is one number stored on the customer. It adds up the documents of all companies, and everybody who reads the customer reads it. Do not put one on a shared customer.')),
  scenario(31, 'Single fields for one company only',
    cannot('A field is shown or hidden for a person by their permission sets, on every record alike. The company of the record is not asked.')),
  scenario(32, 'One company\'s customers open, the other\'s closed', HERE),
  scenario(33, 'A one-company customer sees no change at the platform upgrade', HERE,
    'With one company the group\'s settings answer as the plain ones, and both as the rules say. An older version of the platform is not asked.'),
  scenario(34, 'Old records at the second company', HERE,
    'The case calls the part of the platform that does the run, not the command `os migrate owning-companies`.'),
  scenario(35, 'Kept apart whatever the permissions say',
    cannot('Each default, permission set, sharing rule and share opens records, and none closes what another one opened. The company is recorded on a record; it is no wall. What has to be apart for certain needs an organization of its own.')),
];

/** The card's list "Not looked at yet", asked once each, and what a review added to it. */
export const LATER: Scenario[] = [
  { key: 'duplicate', name: 'Duplicate check against a record one cannot see', proof: HERE },
  { key: 'lead conversion', name: 'Lead conversion and account merge across companies', proof: outside('Both are actions of HotCRM; the platform has neither.') },
  { key: 'other owner', name: 'A record whose owner is in another company', proof: HERE },
  { key: 'two companies', name: 'The company of a new record of a person with two', proof: HERE },
  { key: 'tasks', name: 'Contacts, tasks and events on a shared customer', proof: HERE },
  { key: 'back to one', name: 'From two companies back to one',
    proof: there([DEFAULT, 'the next request follows the units: back to one company, and "own company" is everyone again']) },
  { key: 'scheduled', name: 'Scheduled exports and subscribed reports', proof: outside('The platform sends no report and no export on a schedule. An export a person asks for is scenario 28.') },
  { key: 'notices', name: 'Record names in notices and mentions', proof: HERE },
  { key: 'recent items', name: 'Record names in recent items', proof: outside('The list the interface keeps of what a person opened. The server puts nothing on it.') },
  { key: 'search', name: 'Record names in global search', proof: there([WAYS, EVERY_WAY]) },
  { key: 'import', name: 'A company named in an import',
    proof: there(['name-only-reached-company-46272', 'an import by a person of East: the row of South fails, and the dry run says the same']) },
  { key: 'forecasts', name: 'Objects that sum up, such as forecasts', proof: outside('Forecasts are HotCRM\'s. A total the platform stores is scenario 30.') },
  { key: 'modify all', name: 'Modify All where the own company changes, beside a policy that says which records', proof: HERE },
];
