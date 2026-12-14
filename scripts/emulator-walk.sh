#!/bin/sh
# Walks the installed MIRA build and keeps what it draws. Every step is one line: the emulator
# runner hands each line to sh separately, so loops and functions must live in this file.
set -x
OUT="${1:-shots}"
mkdir -p "$OUT"
adb install -r "$OUT/app.apk" > "$OUT/install.txt" 2>&1
# The emulator comes up at a different size run to run, so every tap is computed from what it is.
adb shell wm size > "$OUT/screen.txt" 2>&1
SIZE=$(adb shell wm size | tr -d '\r' | sed 's/.*: //')
W=$(echo "$SIZE" | cut -dx -f1)
H=$(echo "$SIZE" | cut -dx -f2)
echo "screen $W x $H" >> "$OUT/screen.txt"
BTN_X=$(( W / 2 )); BTN_Y=$(( H * 78 / 100 ))
TAB_Y=$(( H - 60 ))
# Pre-grant what the app asks for at first run, so the walk does not stop on a system dialog.
for p in POST_NOTIFICATIONS READ_EXTERNAL_STORAGE WRITE_EXTERNAL_STORAGE ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION READ_MEDIA_VIDEO READ_MEDIA_IMAGES; do adb shell pm grant com.mira.app android.permission.$p; done
adb shell pm grant com.mira.app android.permission.POST_NOTIFICATIONS 2>/dev/null
adb shell pm list packages | grep mira > "$OUT/packages.txt" || true
adb shell am start -W -n com.mira.app/com.lagradost.cloudstream3.ui.account.AccountSelectActivity2 > "$OUT/launch.txt" 2>&1
sleep 12
adb shell dumpsys window | grep -E 'mCurrentFocus' >> "$OUT/launch.txt" || true
adb logcat -d -t 400 > "$OUT/logcat-launch.txt" || true
adb exec-out screencap -p > "$OUT/01-launch.png"
adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' > "$OUT/01-focus.txt"
adb exec-out uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/01-ui.xml" || true
# If the app is not in front, ask the launcher for it instead of tapping a home screen.
if ! adb shell dumpsys window | grep -q 'com.mira.app'; then adb shell monkey -p com.mira.app -c android.intent.category.LAUNCHER 1 > "$OUT/monkey.txt" 2>&1; sleep 10; fi
adb exec-out screencap -p > "$OUT/02-after-launch.png"
# No blind coordinate taps here: at 78% of the height they land on the setup language
# list and silently switch the app locale (staging-mivo62 frames came back Catalan/English
# although the Arabic strings exist). emulator-walk.py drives setup, tabs and the playback
# probe by on-screen text instead.
python3 scripts/emulator-walk.py "$OUT" || true
adb logcat -d -t 6000 > "$OUT/logcat.txt" || true
# The bootstrap's own log, kept whole: the rolling buffer above loses it on a long first run.
adb logcat -d -s MiraBootstrap:I > "$OUT/logcat-bootstrap.txt" || true
