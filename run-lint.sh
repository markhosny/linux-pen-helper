#!/usr/bin/env bash
# Run formatters' check mode plus Ruff, ESLint, and ShellCheck.
set -u
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:$PATH"

failed=0
run() {
  echo "==> $*"
  if ! "$@"; then
    echo "FAILED: $*" >&2
    failed=1
  fi
}

if command -v ruff >/dev/null 2>&1; then
  run ruff check src tests chrome-install
  run ruff format --check src tests chrome-install
else
  echo "FAILED: ruff is required for Python lint." >&2
  failed=1
fi

if [[ -x node_modules/.bin/eslint ]]; then
  run node_modules/.bin/eslint -c eslint.config.mjs chrome-extension gnome-extension tests
else
  echo "FAILED: eslint is required; run npm install." >&2
  failed=1
fi

if [[ -x node_modules/.bin/prettier ]]; then
  run node_modules/.bin/prettier --check \
    chrome-extension gnome-extension tests \
    package.json README.md docs/DEVELOPMENT.md
else
  echo "FAILED: prettier is required; run npm install." >&2
  failed=1
fi

if command -v shellcheck >/dev/null 2>&1; then
  run shellcheck install.sh uninstall.sh get.sh run-tests.sh run-lint.sh
else
  echo "FAILED: shellcheck is required." >&2
  failed=1
fi

exit "$failed"
