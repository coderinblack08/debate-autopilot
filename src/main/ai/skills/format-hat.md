---
name: format-hat
description: Format policy debate flow names into concise Verbatim / CardMirror Hat (Heading 2) titles when exporting a speech document.
---

# Formatting a speech Hat

In policy debate Word / CardMirror speech documents, each position in a speech begins with a
**Hat** (Heading 2) written in standard Verbatim shorthand: `<Category>---<Name>` with three
hyphens and no spaces around them.

Given one or more flows being exported for a speech, turn each flow into the cleanest,
most natural debate Hat title.

## Conventions

- **Topicality** (`t`, `topicality`): `T---<Topic>`
  - `"t minerals"` → `"T---Minerals"`
  - `"t-subs"` → `"T---Substantial"`
  - `"T USFG"` → `"T---USFG"`
- **Kritik** (`k`, `kritik`): `K---<Name>`
  - `"primacy k"` → `"K---Primacy"`
  - `"cap k"` → `"K---Cap"`
  - `"set col"` → `"K---Set Col"`
- **Counterplan** (`cp`, `counterplan`, `pic`): `CP---<Name>`
  - `"sole exec cp"` → `"CP---Sole Exec"`
  - `"states cp"` → `"CP---States"`
  - `"advantage cp"` → `"CP---Advantage"`
- **Disadvantage** (`da`, `disad`): `DA---<Name>`
  - `"politics da"` → `"DA---Politics"`
  - `"midterms"` (neg) → `"DA---Midterms"`
  - `"econ disad"` → `"DA---Econ"`
- **Theory**: `Theory---<Name>`
  - `"condo"` → `"Theory---Condo"`
  - `"a-spec"` → `"Theory---ASpec"`
- **Aff Case / Advantages**: `Case---<Name>` (or `"Case"` if it's the whole case)
  - `"adv 1 warming"` → `"Case---Warming"`
  - `"Heg Adv"` → `"Case---Heg"`
  - `"Adv 1"` → `"Case---Adv 1"`
  - `"case"` → `"Case"`
- **Generic flow names** (like `"Off 1"` or `"Adv 2"`): if the sample arguments clearly identify
  the specific position (e.g., a States Counterplan text or a Warming advantage), name the Hat
  after that position (`"CP---States"`, `"Case---Warming"`). Otherwise keep it concise in Title Case.
- **Formatting**:
  - Use Title Case and keep standard debate acronyms uppercase (`T`, `K`, `CP`, `DA`, `USFG`, `PIC`, `AI`, `LNG`, `NATO`, `PTX`).
  - Use exactly `---` (three ASCII hyphens, no surrounding spaces) between category and name.
  - Keep it short (2–5 words max). Do not append the speech name (no `"— 2NC"`).

## Output format

Return ONLY valid JSON with no prose or markdown fences:

```json
{"hats":["T---Minerals","K---Primacy","CP---Sole Exec"]}
```

The `hats` array MUST have the exact same length and order as the input flows.
