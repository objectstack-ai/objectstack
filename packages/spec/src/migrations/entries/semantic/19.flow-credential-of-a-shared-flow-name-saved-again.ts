// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A flow credential belongs to one flow of one package. One saved before that,
// under a flow name two packages hold, is refused until it is saved again. A
// structured TODO, not a D2 conversion: only the flow's author has the value.
export const entry: SemanticMigration = {
  id: 'flow-credential-of-a-shared-flow-name-saved-again',
  surface:
    'A stored flow credential (the inbound hook secret of a flow\'s start node, `config.secret`, or the '
    + '`config.signingSecret` of an `http` node) that was saved by an earlier release, of a flow whose name two or '
    + 'more packages hold at the first boot after the upgrade, a disabled package included, or that a package '
    + 'since removed held. An installed package\'s flow with a literal in its source is reached too, where such a '
    + 'credential was saved under its name. Not reached: any other flow whose name one package holds, and a start '
    + 'node that names its secret in the environment (`config.secretRef`).',
  replacement:
    'Set the credential again on each such flow and save it, in Studio or with '
    + '`PUT /api/v1/meta/flow/NAME?package=PACKAGE_ID`, once per package whose flow uses it (for an '
    + 'installed package\'s flow, into its customization package). Save it empty where the flow needs none. Nothing in a package source changes.',
  reason:
    'Two packages may each hold a flow of one name (ADR-0150 D4), and a flow credential belongs to one flow of '
    + 'one package. One saved by an earlier release does not say which, so it is refused under such a name and '
    + 'never guessed. ⛔ NOT losslessly convertible: only the author has the value.',
  acceptanceCriteria:
    'A boot after the credentials are saved again logs no `[Automation] flow \'NAME\' of package \'…\' … cannot be used` warning. '
    + 'A signed post to each such flow\'s inbound hook answers 202, and an `http` node with a signing secret '
    + 'sends its request signed. Until the credential is saved again the post answers 503, the `http` node fails '
    + 'its run without sending, and saving or publishing the flow without the credential answers '
    + '`409 RESOURCE_CONFLICT`; each names the flow and says to save the credential again.',
};
