#!/usr/bin/env bash
set -euo pipefail
umask 077

repo=https://github.com/hamletsspeak/opora-dss.git
site=/opt/klar
state=/var/lib/klar-autodeploy
releases="$state/releases"
mirror="$state/source.git"

mkdir -p "$releases"
exec 9>"$state/deploy.lock"
flock -n 9 || exit 0

compose() {
    local directory=$1
    shift
    local options=(--project-directory "$directory" -p opora-dss -f "$directory/compose.yaml")
    if [[ -f "$directory/.deploy-images.yaml" ]]; then
        options+=(-f "$directory/.deploy-images.yaml")
    fi
    docker compose "${options[@]}" "$@"
}

activate() {
    local directory=$1
    compose "$directory" up -d --no-build --pull never --wait --wait-timeout 90 || return
    curl --fail --silent --show-error --retry 8 --retry-connrefused --retry-delay 1 \
        --max-time 5 http://127.0.0.1:5173/api/health >/dev/null || return
    curl --fail --silent --show-error --max-time 5 http://127.0.0.1:5173/lab >/dev/null
}

remove_release() {
    local directory=$1
    local revision=${directory##*/}
    docker image rm "klar-app:$revision" "klar-web:$revision" >/dev/null 2>&1 || true
    rm -rf -- "$directory"
}

if [[ ! -d "$mirror" ]]; then
    git init --bare --quiet "$mirror"
fi
GIT_TERMINAL_PROMPT=0 git --git-dir="$mirror" fetch --quiet --depth=1 --no-tags "$repo" refs/heads/main
revision=$(git --git-dir="$mirror" rev-parse --verify FETCH_HEAD^{commit})
current=$(readlink "$state/current" || true)
release="$releases/$revision"
if [[ "$current" == "$release" ]]; then
    echo "Already deployed $revision"
    exit 0
fi

echo "Building $revision"
mkdir -p "$release"
git --git-dir="$mirror" archive "$revision" | tar -xf - -C "$release"
ln -sfn "$site/.env" "$release/.env"
ln -sfn "$site/backend/.env" "$release/backend/.env"
cat > "$release/.deploy-images.yaml" <<EOF
services:
  app:
    image: klar-app:$revision
  web:
    image: klar-web:$revision
EOF

if ! COMPOSE_PARALLEL_LIMIT=1 APP_COMMIT="$revision" compose "$release" build; then
    remove_release "$release"
    exit 1
fi

if ! activate "$release"; then
    echo "Health check failed for $revision, restoring the preceding version" >&2
    activate "${current:-$site}"
    remove_release "$release"
    exit 1
fi

ln -sfn "$release" "$state/current.next"
mv -Tf "$state/current.next" "$state/current"
echo "Deployed $revision"

for old in "$releases"/*; do
    [[ -d "$old" && "$old" != "$release" && "$old" != "$current" && ${old##*/} =~ ^[0-9a-f]{40}$ ]] || continue
    remove_release "$old"
done
docker buildx prune --force --max-used-space 1gb
