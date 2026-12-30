#!/usr/bin/env bash
# Run all Linux Pen Helper tests from any directory.
set -u
cd "$(dirname "$0")" || exit 1
export PYTHONDONTWRITEBYTECODE=1
export PYTHONPATH="$PWD/src${PYTHONPATH:+:$PYTHONPATH}"

failed=0
run() {
  echo "==> $*"
  if ! "$@"; then
    echo "FAILED: $*" >&2
    failed=1
  fi
}

run python3 -m unittest discover -s tests -v

if command -v node >/dev/null 2>&1; then
  run node --test tests/test_gnome_keyboard.mjs
  if node --input-type=module -e "import('jsdom').catch(() => process.exit(1))" >/dev/null 2>&1; then
    run node --test tests/test_chrome_content.mjs
  else
    echo "SKIPPED: Chrome content-script tests (optional jsdom is not installed; run npm install)."
  fi
  for f in chrome-extension/*.js gnome-extension/*.js; do
    run node --check "$f"
  done
else
  echo "FAILED: Node.js is required for the JavaScript tests." >&2
  failed=1
fi

run bash -n install.sh
run bash -n uninstall.sh
# The one-line installer is not included in the release archive.
if [[ -e get.sh ]]; then
  run bash -n get.sh
fi
exit "$failed"
