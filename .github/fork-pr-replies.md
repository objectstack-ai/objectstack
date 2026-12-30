# Replies to pull requests from outside contributors

Copy the text that fits, fill in what is in braces, and leave out nothing else. When each one is sent is in
[the fork pull request procedure](../.claude/skills/pm-dispatch/references/external-contributions.md).

## Received

> Thank you for this pull request, {author}! We're glad you took the time to improve ObjectStack. We track it as #{card}.
>
> What happens next: a maintainer reads the change and then starts the CI checks. For outside contributions they
> don't always start on their own, so it is normal to see them waiting. You can expect a first review within two days.
> If we need anything from you, we'll ask here.

## No review after two days

> Sorry for the wait, {author}. Your pull request is still in our queue and has not been forgotten. We have asked a
> maintainer to review it.

## Changes needed

> Thank you, {author}. The approach is right: {what works}. Before we can merge it, please change the following:
>
> 1. {change and reason}
>
> If you'd rather not continue, tell us and we'll finish it with you credited as co-author.

## Merged

> Merged. Thank you, {author}! {What users get from this change}. It will be in the next release. We'd be happy to see
> you here again.

## Landed through a branch of our own

> Thank you, {author}. Your change is on `main`: it landed in #{number} with you as co-author. We moved it to a branch
> of our own because {reason}, so this pull request closes as done. What differs from your version: {differences, or
> "nothing"}.

## Not merged

> Thank you for this work, {author}. We're not going to merge it, because {specific reason}. {What would work instead,
> or where the problem is already solved.} If we've misread the change, please say so and we'll look again.
