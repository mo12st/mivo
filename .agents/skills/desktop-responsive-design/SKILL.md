---
name: mivo-desktop-responsive-design
description: Responsive desktop: window sizes, short windows, RTL, weak hardware.
---

# mivo-desktop-responsive-design

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
Responsive desktop: window sizes, short windows, RTL, weak hardware.

## Principles
- Verify 1024/1280/1440/1920 widths and short heights; hero title/meta/actions never clip.
- Nav pill never overlaps search; rail headings shrink (min-width:0) instead of squeezing actions.
- RTL mirrors layout; Arabic titles not clipped; Egyptian option localises UI/titles/descriptions where real data exists.
- Core 2 Duo/8GB: transform/opacity motion, content-visibility for long rows, bounded image decode.

## Workflow
1. Resize sweep with frames; check overflow, overlap, caption height stability.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
