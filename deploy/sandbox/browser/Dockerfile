# Heavier Sandbox image with a headless browser, for the `browser` tool only.
# Built separately from the base image (deploy/sandbox/Dockerfile); the base image stays small.
# Build: docker build -t june-sandbox-browser:latest deploy/sandbox/browser
# Name it with JUNE_BROWSER_IMAGE. Playwright runs as its own Node process here, not under Bun.
# Only the headless Chromium shell is installed (not the full Playwright image with three browsers).
FROM node:26-bookworm-slim

# Fixed path: at runtime HOME=/tmp and the uid is the host's, so the default ~/.cache would not be found.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /opt/june-browser
COPY package.json browse.mjs ./
RUN npm install --omit=dev --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && mkdir -p /work \
 && chmod 777 /work

# The container runs as the host uid with a read-only root: keep browser state in the tmpfs.
ENV HOME=/tmp
WORKDIR /work
CMD ["sleep", "infinity"]
