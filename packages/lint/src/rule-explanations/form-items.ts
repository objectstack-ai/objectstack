// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Form items (`validate-form-items.ts`, ADR-0159) ───────────────────────────

export const FORM_PUBLIC_ADDRESS_TAKEN_EXPLANATION: RuleExplanation = {
  rule: 'form-public-address-taken',
  covers: 'why two forms cannot share one public address',
  paragraphs: [
    'A public form answers at `/forms/<slug>`, the slug its `sharing.publicLink` names. Two forms on one ' +
      'address answer one of them, and nothing says which: the anonymous doors take the first form that ' +
      'is open there, so a second form can take over an address an administrator thinks is closed.',
    'A form HOLDS an address while its `sharing.publicLink` names it, switched on or off: a form that ' +
      'keeps its link with `enabled: false` or `allowAnonymous: false` still holds it, so a successor on ' +
      'the same address is refused until the retired form\'s link is cleared. The forms read are every ' +
      'authored `form` item and every form an old `view` shape carries (a container\'s `form`, a ' +
      '`formViews` entry, a `viewKind: \'form\'` item), under the names they are served as.',
    'Only an authored `form` left OPEN on a held address is refused; a closed form is never refused, and ' +
      'two old-shape forms on one address keep today\'s behaviour. The runtime `form` write door refuses ' +
      'the same save with `409 FORM_ADDRESS_TAKEN`. To clear it, give the form another public link, or ' +
      'clear the link of the form that holds the address.',
  ],
};

export const FORM_CONSUMER_LESS_EXPLANATION: RuleExplanation = {
  rule: 'form-consumer-less',
  covers: 'what counts as a consumer of a form',
  paragraphs: [
    'A `form` item is a named form with a consumer (ADR-0159 D1): a public link (`sharing.publicLink`), ' +
      'or an action of `type: \'form\'` whose `target` is the form\'s name. A form with neither is reached ' +
      'by nothing: it installs and steers nothing. A record create or edit form is not a `form` item; it ' +
      'is the object\'s `fieldGroups`.',
    'Not raised for an item that declares `overrides`: an override with no link over a base form that has ' +
      'a consumer is what keeps that address closed, and removing it would re-open the base\'s form. The ' +
      'rule is a warning. To clear it, give the form a public link, open it from an action of type `form`, ' +
      'or remove it.',
  ],
};

export const FORM_OBJECT_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'form-object-outside-closure',
  covers: 'which objects a form may bind',
  paragraphs: [
    'A `form` item submits into the one object its `object` names (ADR-0159 D2). Under a stated package ' +
      'scope that object must be inside the package\'s closure: its own objects, the objects of the ' +
      'packages its manifest declares in `dependencies`, and platform objects — the closure a list view\'s ' +
      'object is judged against. A form bound outside it installs into a deployment where the object may ' +
      'not exist, and its public submit has nowhere to write.',
    'An object of the form\'s own package that is still a draft is refused under this id too, and the message says so: ' +
      'publish the object before the form, or together with it.',
    'To clear it for any other object, bind the form to an object inside the closure, or declare a dependency on the ' +
      'package that ships the object in the `dependencies` of the written package\'s manifest. A save, a publish and a ' +
      'restore of the form judge it; `os validate`, `os build` and `os lint` do not, because the object may come from a ' +
      'package they do not load.',
  ],
};

export const FORM_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'form-object-unknown',
  covers: 'why a form must bind an object that exists',
  paragraphs: [
    'A `form` item submits into the one object its `object` names (ADR-0159 D2). Judged against the whole ' +
      'collection a runtime write is judged against, the object is not a published object of the deployment ' +
      '(a draft does not count), so the form has nothing to render and its submit nothing to write into.',
    'To clear it, bind the form to an object that exists, or publish the object before the form or together with it.',
  ],
};

// ── Form overrides (`validate-form-override-base.ts`, ADR-0159 D7-b) ─────────

