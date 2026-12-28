// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A rule's source with its walked-collection reads spelled as plain ones, for
 * the meta-tests that scan a rule for the keys it reads off a receiver:
 * `subjectCollection(stack, 'views')` reads `stack.views` (`subject-reads.ts`).
 */
export function withPlainReads(source: string): string {
  return source
    .replace(/\bsubjectCollection\((\w+), '(\w+)'\)/g, '$1.$2')
    .replace(/\bsubjectExtensions\((\w+)\)/g, '$1');
}
