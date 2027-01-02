// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the translated dataset member label that is held
// to the word rule of the written one (#48327). Notice only: no key is removed
// and no D2 conversion exists, because which of the two words gives way is the
// author's to say. A stored bundle keeps loading.
export const entry: SemanticMigration = {
  id: 'dataset-translation-label-synonym-judged',
  surface:
    'the translated label of a dataset\'s dimension or measure that is another member\'s synonym in that dataset: '
    + '`datasets.DATASET.dimensions.MEMBER.label` and `datasets.DATASET.measures.MEMBER.label` in a translation '
    + 'bundle. `os validate`, `os lint`, `os build` and a translation publish now refuse it with '
    + '`dataset-translation-label-is-synonym` (422 INVALID_METADATA at the publish)',
  replacement:
    'Translate the label with another word, or remove the synonym from the other member. The error names the language, '
    + 'the dataset and both members',
  reason:
    'The label as written was already refused when another member lists it as a synonym; its translation was not. It '
    + 'passed every check and then made the whole dataset "not found" for readers of that language. It is left out at '
    + 'run time now, so those readers see another label in its place.',
  acceptanceCriteria:
    'os validate reports no dataset-translation-label-is-synonym error, and dashboards in each translated language show '
    + 'the translated label.',
  relevantWhen: { kind: 'stack-declares', keys: ['translations'] },
};
