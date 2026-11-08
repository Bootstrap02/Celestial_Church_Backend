 #!/usr/bin/env bash
 set -euo pipefail

 if [[ "$(git branch --show-current)" != "main" ]]; then
   echo "Refusing to push: the current branch is not main." >&2
   exit 1
 fi

 git add -A
 if ! git diff --cached --quiet; then
   git commit -m "Sync latest church platform updates" \
     -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
 fi

 git push origin HEAD:main
