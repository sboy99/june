# Heavier Sandbox image with a headless browser, for the `browser` tool only.
# Built separately from the base image (deploy/sandbox/Dockerfile); the base image stays small.
# Build: docker build -t june-sandbox-browser:latest deploy/sandbox/browser
# Name it with JUNE_BROWSER_IMAGE. Playwright runs as its own Node process here, not under Bun.
# Keep the tag and the npm version in step.
FROM mcr.microsoft.com/playwright:v1.49.0-noble

WORKDIR /opt/june-browser
COPY package.json browse.mjs ./
RUN npm install --omit=dev --no-audit --no-fund \
 && mkdir -p /work \
 && chmod 777 /work

# The container runs as the host uid with a read-only root: keep browser state in the tmpfs.
ENV HOME=/tmp
WORKDIR /work
CMD ["sleep", "infinity"]
