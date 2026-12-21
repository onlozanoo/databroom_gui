#!/usr/bin/env bash
# Install Databroom Core from its repository (tests.yml): the first branch of $BRANCHES that exists there,
# otherwise main. CORE_REPOSITORY is the repository's URL.
set -euo pipefail

ref=main
for branch in ${BRANCHES:-}; do
  if git ls-remote --exit-code --heads "$CORE_REPOSITORY" "refs/heads/$branch" > /dev/null; then
    ref=$branch
    break
  fi
done
echo "Databroom Core from $CORE_REPOSITORY, branch $ref"
python -m pip install --upgrade pip
python -m pip install "databroom @ git+$CORE_REPOSITORY@$ref"
python -c "import importlib.metadata as m; print('databroom', m.version('databroom'))"
