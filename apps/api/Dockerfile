# syntax=docker/dockerfile:1.7
# june API. Build from the repo root: docker build -f apps/api/Dockerfile -t june-api .
# The app is bundled into one file, so the image carries Bun, that file, the sqlite-vec native
# library and the docker CLI (the API creates Sandbox containers through the host's Docker socket, ADR-0011).
# Literal FROM lines, so Dependabot can bump the Bun image.
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS base

# sqlite-vec ships only glibc builds, so build vec0.so from the pinned release source against musl.
FROM base AS vec
ARG SQLITE_VEC_VERSION=0.1.9
ARG SQLITE_VEC_SHA256=b87cdda12112657ba5ab8842f0088a4090982eaf41f22b2bd6d495b81765a8c9
RUN apk add --no-cache build-base sqlite-dev
WORKDIR /src
# musl has no u_int*_t typedefs, hence the -D flags.
RUN wget -q -O vec.zip "https://github.com/asg017/sqlite-vec/releases/download/v${SQLITE_VEC_VERSION}/sqlite-vec-${SQLITE_VEC_VERSION}-amalgamation.zip" \
 && echo "${SQLITE_VEC_SHA256}  vec.zip" | sha256sum -c - \
 && unzip -q vec.zip \
 && arch="$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')" \
 && dir="/out/node_modules/sqlite-vec-linux-${arch}" \
 && mkdir -p "$dir" \
 && gcc -shared -fPIC -O2 -Du_int8_t=uint8_t -Du_int16_t=uint16_t -Du_int64_t=uint64_t sqlite-vec.c -o "$dir/vec0.so" \
 && strip "$dir/vec0.so" \
 && printf '{"name":"sqlite-vec-linux-%s","version":"%s"}' "$arch" "${SQLITE_VEC_VERSION}" > "$dir/package.json"

FROM base AS build
WORKDIR /app
COPY package.json bun.lock ./
# The lockfile covers every workspace, so a frozen install needs each manifest.
COPY apps/web/package.json ./apps/web/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/tokens/package.json ./packages/tokens/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --production --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY apps ./apps
COPY packages/contracts ./packages/contracts
# sqlite-vec stays external: it loads a platform .so. Migrations sit beside the bundle, where
# `import.meta.dir/migrations` finds them.
RUN bun build apps/api/main.ts --target=bun --minify --external sqlite-vec --outfile /out/main.js \
 && bun build apps/seed/main.ts --target=bun --minify --external sqlite-vec --outfile /out/seed.js \
 && cp -r src/store/migrations /out/migrations \
 && mkdir -p /out/node_modules \
 && cp -rL node_modules/sqlite-vec /out/node_modules/

FROM base AS runtime
RUN apk add --no-cache docker-cli
WORKDIR /app
COPY --from=build /out ./
COPY --from=vec /out/node_modules ./node_modules
COPY prompts ./prompts
COPY SOUL.md ./
ENV NODE_ENV=production
EXPOSE 3000
USER bun
CMD ["bun", "/app/main.js"]
