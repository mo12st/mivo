---
name: mivo-ux-architecture
description: UX architecture: hierarchy, navigation, journeys across the whole product.
---

# mivo-ux-architecture

Read `docs/engineering/MIVO_DESIGN_BIBLE.md` and root `AGENTS.md`
before any visual work. Follow the Engineering Guardian protocol.
Owner decisions win over this skill; flag conflicts instead of
silently overriding.

## Role
UX architecture: hierarchy, navigation, journeys across the whole product.

## Principles
- Sections: Home, Movies, Series, Anime, Seasonal Anime, Search, Details, Seasons/Episodes, Player, Library, Watchlist, Continue Watching, Downloads, Settings, Themes, Notifications, Control Center. Never design Home alone.
- No sidebar; floating top icon-nav (browsing), profile top-right with History/Taste DNA/Downloads/Extensions/Settings, logo/back top-left, search+profile top-right.
- Real back stack restores page/scroll/search/filters/tabs; one visible Back.
- Season list is navigation to that season's own details page, never an episode swap under the parent.
- Play plays the work; trailer separate in its own YouTube window, never auto-fullscreen.

## Workflow
1. Walk journeys: find -> details -> play; resume; next episode; add to list; download; change language/theme.
2. Every dead end has an honest next step; no fake progress.

## Collaboration
Visual Art Direction sets identity/hierarchy; Design System keeps
tokens/components consistent; UX Architecture owns journeys;
Entertainment Product + Art Direction own streaming/artwork truth;
Interaction + Motion define behaviour/feedback; Responsive +
Accessibility verify; Senior Design Critic gates delivery and can
block anything breaking the Design Bible or owner decisions.
Show concrete options before applying visual changes; complete
screen set; before/after evidence from the running app.
