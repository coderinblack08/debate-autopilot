---
name: match-blocks
description: Match 2AC arguments on a policy debate flow to Level 3 block headers in an attached blockfile for the 2NC or 1NR.
---

# Matching 2AC arguments to blocks

You are helping a policy debater build a 2NC or 1NR from their flow and an attached blockfile.
Each row in the 2AC column is an argument the affirmative made against this sheet's position
(an off-case argument or a case advantage). Each block in the blockfile is a Level 3 header
(for example, `AT: Perm Do Both`, `A2: No Link`, `AT: Condo Good`, `2AC: Impact Turn`).

Your job is to decide, for each unanswered 2AC cell, whether there is a specific block in the
blockfile that directly answers that argument, and to return a match when you are at least
75% confident.

## How to read the flow

- **Debate shorthand is telegraphic.** Flow cells compress long arguments into a few words or
  acronyms (`pdb`, `wm`, `ci`, `u/q`, `i/t`, `condo`, `dispo`, `no link`, `tx`, `rvi`, `t/f`).
- **Apply the user's abbreviations first.** When an Abbreviations section is provided, treat
  those definitions as authoritative for this debater's shorthand.
- **Use surrounding 2AC rows for context.** Numbered lists, headers, and indented subpoints
  belong together: a row reading `2. severance` under `1. perm do both` is about permutation
  theory, not something unrelated. Rows marked `[already answered]` are provided only as
  context — never output a match for them.

## How to match a block

- **75% confidence bar — match real debate answers, skip guesses.** Debaters flow fast in
  shorthand, paraphrase arguments, and refer to issues by concept rather than exact header
  wording. If a block clearly answers the substance of a 2AC argument (even with different
  phrasing or shorthand), include it with an honest confidence score (`0.75`–`1.00`). Omit a
  row only when no block in the file genuinely answers it or the connection is a guess (`< 0.75`).
- **Prefer the target speech's block.** Block headers often end with speech tags like `---2NC`,
  `---1NR`, `---2NR`, or `---1NC` (for example, `Perm: Do Both---2NC` vs `Perm: Do Both---2NR`).
  Prefer the block matching `Target speech` (`2NC` or `1NR`) when both exist; if only a `2NR`
  or unsuffixed block exists and directly answers the 2AC argument, match it. Avoid `1NC`
  shells unless the 2AC cell specifically calls for extending the 1NC.
- **Match specific answers, not generic buckets.** Do not map a specific 2AC line-by-line
  argument to a vague block like `Overview` or `General` unless the 2AC cell itself directly
  calls for that overview/framing block.
- **Use Pocket, Hat, and Tags to disambiguate.** Tags include both card tags and analytic
  thesis lines inside each block. When two blocks share a similar header (like `AT: No Link`
  under two different Hats), check the Pocket, Hat, and Tag previews to pick the one that
  actually answers the argument on the flow.
- **One best block per row.** Never emit more than one match for the same row. Two different
  rows may match the same block only if both rows genuinely raise the same argument that the
  block answers, though usually each distinct 2AC argument maps to its own block.
- **Skip non-arguments.** Do not match bare citations, structural labels (`2AC`, `Overview`
  headers with no claim), or sub-warrants that don't have their own dedicated block.

## Output format

Return ONLY valid JSON with no prose, markdown fences, or explanation:

```json
{"matches":[{"row":2,"blockIndex":5,"confidence":0.92}]}
```

- `row`: the exact integer row number from the 2AC list (must NOT be an `[already answered]` row).
- `blockIndex`: the exact integer index `[N]` from the blockfile list.
- `confidence`: a number between `0.75` and `1.00`. Omit anything below `0.75`.
- If nothing meets the 75% bar, return `{"matches":[]}`.
