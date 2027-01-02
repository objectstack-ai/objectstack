# Evaluation Tests (evals/)

JSON fixtures in the objectui shape (`skill_name`, `evals[]`: `prompt`,
`expected_output`, `assertions`). The four assertion keys: `must_contain` (every
token is in the answer), `must_contain_any` (each group has at least one of its
tokens in it), `must_not_contain` (no token is anywhere in it) and
`must_not_contain_in_code` (no token is inside its fenced code). The files:

- `objects-fields-relationships.json` — naming, field types (`secret` vs
  `password`), relationships (junction vs multi-value lookup,
  `deleteBehavior`, on a `user` field too), validation (`state_machine`, unique **index**),
  conditional field rules, the hand lock (a `uiReadonly` status field), the
  record owner (负责人 is `owner_id`), an
  object extension placing what it brings (`place`), the `.custom` pair's
  whole arrangement (`relatedLists`, `{ list, hidden: true }`), a placed
  grid's declared total (the placing group's `amountField`) and starting lines (`initialRows`),
  a grid column the header shows or hides (a `formColumns` entry's `visibleWhen` over `parent`),
  a word for an empty number (`nullLabel`), a taxed total beside a roll-up no
  hook can change, and a related list whose rows open another
  record (`recordLink`).
- `hooks-security-seeds-datasources.json` — search mirrors via hooks,
  permission-set scopes, sharing with the business unit a record names
  (`expandAs`), an installed app's access adjusted in Setup (a
  position's sets, an object's default visibility), external datasources,
  seeds (`externalId`, CEL dynamic values).
- `group-companies.json` — a group of companies in one organization: a number
  unique per company or per organization, own-company default visibility, a
  sharing rule within the record's company, and a detail under a shared
  customer held to its own company (`withinRecordCompany` with
  `owningCompany.inheritFrom`).
- `triggers.json` — trigger cases (`should_trigger` in place of
  `assertions`): requests that should load this skill and near misses that
  should not, graded on whether the skill was loaded.
