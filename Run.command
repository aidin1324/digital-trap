#!/bin/bash
set -eu
cd "$(dirname "$0")"
umask 077

if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
fi

.venv/bin/python -c 'import flask' 2>/dev/null || .venv/bin/python -m pip install -r requirements.txt

mkdir -p .state
if [ ! -f .state/operator ]; then
  .venv/bin/python -c 'import secrets; print(secrets.token_urlsafe(24))' > .state/operator
fi

printf 'Local operator key  %s\n' "$(cat .state/operator)"
if command -v open >/dev/null; then
  (sleep 1; open http://127.0.0.1:5182/) &
fi

exec .venv/bin/python app.py
