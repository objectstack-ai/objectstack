// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * seat-numbers — the per-lane table from a RETIRED seat number to the account whose seat it became.
 *
 * ## Why it exists
 *
 * A seat is named by its account, `LANE@ACCOUNT` (ruling record 7249169754, Q1 A): one seat per account per lane,
 * and a seat does not change hands (Q2 A). A held seat post is renamed in place, and the claims, records and
 * signatures it wrote as `LANE#N` are not re-issued (Q3 A). So after a rename one seat has two spellings on the
 * board: `LANE@ACCOUNT` on everything new, `LANE#N` on everything older. A reader that compares the two as text
 * reads the seat's own earlier work as another seat's: the round-open mutex reads clear while a second session of
 * the seat is at work, the stale-seat-post row (H38) goes quiet for the renamed post, and a dequeue the landing
 * seat asks for under its new name is refused while the pull's trailer still carries the number.
 *
 * This table is what joins the two spellings. It has two readers, both in `check-half-states.mjs`: `seatMarkOf`
 * (through `seatNumberAccount`), number to account, and `seatNumbersOf`, account to its numbers (`fleet-roster.mjs`
 * reads a post's earlier ids through it). No tool reads it any other way.
 *
 * ## What a row says, and what it does not
 *
 * `{ lane, number, account }`: in `lane`, the seat that signed as `#number` under `account` is that account's
 * seat, `lane@account`. A `#number` record reads as the account seat's ONLY when it is signed by that account. A
 * record an earlier holder of the number signed stays the numbered seat's, and so does every record of a number
 * with no row: a seat that was vacated, never renamed, has no row, and its old claims are nobody's account seat.
 * They leave through the per-card `Release:` route.
 *
 * Several numbers of one lane may name one account (an account that sat two numbered seats of a lane has one seat
 * there now). A number names one account. `review` and `l2-review` are one lane under two words; a row keeps the
 * word its records were signed with.
 *
 * ## Who writes it, and when
 *
 * The seat that renames its post adds its row here FIRST, by an ordinary pull request, and renames only once the
 * row is on `main`: a rename the table does not carry is the defect above. Rows are added and never removed,
 * and a row changes only when it is found wrong (below): old `#N` records stay readable for good, and they are
 * attributed through this table. `lane` and `account` are lower case, as every reader folds them.
 *
 * Nothing checks a row against the seat post it speaks for: the self-test holds only its shape. The pull request
 * that adds a row quotes the post (its URL, and the `LANE#N` title it is renamed from), and the reviewer reads the
 * row against it. A row found wrong after it lands (a number, lane or account the post never carried) is
 * corrected in place by a pull request that quotes the post and names the `#N` records whose reading moves,
 * because every record signed under that number by either account is re-attributed by the merge.
 *
 * ⛔ No imports, no I/O: a leaf every reader can import. `check-half-states.mjs --self-test` holds every row to
 * the shape above.
 */

/** @type {ReadonlyArray<Readonly<{ lane: string, number: number, account: string }>>} */
export const SEAT_NUMBER_ACCOUNTS = Object.freeze([
  Object.freeze({ lane: 'repo:objectstack', number: 1, account: 'zhuangjianguo' }),
  Object.freeze({ lane: 'repo:objectstack', number: 3, account: 'os-steve' }),
  Object.freeze({ lane: 'repo:objectstack', number: 8, account: 'sunhaolin' }),
  Object.freeze({ lane: 'repo:cloud', number: 3, account: 'zhuangjianguo' }),
  Object.freeze({ lane: 'repo:cloud', number: 5, account: 'hotlong' }),
  Object.freeze({ lane: 'security', number: 2, account: 'os-justin' }),
]);
