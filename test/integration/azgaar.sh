#!/usr/bin/env bash
# Start or stop a local, pinned Azgaar for the end-to-end test.
#   test/integration/azgaar.sh up     builds and serves it on http://localhost:18090/
#   test/integration/azgaar.sh down   removes the container
set -euo pipefail
version=v$(node -p 'require(process.argv[1]).azgaarVersion' "$(cd "$(dirname "$0")/../.." && pwd)/package.json")
port=${AZGAAR_TEST_PORT:-18090}
name=azgaar-to-kanka-test-azgaar-$port

case "${1:-}" in
  up)
    # Not their Dockerfile: it leaves out docs/, which their build reads
    docker build -q -t "azgaar-to-kanka-test-azgaar:$version" - <<DOCKERFILE
FROM node:24-alpine AS build
ADD https://github.com/Azgaar/Fantasy-Map-Generator.git#$version /app
WORKDIR /app
RUN npm ci && NETLIFY=true npm run build
FROM nginx:stable-alpine
COPY --from=build /app/dist /usr/share/nginx/html
DOCKERFILE
    docker run -d --name "$name" -p "127.0.0.1:$port:80" "azgaar-to-kanka-test-azgaar:$version" > /dev/null
    for i in $(seq 30); do
      if curl -fs "http://localhost:$port/" > /dev/null; then echo "Azgaar $version is up on http://localhost:$port/"; exit; fi
      sleep 1
    done
    echo "Azgaar did not become ready" >&2
    docker logs "$name" >&2
    exit 1
    ;;
  down) docker rm -f "$name" > /dev/null 2>&1 || true ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
