#!/bin/sh
# Start the local Postgres (port 5433) and the dev server (port 8790) for testing.
su claude -c "/usr/lib/postgresql/16/bin/pg_ctl -D /tmp/pgdata -o '-p 5433 -k /tmp' -l /tmp/pg.log start" >/dev/null 2>&1; sleep 2
pkill -f "node server.js"; cd "$(dirname "$0")" && (nohup node server.js > /tmp/dev.log 2>&1 &); sleep 1
