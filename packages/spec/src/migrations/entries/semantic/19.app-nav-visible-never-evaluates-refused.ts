// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46879. Notice only: no key is removed and no D2 conversion exists, because
// which condition the author meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'app-nav-visible-never-evaluates-refused',
  surface:
    'The `visible` condition of an app navigation entry (`navigation[]`, `areas[].navigation[]` and every `children`) that '
    + 'parses but that the engine refuses on every evaluation: value types that never fit together (`1 + "x" > 2`, '
    + '`data.?total > 1`), a function the engine does not register, or `has()` over anything but a field selection. '
    + '`os validate` / `lint` / `build` and an app saved or published through the metadata doors now refuse it, as '
    + '`visibility-predicate-type-fault`, `visibility-predicate-unknown-function` or `visibility-predicate-has-argument`',
  replacement:
    'Write a condition that evaluates. Compare values of one type. For a field of the entry\'s `dataSource` that may be '
    + 'missing, write `has(data.total) && data.total != null && data.total > 1` in place of `data.?total > 1`. Call a '
    + 'registered function, or test the viewer: `\'org_admin\' in current_user.positions`. If the entry should show for '
    + 'everyone, leave `visible` out',
  reason:
    'The console hides an entry whose condition cannot be evaluated, so such an entry was hidden from every viewer, its '
    + 'author included, and nothing said so when it was saved. The other places that take a condition already refused '
    + 'these texts. Only what is certain from the text is refused: a fault that depends on the viewer or on the data is '
    + 'not. Stored metadata is not rewritten or refused at boot; the next save or publish of an app that carries such a '
    + 'condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no visibility-predicate-* error on an app; a save or publish of every app the package carries '
    + 'succeeds, and each entry shows for the viewers its condition names.',
  relevantWhen: { kind: 'stack-declares', keys: ['apps'] },
};
