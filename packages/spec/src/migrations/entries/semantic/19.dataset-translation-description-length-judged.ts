// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the translated dataset member description that is
// held to the 500 characters of the description itself (#48237). Notice only: no
// key is removed and no D2 conversion exists, because what to cut is the
// author's to say. A stored bundle keeps loading.
export const entry: SemanticMigration = {
  id: 'dataset-translation-description-length-judged',
  surface:
    'the translated description of a dataset\'s dimension or measure over 500 characters: '
    + '`datasets.DATASET.dimensions.MEMBER.description` and `datasets.DATASET.measures.MEMBER.description` in a '
    + 'translation bundle. `os validate`, `os lint`, `os build` and a translation publish now refuse it with '
    + '`dataset-translation-description-too-long` (422 INVALID_METADATA at the publish)',
  replacement:
    'Shorten the translation to one or two sentences, at most 500 characters. What the dataset as a whole covers goes '
    + 'in `datasets.DATASET.description`, which has no such limit. The error names the language, the dataset and the '
    + 'member',
  reason:
    'The description as written was already held to 500 characters; its translation was not. A longer one passed every '
    + 'check and then made the whole dataset "not found" for readers of that language. It is left out at run time now, '
    + 'so those readers see another text in its place.',
  acceptanceCriteria:
    'os validate reports no dataset-translation-description-too-long error, and an assistant asked in each translated '
    + 'language describes the measure in that language.',
  relevantWhen: { kind: 'stack-declares', keys: ['translations'] },
};
