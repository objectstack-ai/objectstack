// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of `form-object-unknown` and
// `form-object-outside-closure` at the publish door (#47977). Notice only: no
// key is removed and no D2 conversion exists, because whether the form or the
// manifest is wrong is a choice only the author can make.
export const entry: SemanticMigration = {
  id: 'form-object-unresolved-refused',
  surface:
    'The `object` of a `form` item, when it does not resolve. A form written into a package is refused when the object '
    + 'is not one of the package\'s own, of a package its manifest declares in `dependencies`, or of the platform '
    + '(`form-object-outside-closure`): at a save, a publish, a rollback, a move into a package, a package copy and an '
    + 'unmanaged import. A write that names no package is refused when no published object of the deployment has the '
    + 'name (`form-object-unknown`). `os validate` / `lint` / `build` do not judge it, because the object may come from '
    + 'a package the command does not load',
  replacement:
    'Correct the object name, or publish the object before the form or together with it. For an object of another '
    + 'package, declare that package in the `dependencies` of the form\'s own package',
  reason:
    'Such a form was published without a word, and the person who opened it got an error. A list view and a page were '
    + 'already refused for the same reference. Stored metadata is not rewritten or refused at boot; the next write of a '
    + 'form carrying such a name is refused with the fix named.',
  acceptanceCriteria:
    'A save or publish of every form the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['forms'] },
};
