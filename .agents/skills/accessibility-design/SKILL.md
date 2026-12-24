---
name: mivo-accessibility-design
description: Accessibility: focus, contrast, keyboard/gamepad, reduced motion, readable type.
---

# mivo-accessibility-design

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
Accessibility: focus, contrast, keyboard/gamepad, reduced motion, readable type.

## Principles
- Focus always visible (outline + scale), logical order, Escape closes panels/modals.
- Contrast: ivory on Obsidian; red signal never the only carrier of meaning.
- Reduced motion honoured; sounds optional with real toggle; no noisy feedback during playback.
- Targets >= 40px where practical; text scales without clipping headings.
- Screen-reader labels on icon controls; honest status text, no fake progress.

## Workflow
1. Keyboard-only walk of Home/Details/Player/Settings; check focus trap in modals.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
