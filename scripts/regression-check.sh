#!/bin/sh
# MIVO local regression check (Engineering Guardian protocol).
# Runs the full desktop JS suite; Rust is checked when cargo exists,
# otherwise CI `prebuild` is the Rust gate and this script says so.
set -eu
cd "$(dirname "$0")/.."

for f in AGENTS.md \
  .agents/skills/mivo-engineering-guardian/SKILL.md \
  .agents/skills/mivo-engineering/SKILL.md \
  docs/engineering/FEATURE_HEALTH_REGISTRY.md \
  docs/engineering/REGRESSION_TESTING.md; do
  if [ ! -f "$f" ]; then
    echo "MISSING guardian file: $f" >&2
    exit 1
  fi
done
grep -q "mivo-engineering-guardian" AGENTS.md || {
  echo "AGENTS.md does not reference the guardian skill" >&2; exit 1; }

echo "== static smoke =="
node scripts/smoke.mjs

echo "== JS suite (mivo-desktop) =="
(cd mivo-desktop && npm test)

if command -v cargo >/dev/null 2>&1; then
  echo "== Rust tests =="
  cargo test --manifest-path mivo-desktop/src-tauri/Cargo.toml
else
  echo "cargo not found: Rust tests NOT run locally (CI prebuild gate only)."
fi
echo "Regression check done. Green here is necessary, not sufficient:"
echo "playback/UI proof still comes from the owner's PC log/frame."
