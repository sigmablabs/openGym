#!/bin/sh
# Runs openGym without Docker: api (:3000), MCP over HTTP (:3100) and the gateway (:8080) that
# stands in for the web container. Reads ./.env. Ctrl-C stops all three.
set -e
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
trap 'kill 0' INT TERM EXIT
node api/server.js &
MCP_LOG_CALLS=1 MCP_PORT=3100 OPENGYM_API_URL=http://127.0.0.1:3000 node mcp/src/http.js &
node contrib/local-gateway.mjs &
wait
