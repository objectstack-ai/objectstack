/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useState } from 'react';
import { useDataInvalidation } from '@object-ui/react';

/** Where a reader's last read stands: under way, failed, or answered (nothing asked counts as answered). */
export type ReadStanding = 'pending' | 'failed' | 'answered';

/**
 * A number for a fetch effect's dependencies that moves when a FAILED read is
 * to be asked again: the connection notice's Retry reached the server, and
 * said so by declaring all data changed (objectstack#44398). What was answered
 * stays as it is.
 *
 * It listens from the mount on, not from the failure on (objectstack#45733).
 * Retry can be answered while this read is still coming back with its failure,
 * or between the failure's drawing and the effect that would subscribe; a
 * reader that listened only once it had failed missed both and stayed failed.
 * A change heard while the read is under way is therefore kept until it ends:
 * failed, it is asked once more; answered, the change is spent.
 */
export function useReadAgain(name: string, standing: ReadStanding): number {
  const heard = useDataInvalidation(name);
  const [spent, setSpent] = useState(heard);
  const [again, setAgain] = useState(0);
  if (standing !== 'pending' && spent !== heard) {
    setSpent(heard);
    if (standing === 'failed') setAgain(again + 1);
  }
  return again;
}
