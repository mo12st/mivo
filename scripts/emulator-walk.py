#!/usr/bin/env python3
"""Drives the installed app by what is actually on screen, and keeps a screenshot of every step.

Text matching, not coordinates: the emulator changes resolution between runs, so a tap at a fixed
point lands somewhere else every time.

After the setup/tab frames, a playback probe runs: wait for real home content (the extension
bootstrap may still be downloading starter sources on a fresh install), open a title, tap Play,
wait for the player chrome, and screenshot it with controls visible. Every wait is bounded and
every stage is recorded in probe.txt; a failed stage keeps its screenshot and UI dump instead of
dying silently, so the artifact always says how far playback got.
"""
import re, subprocess, sys, time, pathlib

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "shots")
OUT.mkdir(parents=True, exist_ok=True)
STEP = [0]
START = time.time()

# Chrome/empty-state text that is never a title card. Includes the no-source empty state, so a
# fresh install without repositories fails the probe honestly instead of tapping "Add a source".
CHROME_TEXTS = {
    "Home", "Search", "Library", "You", "Discover", "الرئيسية", "بحث", "المكتبة", "أنت",
    "No source yet", "Add a source", "Choose sources", "Mivo shows what your sources publish. Add one to start.",
    "Search every source at once", "Search titles and sources", "Nothing saved yet",
    "ابدأ", "اللي بعده", "تخطي الإعداد", "Next", "Skip", "Done", "تم", "متابعة", "Continue",
}
PLAY_TEXTS = ("Play", "تشغيل", "شاهد الآن", "Continue", "كمّل", "أكمل", "متابعة", "Resume")
# Labels only the Mivo player chrome shows (values + values-arz mira_player_* strings).
PLAYER_TEXTS = ("Audio & Subtitles", "الصوت والترجمة", "Sources", "المصادر",
                "Next episode", "الحلقة اللي جاية", "Lock", "قفل")

def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, text=True)

def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    raw = adb("shell", "cat", "/sdcard/ui.xml").stdout or ""
    nodes = []
    for m in re.finditer(r"<node[^>]*>", raw):
        t = m.group(0)
        def attr(name):
            a = re.search(name + r'="([^"]*)"', t)
            return a.group(1) if a else ""
        b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', t)
        if not b:
            continue
        x1, y1, x2, y2 = (int(b.group(i)) for i in range(1, 5))
        nodes.append({
            "text": attr("text").strip("⁦⁩"),
            "desc": attr("content-desc").strip("⁦⁩"),
            "clickable": attr("clickable") == "true",
            "x1": x1, "y1": y1, "x2": x2, "y2": y2,
            "w": x2 - x1, "h": y2 - y1,
            "cx": (x1 + x2) // 2,
            "cy": (y1 + y2) // 2,
        })
    return nodes

def tap(x, y):
    subprocess.run(["adb", "shell", "input", "tap", str(x), str(y)], capture_output=True)

def back():
    subprocess.run(["adb", "shell", "input", "keyevent", "4"], capture_output=True)

def shot(name):
    STEP[0] += 1
    png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
    (OUT / ("%02d-%s.png" % (STEP[0], name))).write_bytes(png)
    # Keep the UI tree beside probe frames: it says what the probe thought it saw.
    if name.startswith("probe"):
        raw = adb("shell", "cat", "/sdcard/ui.xml").stdout or ""
        (OUT / ("%02d-%s.xml" % (STEP[0], name))).write_text(raw)

def find(nodes, *texts):
    for n in nodes:
        for t in texts:
            if n["text"] and t in n["text"]:
                return n
    return None

def log(stage, detail=""):
    line = "%6.1fs %-18s %s" % (time.time() - START, stage, detail)
    print(line, flush=True)
    with open(OUT / "probe.txt", "a") as f:
        f.write(line + "\n")

def screen_size(nodes):
    return (max((n["x2"] for n in nodes), default=0),
            max((n["y2"] for n in nodes), default=0))

