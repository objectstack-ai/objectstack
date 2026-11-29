// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Sample help articles, generic office help rather than policy text. Business
// data like the companies and contacts (`index.ts`): no `mode`, so a replay
// inserts a missing article and leaves an existing one as the organization
// left it.
//
// Each `body` is Markdown in one shape, readable section by section: the
// title as a `#` heading, then 3 to 6 `##` sections, each with its own text
// and under 800 characters with its heading; the reference article carries a
// table followed by a one-line note. `test/help-articles-38372.test.ts` holds
// every article to that shape, and the blank template in create-objectstack
// carries the same seed (its parity test compares the two).

import { defineSeed } from '@objectstack/spec/data';
import { Article } from '../objects/article.object.js';

export const articles = defineSeed(Article, {
  externalId: 'title',
  records: [
    {
      title: 'Set up your new laptop',
      category: 'how_to',
      status: 'published',
      body: `# Set up your new laptop

## Before you start

Have your work email address and the temporary password from your welcome message at hand. Plug the laptop into power: the first start installs updates and can take up to half an hour.

## Sign in for the first time

Choose your language and keyboard, join the office Wi-Fi, then sign in with your work email and the temporary password. You are asked to choose a new password straight away; pick one you have not used anywhere else.

## Install the apps you need

Open the company app store from the start menu. Email, calendar, chat and the office suite install on their own; anything your team uses on top of that is listed under your department. Ask your manager if an app you need is missing.

## Turn on backup

Sign in to the file storage app and let it back up your Desktop and Documents folders. Files saved there follow you to a new laptop and can be restored if this one is lost.

## Get help

If something does not work, write to the IT help desk with the laptop's name, which is on the sticker underneath, and a screenshot of any error.`,
    },
    {
      title: 'Wi-Fi and printing FAQ',
      category: 'faq',
      status: 'published',
      body: `# Wi-Fi and printing FAQ

## How do I join the office Wi-Fi?

Pick the network named Office and sign in with your work email and password. Guests use the Office-Guest network; its password is on the card at reception and changes every Monday.

## Why does the Wi-Fi keep dropping?

Most drops happen when a laptop moves between floors. Turn Wi-Fi off and on again, and forget any old office network your laptop still remembers. If it keeps happening at one desk, tell the help desk which desk it is.

## How do I add a printer?

Open the printer settings, choose Add printer and pick the one whose name matches the label on the machine. Printers are named by floor, so the second-floor printer starts with F2.

## Why is my print job stuck?

A job usually waits because the printer is out of paper or needs a release at the machine. Tap your badge on the printer to release your jobs. Jobs that are not released within a day are deleted.

## Can I print from my phone?

Yes. Email the file from your work account to the print address shown on the printer's screen, then release it with your badge as usual.`,
    },
    {
      title: 'Meeting rooms reference',
      category: 'reference',
      status: 'published',
      body: `# Meeting rooms reference

## Rooms at a glance

| Room | Floor | Seats | Equipment |
| --- | --- | --- | --- |
| Harbor | 1 | 4 | Screen |
| Summit | 2 | 8 | Screen, video bar, whiteboard |
| Grove | 2 | 12 | Projector, video bar |
| Atrium | 3 | 20 | Projector, microphones |

Seat counts are for seated meetings; a short stand-up fits a few more people.

## Booking a room

Book rooms from your calendar by adding the room as a guest. A booking longer than two hours, or one that repeats every week, needs a reason in the invitation so others know whether to ask for the room.

## Video calls

Rooms with a video bar join a call from the calendar invitation: press Join on the room's touch panel. In other rooms, connect your laptop to the screen with the cable on the table.

## Leaving the room

End the meeting on time, wipe the whiteboard, and take your cups with you. If you finish early, release the room from your calendar so someone else can use it.`,
    },
    {
      title: 'Share files with your team',
      category: 'how_to',
      status: 'draft',
      body: `# Share files with your team

## Pick the right place

Keep files your whole team works on in the team's shared folder, not in your own. A file in a shared folder stays with the team when someone leaves or changes roles.

## Share a file or folder

Right-click the file in the file storage app, choose Share, and add people by name or add the whole team. Each person gets an email with a link.

## Choose who can edit

Give edit access to the people who will change the file and view access to everyone else. Links that anyone can open are turned off for files that hold customer details.

## Stop sharing

Open Share again and remove a person, or change their access to view only. Review who has access to a folder when a project ends.`,
    },
  ],
});
