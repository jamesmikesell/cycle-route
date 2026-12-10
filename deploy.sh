#!/bin/sh

if [ -z "$(git status --porcelain)" ]; then
  old_branch=$(git branch --show-current)
  git checkout -d

  rm -rf docs
  version="$(git rev-parse --short HEAD)-$(date +%m%d%y%H%M)"

  VITE_APP_VERSION="$version" npm run build:pages

  git add -A
  git commit -m "build(deploy): deploying "$(git rev-parse --short HEAD)
  git push origin HEAD:deploy --force
  git checkout $old_branch
else 
  echo "Error: commit all changes before attempting deploying"
  exit 1
fi