def display_is_landscape():
    # The UI tree keeps portrait bounds for fragments behind the player, so node
    # extents cannot tell the player rotated. The framebuffer can.
    png = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
    if len(png) < 24:
        return False
    w = int.from_bytes(png[16:20], "big")
    h = int.from_bytes(png[20:24], "big")
    return w > h

def content_candidates(nodes):
    """Clickable poster/hero-sized cards in the content area, best first.

    Cards carry no stable resource-id (Compose), so size + position is the signal: at least
    ~18% of the width and ~10% of the height, clear of the top bar and the bottom nav.
    Smaller cards (rail posters) rank before the hero so the probe opens a title's details
    instead of firing the hero Play directly.
    """
    w, h = screen_size(nodes)
    if not w or not h:
        return []
    out = []
    for n in nodes:
        if not n["clickable"]:
            continue
        if n["text"] in CHROME_TEXTS or n["desc"] in CHROME_TEXTS:
            continue
        # A repository row on the setup extensions page is not a title card.
        if "://" in n["text"] or "://" in n["desc"]:
            continue
        if n["w"] < 0.18 * w or n["h"] < 0.10 * h:
            continue
        if n["cy"] < 0.12 * h or n["cy"] > 0.86 * h:
            continue
        out.append(n)
    out.sort(key=lambda n: (n["w"] * n["h"], n["y1"], n["x1"]))
    return out

def find_play(nodes):
    for n in nodes:
        label = n["text"] or n["desc"]
        if any(label == t or label.startswith(t + " ") or label.startswith(t + " ·")
               for t in PLAY_TEXTS):
            return n
    return None

def player_visible(nodes):
    return find(nodes, *PLAYER_TEXTS) is not None

def wait_for(predicate, timeout, interval=5):
    """Poll the UI tree until predicate(nodes) is truthy; return (value, nodes)."""
    deadline = time.time() + timeout
    nodes = dump()
    while True:
        value = predicate(nodes)
        if value:
            return value, nodes
        if time.time() >= deadline:
            return None, nodes
        time.sleep(interval)
        nodes = dump()

