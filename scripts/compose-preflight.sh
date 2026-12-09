#!/usr/bin/env bash
# Checks what `docker compose up` needs: .env values, the June home, and that the Docker daemon sees it.
# Run it from the repo root. It creates the June home directories when they are missing.
set -euo pipefail

cd "$(dirname "$0")/.."
[ -f .env ] || { echo "no .env: copy .env.example and fill it in" >&2; exit 1; }
set -a; . ./.env; set +a

fail=0
need() { [ -n "${!1:-}" ] || { echo "missing in .env: $1 ($2)" >&2; fail=1; }; }
need HOST_UID "id -u"
need HOST_GID "id -g"
need DOCKER_GID "Linux: stat -c %g /var/run/docker.sock; Docker Desktop: 0"
need JUNE_HOST_DIR "absolute path of your June home"
[ "$fail" = 0 ] || exit 1

case "$JUNE_HOST_DIR" in /*) ;; *) echo "JUNE_HOST_DIR must be an absolute path" >&2; exit 1 ;; esac
mkdir -p "$JUNE_HOST_DIR/data/workspaces" "$JUNE_HOST_DIR/skills"

image="${JUNE_SANDBOX_IMAGE:-june-sandbox:latest}"
docker image inspect "$image" >/dev/null 2>&1 || { echo "Sandbox image $image is missing: docker compose --profile sandbox-images build" >&2; exit 1; }

# The daemon must see the same directory the app containers will: write from a throwaway container and read it back here.
probe=".preflight-$$"
docker run --rm --user "$HOST_UID:$HOST_GID" --entrypoint sh -v "$JUNE_HOST_DIR/data/workspaces:/work" "$image" -c "touch /work/$probe"
if [ -e "$JUNE_HOST_DIR/data/workspaces/$probe" ]; then
  rm -f "$JUNE_HOST_DIR/data/workspaces/$probe"
  echo "ok: the Docker daemon sees $JUNE_HOST_DIR"
else
  echo "the Docker daemon does not see $JUNE_HOST_DIR (on Docker Desktop, share the folder in Settings > Resources > File sharing)" >&2
  exit 1
fi
