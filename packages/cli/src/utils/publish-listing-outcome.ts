// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether `os package publish` got the listing it asked for.
 *
 * `--submit` asks for a review and `--auto-approve` for an approval. The
 * control plane can store the version and do neither: it ignores both for a
 * package whose visibility is not `marketplace`, and turns an approval into a
 * review where a person has to sign off. It answers 2xx either way, so the
 * listing status it reports is the only evidence, and a workflow reads only
 * the exit code.
 */

export interface ListingRequest {
  submit: boolean;
  autoApprove: boolean;
  /** The `listing_status` the control plane reported for the stored version. */
  status: string | undefined;
  /** The package's visibility, when it is known. */
  visibility: string | undefined;
  version: string;
}

/**
 * The error for a stored version that did not get the review or approval it
 * was published with; `undefined` when it did, or when neither was asked for.
 * An approved version needs no review, so it also satisfies `--submit`.
 */
export function listingShortfall({ submit, autoApprove, status, visibility, version }: ListingRequest): string | undefined {
  if (!submit && !autoApprove) return undefined;
  if (status === 'approved' || (!autoApprove && status === 'pending_review')) return undefined;
  const asked = autoApprove ? 'approved (`--auto-approve`)' : 'submitted for review (`--submit`)';
  const reported = status === undefined
    ? 'the control plane reported no listing status'
    : `its listing status is \`${status}\``;
  return `Version ${version} is stored, but it was not ${asked}: ${reported}. ${nextStep(status, visibility)}`;
}

/** What to do with the stored version. Publishing its number again is refused, so that is never the advice. */
function nextStep(status: string | undefined, visibility: string | undefined): string {
  if (status === 'pending_review') return 'It waits for a platform admin to approve or reject it; do not publish it again.';
  if (status === undefined) return 'Check the version on the control plane before you publish again.';
  if (visibility !== undefined && visibility !== 'marketplace') {
    return `The package's visibility is \`${visibility}\`, and only a \`marketplace\` package is listed: `
      + 'publish a new version with `--visibility marketplace` added.';
  }
  return 'The marketplace does not show it. Submit the stored version '
    + '(POST /cloud/packages/:id/versions/:vid/submit), or publish a new version.';
}
