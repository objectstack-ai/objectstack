// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7 "The check"] The check when an approval
 * opens, read off the approval's definition at its first request.
 *
 * The judge itself lives in `@objectstack/metadata-core`
 * (`approval-opening.ts`), because the authoring rule
 * `validateApprovalClosedStates` (`@objectstack/lint`) asks the same
 * conditions at every authoring door, and one copy of the judge is what keeps
 * the two from disagreeing (maintainer ruling 7253749311 on #37766). The
 * first request reads the engine asynchronously, so it calls
 * {@link judgeApprovalOpening}; this module keeps the plugin's import path.
 */

export {
  allNodes,
  closedValuesOf,
  judgeApprovalOpening,
  type BetweenNode,
  type OpeningCheckInput,
  type OpeningCheckSource,
  type OpeningFlow,
  type OpeningFlowBody,
  type OpeningFlowEdge,
  type OpeningFlowNode,
  type OpeningGap,
  type OpeningJudgement,
} from '@objectstack/metadata-core';