def playback_probe():
    # The bootstrap recreates the activity when the first install finishes, which can land
    # back on the setup extensions page. Finish setup first: tap Done/تم until the bottom
    # nav exists, so the probe never mistakes the setup page for Home.
    for _ in range(6):
        nodes = dump()
        if find(nodes, "Home", "الرئيسية") is not None:
            break
        done = find(nodes, "تم", "Done", "متابعة", "Continue", "ابدأ")
        if done is None:
            break
        tap(done["cx"], done["cy"])
        log("setup-finish", "tapped %s" % (done["text"] or done["desc"]))
        time.sleep(3)

    # Back to Home first: the tab walk ends on "You".
    home = find(dump(), "Home", "الرئيسية")
    if home is not None:
        tap(home["cx"], home["cy"])
        time.sleep(4)

    # Fresh install: starter sources may still be downloading. Bounded, generous wait.
    # A plugin can also post its own promo dialog over Home while installing; dismiss it
    # and keep waiting instead of mistaking its buttons for title cards.
    last_home_tap = [0.0]
    def content_or_dismiss(ns):
        later = find(ns, "Maybe Later", "لاحقًا", "لاحقا")
        if later is not None:
            tap(later["cx"], later["cy"])
            log("promo-dismiss", "tapped Maybe Later")
            time.sleep(2)
            return None
        found = content_candidates(ns)
        if found:
            return found
        # The bootstrap recreates the activity when the install finishes, which can drop
        # the probe on another tab mid-wait. Keep returning to Home while waiting.
        if time.time() - last_home_tap[0] > 30:
            home = find(ns, "الرئيسية", "Home")
            if home is not None:
                tap(home["cx"], home["cy"])
                last_home_tap[0] = time.time()
                log("probe-home-tap", "returning to Home while waiting for content")
                time.sleep(3)
        return None
    candidates, nodes = wait_for(content_or_dismiss, timeout=300)
    if not candidates:
        shot("probe-no-content")
        log("FAIL no-content", "no title cards on Home after 300s (sources installed?)")
        return
    log("home-content", "%d candidate cards" % len(candidates))
    shot("probe-home")

    # Open a title and play it. A title can open fine and still have no stream links
    # (the player opens and toasts "no links found"), so try several titles.
    def wait_for_player():
        landscape_checks = 0
        no_skip_checks = 0
        retaps = 0
        deadline = time.time() + 240
        while time.time() < deadline:
            time.sleep(8)
            nodes = dump()
            if player_visible(nodes):
                return "player"
            if find(nodes, "لم يتم العثور على روابط", "No links", "no links") is not None:
                return "no-links"
            w, h = screen_size(nodes)
            if display_is_landscape():
                # The player is open (landscape) but its chrome is not showing yet.
                # Link loading on the emulator routinely takes over a minute (many
                # extractors, 12s timeouts each) and shows a "Skip Loading (n)"
                # countdown; tap it to stop waiting for stragglers, then keep
                # waiting for the chrome instead of declaring no-links early.
                landscape_checks += 1
                skip = find(nodes, "Skip Loading", "تخطي التحميل")
                if skip is not None:
                    no_skip_checks = 0
                    tap(skip["cx"], skip["cy"])
                    log("skip-loading", "tapped Skip Loading")
                else:
                    no_skip_checks += 1
                    # Landscape with no loading countdown for several checks means
                    # video is playing and the chrome auto-hid (proven 2026-12-13:
                    # a playing frame with subtitles, no chrome labels in tree).
                    # Capture the playing frame, tap centre to reveal controls,
                    # capture again immediately, and call it the player.
                    if no_skip_checks >= 4:
                        shot("probe-player")
                        tap(max(w, h) // 2, min(w, h) // 2)
                        time.sleep(2)
                        # Verify the chrome actually appeared: a buffering
                        # spinner is also landscape with no loading UI in the
                        # tree, and declaring "playing" then captures nothing.
                        if player_visible(dump()):
                            shot("probe-player-controls")
                            log("player-playing", "chrome verified after centre tap")
                            return "player"
                        log("player-wait", "landscape but no chrome yet; still loading")
                        no_skip_checks = 0
                    tap(max(w, h) // 2, min(w, h) // 2)
                if landscape_checks >= 24:
                    return "no-links"
                continue
            again = find_play(nodes)
            if again is not None:
                retaps += 1
                if retaps > 3:
                    return "no-links"
                tap(again["cx"], again["cy"])
                log("play-retap", "intermediate screen still had Play")
                continue
            rows = content_candidates(nodes)
            if rows:
                tap(rows[0]["cx"], rows[0]["cy"])
                log("picker-tap", "tapped first row of an intermediate picker")
                continue
            if w and h:
                tap(w // 2, h // 2)
        return "timeout"

    def try_card(card, label):
        tap(card["cx"], card["cy"])
        play, nodes = wait_for(lambda ns: find_play(ns), timeout=35)
        if play is None:
            log("details-miss", "%s led nowhere with a Play button" % label)
            shot("probe-details-miss")
            return "no-details"
        log("details", "%s opened, Play at %d,%d" % (label, play["cx"], play["cy"]))
        shot("probe-details")
        tap(play["cx"], play["cy"])
        log("play-tapped", label)
        return wait_for_player()

    def back_to_nav():
        for _ in range(4):
            if find(dump(), "الرئيسية", "Home", "البحث", "Search") is not None:
                return
            back()
            time.sleep(2)

    outcome = None
    for attempt in range(1):
        if attempt:
            w, h = screen_size(dump())
            if w and h:
                subprocess.run(["adb", "shell", "input", "swipe", str(w // 2),
                                str(int(h * 0.75)), str(w // 2), str(int(h * 0.3)), "400"],
                               capture_output=True)
                time.sleep(3)
            candidates = content_candidates(dump()) or candidates
        if not candidates:
            break
        card = candidates[min(attempt, len(candidates) - 1)]
        outcome = try_card(card, "home attempt %d" % attempt)
        if outcome == "player":
            break
        log("attempt-failed", "home attempt %d: %s" % (attempt, outcome))
        shot("probe-attempt-failed")
        back_to_nav()

    if outcome != "player":
        # Home only offers the hero and thin shelves on a fresh install. Search across
        # every installed source for a popular title and try its results instead.
        log("search-fallback", "trying search results")
        search_tab = find(dump(), "البحث", "Search")
        if search_tab is not None:
            tap(search_tab["cx"], search_tab["cy"])
            time.sleep(4)
        field = find(dump(), "Search titles", "ابحث", "بحث عن")
        if field is not None:
            tap(field["cx"], field["cy"])
            time.sleep(2)
            subprocess.run(["adb", "shell", "input", "text", "one%spiece"],
                           capture_output=True)
            time.sleep(3)
            subprocess.run(["adb", "shell", "input", "keyevent", "66"],
                           capture_output=True)
        results, nodes = wait_for(lambda ns: content_candidates(ns) or None, timeout=120)
        if results:
            log("search-results", "%d candidate cards" % len(results))
            shot("probe-search")
            for attempt in range(6):
                if attempt:
                    w, h = screen_size(dump())
                    if w and h:
                        subprocess.run(["adb", "shell", "input", "swipe", str(w // 2),
                                        str(int(h * 0.75)), str(w // 2), str(int(h * 0.3)), "400"],
                                       capture_output=True)
                        time.sleep(3)
                    results = content_candidates(dump()) or results
                card = results[min(attempt, len(results) - 1)]
                outcome = try_card(card, "search attempt %d" % attempt)
                if outcome == "player":
                    break
                log("attempt-failed", "search attempt %d: %s" % (attempt, outcome))
                shot("probe-attempt-failed")
                back_to_nav()
        else:
            shot("probe-no-search-results")
            log("search-fallback", "no results")
    if outcome != "player":
        log("FAIL no-player", "no title reached the player")
        return

    # Frame the playing video, then capture the controls. The chrome auto-hides
    # and buffering can return, so only declare OK when the player labels are
    # in the tree at capture time; a spinner frame must never read as proof
    # (staging-mivo68 logged OK over a loading-spinner frame).
    shot("probe-player")
    for _ in range(6):
        nodes = dump()
        if player_visible(nodes):
            shot("probe-player-controls")
            log("OK player", "player chrome verified in tree at capture; see probe-player-controls frame")
            return
        w, h = screen_size(nodes)
        if w and h:
            tap(max(w, h) // 2, min(w, h) // 2)
        time.sleep(2)
    shot("probe-player-controls-missing")
    log("FAIL chrome-not-captured", "player reached but chrome labels never in tree at capture")

def main():
    subprocess.run(["adb", "shell", "am", "start", "-W", "-n",
                    "com.mira.app/com.lagradost.cloudstream3.ui.account.AccountSelectActivity2"],
                   capture_output=True)
    time.sleep(8)
    shot("launch")
    # Arabic-first proof: pick the Arabic row explicitly if the language setup is showing,
    # so frames can never silently come back in another locale.
    arabic = find(dump(), "العربية")
    if arabic is not None:
        tap(arabic["cx"], arabic["cy"])
        time.sleep(3)
        log("setup-language", "tapped العربية row")
    for _ in range(10):
        nxt = find(dump(), "ابدأ", "اللي بعده", "تخطي الإعداد", "Next", "Skip", "Done", "تم",
                   "متابعة", "Continue")
        if nxt is None:
            break
        tap(nxt["cx"], nxt["cy"])
        time.sleep(4)
        shot("setup")
    for tab, arabic in (("home", "الرئيسية"), ("search", "بحث"), ("library", "المكتبة"),
                        ("you", "أنت")):
        n = find(dump(), tab.capitalize(), arabic)
        if n is None:
            continue
        tap(n["cx"], n["cy"])
        time.sleep(6)
        shot(tab)
    # Record the locale the frames were actually taken in; Arabic nav labels are the proof.
    nav = dump()
    log("locale-check", "arabic-nav" if find(nav, "الرئيسية", "المكتبة") else "NOT-arabic-nav")
    try:
        playback_probe()
    except Exception as e:  # the artifact must still say where it stopped
        log("FAIL exception", repr(e))
        shot("probe-exception")

if __name__ == "__main__":
    main()
