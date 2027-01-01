# Design guide

What DrumCharter should feel like, and choices already made by trying the alternatives. Read it before designing or changing a screen. How the chrome works is in [chrome-and-sheets.md](areas/chrome-and-sheets.md); exact values live in the CSS tokens, never here.

**These are defaults, not limits.** If you have a better idea, show it and say which line it replaces. A refresh may overturn anything except [What must survive](#what-must-survive). When a new direction ships, edit or delete the old line in the same pull request.

## The jobs that matter

Give these first claim on space, speed and polish.

- **Write a bar:** the BeatPad's height and accuracy decide whether the score editor works. Nothing may shrink it. Its everyday tools stay visible in fixed places.
- **Read on stage:** the chart must be legible at arm's length, in the dark, mid-song.
- **Get a chart:** from a song name to something playable with as few taps and decisions as possible.

## Look

- Quiet, flat and editorial. Content (covers, notation, lyrics, sections) supplies the colour and interest, not decoration.
- Controls are borderless, or have small quiet backgrounds. Neighbours share a size, a baseline and equal gaps.
- Selection is neutral. Section colours mean the section, and the accent means the main action.
- A wash is soft, blended and drawn from the covers. It fills its whole surface, including behind the bottom bar, and fades when it changes.
- Cover art is big where a song is the subject.
- Lists and search results look and move the same wherever they appear, and a skeleton is the size of what replaces it.

## Scores

- A score always looks like real, continuous sheet music: joined bars, real staves, the clef once. No abstract stand-ins.
- Controls, labels and highlights fit around the music. They never move a note or cross a symbol.
- Changing notation needs its own approval. See [sheet-music.md](areas/sheet-music.md).

## Motion

- Things travel; they don't pop or snap. One sheet becomes the next. Pages slide in the order of the menu.
- Springy but short. What the finger holds stays under the finger.
- Sheets hold still while the keyboard moves, and a tap with the keyboard open does what was tapped.

## Help without nagging

- Fill in the best estimate at once, mark it as an estimate, and let one tap accept it. Never ask for something the app can guess.
- After an automatic change, a brief toast with Undo beats a question. Ask first only when work could be lost.
- A dismissed suggestion stays dismissed.
- Notices float above the content, clear themselves and never block the next tap.
- Short, plain words from the drummer's side: "2 beat pickup", "Bar 3", "notes". No "steps", confidence scores or source names outside the debug view.

## Where a feature has to work

Check each one, then support it or leave it out on purpose:

Chart · Lyrics · Both · Cut · Focus · Gig · full-screen Play · score editor · section sheet · Settings default and per-song override · setlists · export (PDF, Markdown, text) · share link · backup · Recently deleted · offline · light and dark palettes · phone landscape

## What must survive

Any redesign keeps these: saved data opens intact, nothing typed or written is lost without Undo, controls can be reached by keyboard and screen reader, reduced motion is respected, gig view stays free of distractions, and sheet-music notation or engraving rules never change without explicit approval.