export const FORM_OVERRIDE_BASE_SHIPS_NO_FORM_EXPLANATION: RuleExplanation = {
  rule: 'form-override-base-ships-no-form',
  covers: 'why a form override must name a form its base ships',
  paragraphs: [
    'An item that declares `overrides: { package, basedOn }` replaces the base package\'s form of the same ' +
      'name (ADR-0146 D2). The protocol-19 upgrade moves every such item from `views:` to `forms:` whatever ' +
      'its body, because it cannot read the base, and a link-less override over a linked base form is what ' +
      'keeps that form\'s public address closed (ADR-0159 D7-b).',
    'Where the artifact carries the base, `os validate` reads whether the base ships a form of the name in ' +
      'either type: a `forms:` item, or a form one of its `views:` bodies carries (a container\'s `form`, a ' +
      '`formViews` entry, a `viewKind: \'form\'` item). An override of a form the base ships in neither is an ' +
      'error, the grade the override write gate gives a declaration of an item its base does not ship ' +
      '(`declared_package_ships_no_such_item`). A base the artifact does not carry is judged by the publish ' +
      'door against the installed base.',
    'To clear it, remove the item: no address depends on an override of a form the base does not ship, and ' +
      'a record form\'s layout belongs to the object\'s `fieldGroups`. Or correct the name to a form the base ' +
      'ships.',
  ],
};

// ── Required field in a user-gated section (`validate-required-in-gated-section.ts`) ──

export const FORM_REQUIRED_IN_GATED_SECTION_EXPLANATION: RuleExplanation = {
  rule: 'form-required-in-gated-section',
  covers: 'why a required field cannot be hidden from some users',
  paragraphs: [
    'The record save judges the object\'s own field definitions and never reads a form. A form section ' +
      'can carry a `visibleWhen` predicate, and on a signed-in form route that predicate can read who the ' +
      'user is. When such a section holds a field the object requires with no default, every user ' +
      'the predicate hides it from gets a form they cannot create a record with: the hidden section is ' +
      'skipped, the insert goes out without the field, and the server refuses it naming a field that is not ' +
      'on their screen. An edit of a record that already holds the value is not refused: an update may leave ' +
      'a required field alone. ' +
      'A section member written as `{ field, visibleWhen }` carries its own predicate, evaluated with the same ' +
      'scope, so the same field behind an entry gated on the user is refused the same way, and such an entry ' +
      'does not count as placing the field where every user can fill it.',
    'The rule does not decide whether the section really hides for someone: that depends on who opens the ' +
      'form. It refuses the combination of a required field and a predicate the object\'s own field rule ' +
      'cannot restate. A predicate over the record (`record`, `previous`, `parent`, a bare field) can be ' +
      'restated as the field\'s own `requiredWhen` over the same condition, which the server enforces, so it is not refused here; write it that way rather than as a plain `required`, which fails the same way for a record the predicate hides. ' +
      'Roots fenced: current_user, user, ctx, os. `app` and `page` are not bound on a form route, so a ' +
      'predicate reading them fails open and shows the section; `features` is refused on every form ' +
      'predicate at parse.',
    'A field counts as required when it declares `required: true`, no non-empty `defaultValue`, no ' +
      'choice option marked `default: true`, and is not `readonly`, `system` or computed (`formula`, ' +
      '`summary`, `autonumber`). A field the form fills through its `defaults`, or also places in a section ' +
      'not gated on the user (by the section or by its own entry), is not refused. A section that takes its ' +
      'members from a field group (`group`) is not read. To clear it, pick one: move the field to a section ' +
      'with no predicate on the user; drop the section\'s or the entry\'s predicate (to withhold data from ' +
      'some users, declare field-level security on a permission set, which the server enforces); give the ' +
      'field a value every submission carries (a `defaultValue`, or an entry in the form\'s `defaults`); or ' +
      'remove `required` from the field. A `requiredWhen` is no fix: it cannot read the user, so a record it ' +
      'matches is still refused for a user the predicate hides the field from.',
  ],
};
