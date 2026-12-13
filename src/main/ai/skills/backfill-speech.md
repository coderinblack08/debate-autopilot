---
name: backfill-speech
description: Split a policy debate speech document into positions and match each one to a flow.
---

# Backfilling a speech onto the flow

A debater uploads the document for a speech that was already given (for now, always the
1NC) so its cards and analytics can be written into their flowsheets. You get the
document's outline and the flows already in the round. Decide which run of outline lines
is each position, and which flow each position goes on.

## The outline

Each line is numbered and is one of:

- `H1`, `H2`, `H3`: pocket, hat and block headings from the Word document.
- `card`: a card's tag, with its cite after `—` when it has one.
- `analytic`: text the debater wrote themselves, or a tag with no evidence under it
  (an interpretation, a violation, a plan text, a "vote neg" line).

Speech documents label positions inconsistently. Common patterns:

- The H1 is the file's title ("1NC---TOC---Round 3"). It's never content.
- Wrapper headings group positions without being one: "OFF", "Off-case", "1NC", "Case",
  "On case". A position sits under them.
- Every position has its own H3 that says only "1NC", and the real name is the first
  analytic line under it ("Capitalism K", "Courts CP", "T-ASPEC").
- The heading is the name, often with "---1NC" or "1NC---" stuck on: "Warming---1NC",
  "1NC---Politics DA".
- Nothing names the position at all, and you have to infer it from the tags: "Bill
  passes now" then "Plan drains capital" is a politics disad; "The 50 states should..."
  then "States solve" is a states counterplan.
- Case arguments sit under an H2 per advantage ("Adv---Resiliency", "Advantage", "Case"),
  with H3 blocks like "Turn---1NC" or "AT: Impact---Taiwan---1NC" underneath.

## What a position is

- **Off case**, a position is one off-case argument: a T violation, a counterplan, a
  disad, a kritik, a theory argument. Each gets its own flow.
- **On case**, a position is everything answering one advantage (or solvency, or the
  inherency/plan flow): all the blocks under that advantage go together as one position,
  because they go on one flow. When an H2 names an advantage or the case ("Advantage",
  "Adv---Resiliency", "Case"), every H3 block under it ("Turn", "Warming", "AT: Impact")
  is part of that one position. Never split them into separate flows: a turn and an
  impact answer are both arguments on the same advantage's flow.
- Positions are contiguous runs of the outline, in order, and don't overlap.

## Which flow it goes on

- Match a position to an existing flow when they're the same argument, even if the names
  differ: "T-USFG" and "T", "Politics DA" and "Ptx", "Adv---Resiliency" and "Adv 2" when
  Adv 2's 1AC cells are about resilience. Use each flow's notes (its first cells) to tell
  advantages apart: flows named "Adv 1" and "Adv 2" are only distinguishable by them.
- Case positions match aff flows; off-case positions are new neg flows unless the
  round already has a neg flow for that argument.
- Give each existing flow at most one off-case position. Several case positions can go to
  one aff flow if they really answer the same advantage.
- When nothing matches, set `flowId` to an empty string and the position gets a new flow.

## Naming a new flow

Use the short name a debater writes on a flow tab: "Cap K", "Courts CP", "Midterms DA",
"T-ASPEC", "Moral Skepticism". Take it from the heading or the naming line when there is
one. When there isn't, infer it from the tags in two or three words. Never "1NC", "Off",
or the file name.

`side` is `aff` for case positions (they go on aff flows) and `neg` for off case.

## What to leave out

List in `omit` the outline lines that are structure, not argument: the H1 title, notes like
"the affirmative is new", wrapper headings ("OFF", "1NC", "Case"), placeholder "1NC"
headings, and the naming line ("Capitalism K") when it only names the position. Keep
everything a debater would write on the flow: tags, analytics, and sub-headings that
organize the position ("Uniqueness", "Link", "Turn", "AT: Impact---Taiwan").

Every line that isn't omitted must be inside exactly one position.
