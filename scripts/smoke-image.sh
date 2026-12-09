#!/usr/bin/env bash
# Usage: smoke-image.sh <image>. Proves an app image can load the sqlite-vec extension and has its migrations.
set -euo pipefail
docker run --rm --entrypoint sh "$1" -c '
  cd /app
  test -d migrations
  bun -e "
    import { Database } from \"bun:sqlite\";
    import * as vec from \"sqlite-vec\";
    const db = new Database(\":memory:\");
    vec.load(db);
    console.log(\"vec_version\", db.query(\"select vec_version() as v\").get().v);
  "
'
