---
name: mivo-entertainment-art-direction
description: Artwork presentation: poster/backdrop/logo/episode/character roles and pipeline.
---

# mivo-entertainment-art-direction

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
Artwork presentation: poster/backdrop/logo/episode/character roles and pipeline.

## Principles
- Distinct roles: hero backdrop, poster, anime key visual/cover, episode still, character, details backdrop. Never one strategy for all.
- Small paints first, sharp twin upgrades in place; never stretch low-res, never blurry thumbnail as full-size (soft-hero deliberate only when no backdrop).
- Derived season/part: own banner/poster/logo/trailer/description; never borrow parent's.
- Episode stills exact season+episode; wrong-season still is a defect; honest placeholder when none exists.
- Lazy + IntersectionObserver promotion, stall watchdog to next candidate, dedupe requests, bounded prefetch at low priority.

## Workflow
1. Measure first-paint and missing-art rate on slow line; check crop keeps titles legible.
2. Before/after frames per section: Home, Movies, Series, Anime, Seasonal, Search, Details, Library.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
