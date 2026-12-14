#!/usr/bin/env bash
set -Eeuo pipefail
id=${1:?release id required}
sha=${2:?commit required}
[[ "$id" =~ ^[0-9]+-[a-f0-9]{12}$ && "$sha" =~ ^[a-f0-9]{40}$ ]]
repo=${RUNRACE_REPO:-/home/ec2-user/runrace}
repo=$(realpath "$repo")
[[ "$repo" = /*/runrace ]]
releases="${repo}-backend-releases"
mkdir -p "$releases"
exec 9>"$releases/deploy.lock"
flock -n 9 || { echo 'Another backend deploy is running' >&2; exit 1; }
jar="$repo/backend/target/backend-0.0.1-SNAPSHOT.jar"
backup="$releases/$id-previous.jar"
candidate="$releases/$id.jar"
[[ -s "$jar" && ! -e "$backup" && ! -e "$candidate" ]]
available_kb=$(df -Pk "$releases" | awk 'NR==2 {print $4}')
needed_kb=$(( $(du -k "$jar" | cut -f1) * 3 + 262144 ))
(( available_kb >= needed_kb )) || { echo 'Insufficient disk space for build and rollback artifacts' >&2; exit 1; }
build=$(mktemp -d "$releases/build-$id-XXXXXX")
switched=0
health() {
  local attempt
  for ((attempt=0; attempt<30; attempt++)); do
    if sudo systemctl is-active --quiet runrace &&
      curl -fsS --max-time 3 http://127.0.0.1:8081/actuator/health |
        grep -Eq '"status"[[:space:]]*:[[:space:]]*"UP"'; then return 0; fi
    sleep 2
  done
  return 1
}
finish() {
  local code=$?
  trap - EXIT
  if (( code != 0 && switched )); then
    echo "Backend deploy failed; restoring $backup" >&2
    if cp "$backup" "$jar.next-$id" && mv -Tf "$jar.next-$id" "$jar" &&
      sudo systemctl restart runrace && health; then
      echo 'Backend rollback verified (database changes are NOT rolled back)' >&2
    else
      echo 'ROLLBACK FAILED: restore the saved JAR and investigate' >&2
      code=2
    fi
  fi
  # Only this unique build directory is disposable here; old JARs are pruned after success.
  if [[ "$build" = "$releases/build-$id-"* && -d "$build" && ! -L "$build" ]]; then
    rm -rf -- "$build"
  fi
  exit "$code"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

cd "$repo"
git fetch origin main
[[ "$(git rev-parse origin/main)" = "$sha" ]] || { echo 'origin/main changed; refusing different code' >&2; exit 1; }
git merge --ff-only origin/main
[[ "$(git rev-parse HEAD)" = "$sha" ]]
cp "$jar" "$backup"
git archive "$sha" backend | tar -x -C "$build"
mkdir -p "$build/backend/src/main/resources"
printf '%s\n' "$sha" > "$build/backend/src/main/resources/runrace-build-sha.txt"
(cd "$build/backend" && MAVEN_OPTS=-Xmx512m bash ./mvnw -q package -DskipTests)
test -s "$build/backend/target/backend-0.0.1-SNAPSHOT.jar"
cp "$build/backend/target/backend-0.0.1-SNAPSHOT.jar" "$candidate"
cp "$candidate" "$jar.next-$id"
switched=1
mv -Tf "$jar.next-$id" "$jar"
sudo systemctl restart runrace
health
api=$(curl -fsS --max-time 10 http://127.0.0.1:8081/api/public/release-contract)
read -r kind api_sha min max features <<< "$api"
expected_features='personal-running exploration private-imported-routes badge-receipts'
[[ "$kind" = api && "$api_sha" = "$sha" && "$min" =~ ^[0-9]{1,5}$ &&
   "$max" =~ ^[0-9]{1,5}$ && "$features" = "$expected_features" ]]
web_manifest="${RUNRACE_WEB_ROOT:-/var/www/runrace}/runrace-release.txt"
required=1
if [[ -e "$web_manifest" ]]; then
  read -r kind web_sha required digest web_features < "$web_manifest"
  [[ "$kind" = web && "$web_sha" =~ ^[a-f0-9]{40}$ && "$required" =~ ^[0-9]{1,5}$ &&
     "$digest" =~ ^[a-f0-9]{64}$ && "$web_features" = "$expected_features" ]]
fi
(( 10#$min <= 10#$required && 10#$required <= 10#$max )) || { echo 'Incompatible web and API contracts' >&2; exit 1; }
printf '%s\n' "$backup" > "$releases/previous"
echo "Backend release verified: $sha (rollback JAR: $backup)"

# Keep only the rollback JAR. The running JAR lives at $jar, so the candidate copy
# and older releases are redundant. Other build dirs come from killed deploys
# (the lock is held, so none can be in use). Pruning never fails the deploy.
prune() {
  local old
  for old in "$releases"/*.jar; do
    if [[ -f "$old" && "$old" != "$backup" ]]; then rm -f -- "$old"; fi
  done
  for old in "$releases"/build-*; do
    if [[ -d "$old" && ! -L "$old" && "$old" != "$build" ]]; then rm -rf -- "$old"; fi
  done
}
prune || echo 'Warning: could not prune old backend artifacts' >&2
