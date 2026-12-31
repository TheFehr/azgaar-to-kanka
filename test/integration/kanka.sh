#!/usr/bin/env bash
# Start or stop a throwaway Kanka for the integration tests.
#   test/integration/kanka.sh up     boots Kanka, writes the API token to test/integration/.token
#   test/integration/kanka.sh down   removes containers and data
# Uses kankaVersion from package.json; pick another with KANKA_VERSION=3.17
set -euo pipefail
cd "$(dirname "$0")"
port=${KANKA_TEST_PORT:-18081}
if [ "${1:-}" = up ]; then
  export KANKA_VERSION=${KANKA_VERSION:-$(node -p 'require("../../package.json").kankaVersion')}
  echo "Kanka CE $KANKA_VERSION"
else
  export KANKA_VERSION=${KANKA_VERSION:-unused}
fi
dc() { docker compose -p "azgaar-to-kanka-test-$port" "$@"; }

case "${1:-}" in
  up)
    cat > .env <<EOF
APP_NAME="Kanka test"
APP_URL=http://localhost:$port
APP_ENV=local
APP_KEY=base64:$(head -c 32 /dev/urandom | base64)
APP_EMAIL=kanka@example.com
APP_EMAIL_ENABLED=false
APP_REGISTRATION_ENABLED=true
APP_INVITATION_REQUIRED=false
FRONT_DOMAIN=localhost
APP_DOMAIN=localhost
API_DOMAIN=api.localhost
DB_CONNECTION=mysql
DB_HOST=mariadb
DB_PORT=3306
DB_DATABASE=kanka
DB_USERNAME=kanka
DB_PASSWORD=localtest
DB_ROOT_PASSWORD=localtest
CACHE_DRIVER=redis
CACHE_PREFIX=kanka
SESSION_DRIVER=database
QUEUE_DRIVER=sync
REDIS_HOST=redis
REDIS_PORT=6379
FILESYSTEM_DRIVER=public
SCOUT_DRIVER=meilisearch
SCOUT_QUEUE=true
MEILISEARCH_HOST=http://meilisearch:7700
MEILISEARCH_KEY=localtest-meilisearch-key
API_THROTTLE_LIMIT=6000
API_THROTTLE_SUBSCRIBER_LIMIT=6000
EOF
    chmod 666 .env
    dc up -d
    for i in $(seq 90); do
      # not piped: with pipefail, grep -q exiting early would fail the pipeline
      logs=$(dc logs kanka 2>&1)
      if grep -q 'ls.io-init. done' <<<"$logs"; then break; fi
      if [ "$i" = 90 ]; then echo "Kanka did not become ready" >&2; dc logs kanka | tail -50 >&2; exit 1; fi
      sleep 4
    done
    dc exec -T -u 1000 kanka php < seed.php > .token
    [ -s .token ] || { echo "could not create an API token" >&2; exit 1; }
    echo "Kanka is up on port $port"
    ;;
  logs) dc logs ;;
  down)
    dc down -v
    rm -f .env .token
    ;;
  *) echo "usage: $0 up|down|logs" >&2; exit 2 ;;
esac
