---
name: mivo-premium-interaction-design
description: Interaction: focus, hover, click stability, gamepad/keyboard, feedback.
---

# mivo-premium-interaction-design

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
Interaction: focus, hover, click stability, gamepad/keyboard, feedback.

## Principles
- Clicks open the intended item: no self-refresh, flicker, hang, or repaint swallowing a click. Signature-guard every timer repaint.
- Hover/focus prepares (artwork, details, bounded source prep) after dwell; never start heavy hunts on mere pass-over.
- Focus visible and directional (arrows/gamepad), scale via transform only, Core 2 Duo budget.
- Add-to-list/watched/switch-source update in place; scroll and caret never jump.
- CC0 UI sounds for move/select/open/close/back/error, quiet, silent during playback except error, real settings toggle. Never synthesized rattly sounds.

## Workflow
1. Trace click -> handler -> render; count full-view rebuilds on the path.
2. Test rapid repeated clicks, panel open during background updates, keyboard-only journey.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
