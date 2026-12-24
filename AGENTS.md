# AGENTS.md — MIVO project-wide agent instructions

## Mandatory standard: MIVO Engineering Guardian

**`.agents/skills/mivo-engineering-guardian/SKILL.md` is a mandatory,
project-wide development standard for this repository.** It is not
optional guidance. Every agent (human-directed AI or otherwise) that
modifies code in this repo must follow it.

### When and how to invoke it

- **Before modifying any project code** — feature, bug fix, refactor,
  UI change, test change, or configuration change — read
  `.agents/skills/mivo-engineering-guardian/SKILL.md` in full, plus
  `.agents/skills/mivo-engineering/SKILL.md` (product/architecture
  conventions) and the relevant entries in
  `docs/engineering/FEATURE_HEALTH_REGISTRY.md`.
- If your agent runtime supports skills, invoke/load
  `mivo-engineering-guardian` (and `mivo-engineering`) at the start of
  every coding task in this repo. If it does not, reading the files
  above is the equivalent — the rules bind either way.
- Merely creating or reading the skill is not compliance: the mandatory
  change protocol, regression testing, diff audit, and completion
  report in the skill must actually be executed and reported.

### Non-negotiable rules (summary — the skill is authoritative)

1. Understand before modifying; root-cause analysis before fixing.
2. Baseline first: git status/branch/remote head, existing uncommitted
   work preserved, test baseline recorded.
3. Minimal, isolated patches. No unrelated refactoring or UI changes
   inside bug fixes.
4. Dependency/impact analysis before implementation: name what the
   change could unintentionally break.
5. Regression testing after: original failing case, same-module
   behavior, dependent features, full suite. Every fixed bug gets a
   regression test. See `docs/engineering/REGRESSION_TESTING.md`.
6. Protect working features via
   `docs/engineering/FEATURE_HEALTH_REGISTRY.md`; update it when files,
   behavior, coverage, or verified status change. UNKNOWN ≠ PASS.
7. No silent failure: never hide/remove/weaken tests to go green,
   never claim fixed without evidence. Distinguish fixed / not fixed /
   previously broken / newly broken / not tested.
8. Git safety: no destructive commands, no overwriting user or
   parallel-agent work, verify remote head before pushing, review the
   complete diff.
9. Architectural protection: no duplicate logic, broken contracts,
   uncontrolled shared state, or unnecessary dependencies introduced
   silently by a fix.
10. Completion report in the skill's format for every task.

**Bypassing regression checks is prohibited.** If a regression appears,
stop and resolve it before proceeding. A green build is not proof the
app works; playback/UI behavior is only proven on the owner's PC.

## Existing project instructions (preserved)

- `AGENTS-COORDINATION.txt` — parallel-agent coordination: each agent
  owns its branch/areas, never push to or break the other agent's work,
  never merge without the owner's explicit approval, communicate
  through repo text files. Still in force.
- `.agents/skills/mivo-engineering/SKILL.md` — desktop architecture and
  product conventions: own-player-only playback (provider → extractor →
  direct link or honest failure; trailers are the YouTube exception),
  Core 2 Duo hardware budget, localStorage-only settings, security
  guards, no fake data, no source names on ordinary surfaces, version
  bump per release, `prebuild` test gate, CRLF-safe tests.
- Owner standing rules (from the owner, recorded in project memory):
  no ads; no fake ratings/cast/dubbings/placeholder data or dead
  controls; clean picture (no watermark/burned-in subtitles); foreign
  clean sources only, no Arabic playback sources; Anime3rb never a
  playback candidate; derived works/seasons are separate works with
  their own poster/trailer/details; show designs before visual changes;
  nothing is "done" without proof from the running app.
- GPL v3: keep LICENSE, notices, and attribution. Do not change the
  Android `applicationId`, namespace, or internal package names.

Where instructions conflict, the owner's explicit words win, then this
file and the guardian skill, then older coordination notes — flag the
conflict instead of silently picking one.


## Design Intelligence (mandatory for visual work)
Read `docs/engineering/MIVO_DESIGN_BIBLE.md` plus the relevant
`.agents/skills/*design*`, `visual-art-direction`,
`entertainment-*`, `motion-design-director`, `ux-architecture`,
`accessibility-design`, `desktop-responsive-design` skills before
visual changes. Senior design critic enforcement applies.

The ten design skill folders keep their original directory names;
each skill's identity is its `name: mivo-*` frontmatter. Snapshot
pushes cannot delete/rename directories, so do not duplicate them
under `mivo-*` folders — a real rename needs a push with delete
permission from the owner or the parallel agent.
