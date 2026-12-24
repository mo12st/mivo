---
name: mivo-design-system-mastery
description: Design system: tokens, components, consistency across all sections and 10 themes.
---

# mivo-design-system-mastery

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
Design system: tokens, components, consistency across all sections and 10 themes.

## Principles
- One token set: colour, type (Bricolage/Manrope, Cairo/Tajawal Arabic), spacing, radius, motion. No competing token layers.
- Components have one job; duplicate Back/search/gem/quality controls are defects.
- Every visible control is real or removed; honest empty states; no placeholder data.
- 10 themes incl. light Paper & Ink; red is default signal, not hardcoded into every theme.
- RTL/Egyptian: layout mirrors, titles/descriptions localise where real data exists, label partial honestly.

## Workflow
1. Inventory approved elements before redesign; diff spec against owner corrections, owner wins.
2. Reuse existing component before inventing; new component needs states: default/hover/focus/pressed/disabled/loading/empty/error.
3. Verify at 1024/1280/1440/1920 widths and short windows; no clipped headings.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
