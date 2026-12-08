# Image for june's per-Session Sandbox containers.
# Build: docker build -t june-sandbox:latest deploy/sandbox
# The container runs `sleep infinity`; every Tool call is a `docker exec`.
FROM alpine:3.20

RUN apk add --no-cache bash coreutils findutils grep sed gawk git curl jq python3 \
 && mkdir -p /work \
 && chmod 777 /work

WORKDIR /work
CMD ["sleep", "infinity"]
