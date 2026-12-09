#!/usr/bin/env bash
# Usage: check-image-size.sh <image> <max-mb>. Fails when the image is larger than the budget.
set -euo pipefail
image="$1"; max_mb="$2"
bytes="$(docker image inspect --format '{{.Size}}' "$image")"
mb=$(( bytes / 1000000 ))
echo "$image: ${mb} MB (budget ${max_mb} MB)"
[ "$mb" -le "$max_mb" ] || { echo "image is over its size budget" >&2; exit 1; }
