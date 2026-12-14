#!/usr/bin/env bash
set -eu
name=$(basename "$0")
case "$name" in
  sudo) exec "$@" ;;
  sleep|restorecon) exit 0 ;;
  nginx) [[ "$TEST_FAIL" != nginx ]] ;;
  df) printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nfixture 1048576 0 1048576 0%% /\n' ;;
  systemctl)
    echo "$*" >> "$TEST_LOG"
    if [[ "$1" = restart && "$TEST_FAIL" = restart && $(cat "$RUNRACE_REPO/backend/target/backend-0.0.1-SNAPSHOT.jar") = new-jar ]]; then exit 1; fi ;;
  curl)
    # curl treats extra positional arguments as additional URLs.
    while [[ "$1" = -* ]]; do
      case "$1" in
        --max-time|--resolve) shift 2 ;;
        -fsS) shift ;;
        *) exit 2 ;;
      esac
    done
    [[ $# = 1 ]] || exit 2
    url=${!#}
    if [[ "$url" = *api/public/release-contract ]]; then
      printf 'api %s 1 %s personal-running exploration private-imported-routes badge-receipts' "${TEST_API_SHA}" "${TEST_API_MAX:-2}"
    elif [[ "$url" = *actuator/health ]]; then
      if [[ "$TEST_FAIL" = backend && $(cat "$RUNRACE_REPO/backend/target/backend-0.0.1-SNAPSHOT.jar") = new-jar ]]; then exit 22; fi
      printf '{"status":"UP"}'
    else
      if [[ "$TEST_FAIL" = web && "$(readlink -f "$RUNRACE_WEB_ROOT")" = */"$TEST_WEB_BAD_ID" ]]; then exit 22; fi
      route=${url#https://runrace.co.kr}
      file="$RUNRACE_WEB_ROOT${route%/}.html"
      [[ "$route" != / ]] || file="$RUNRACE_WEB_ROOT/index.html"
      [[ "$route" != /runrace-release.txt ]] || file="$RUNRACE_WEB_ROOT/runrace-release.txt"
      cat "$file"
    fi ;;
  *) exit 127 ;;
esac
