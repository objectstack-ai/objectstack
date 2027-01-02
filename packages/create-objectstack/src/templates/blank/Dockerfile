# Container build for this ObjectStack app.
#
#   docker build -t my-app .
#   docker run -p 8080:8080 \
#     -e OS_DATABASE_URL="postgres://user:pass@db-host:5432/myapp" \
#     -e OS_BASE_URL="https://crm.example.com" \
#     -e OS_AUTH_SECRET -e OS_SECRET_KEY \
#     -v my-app-data:/srv/app/.objectstack \
#     my-app
#
# Or run the full app + Postgres stack: see docker-compose.yml.
# Docs: https://objectstack.ai/docs/deployment/self-hosting

# ── Build stage: compile TypeScript metadata to the artifact ─────────
FROM node:24-slim AS build
WORKDIR /app
# Installs from the lockfile this project carries, so commit it: scaffolding
# writes pnpm-lock.yaml when it installs with pnpm, package-lock.json with npm.
# pnpm runs through Corepack at the major .github/workflows/ci.yml pins; keep
# the two in step (unpinned, Corepack takes the registry's newest major).
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* package-lock.json* ./
RUN if [ -f pnpm-lock.yaml ]; then corepack pnpm@10 install --frozen-lockfile; \
    elif [ -f package-lock.json ]; then npm ci; \
    else echo "No lockfile: run pnpm install or npm install, then commit it." >&2; exit 1; fi
COPY . .
RUN npx os build              # → dist/objectstack.json

# ── Runtime: the official ObjectStack runtime image ──────────────────
# Ships Node + @objectstack/cli with `os start`, a non-root user, the
# /api/v1/health HEALTHCHECK, and OS_ARTIFACT_PATH/OS_PORT preset (port 8080)
# — see the self-hosting guide linked above.
#
# Scaffolding left the tag below unpinned. `latest` floats to the newest stable
# release, which is unrelated to the @objectstack/cli your app resolves, so
# pin it to that version, the CLI that builds your artifact, before you deploy.
# A daily snapshot (X.Y.Z-next.YYYYMMDD.N) has no image: move the
# @objectstack/* packages to a released version first, then pin that one.
FROM ghcr.io/objectstack-ai/objectstack:latest
COPY --from=build --chown=node:node /app/dist/objectstack.json /srv/app/objectstack.json
# Uploaded files are written under this directory. Creating it as the image's
# user lets that user write to a new volume mounted on it, which would otherwise
# belong to root. docker-compose.yml mounts one; do the same wherever else you
# run this image, or the files go with the container.
RUN mkdir -p /srv/app/.objectstack

# OS_DATABASE_URL, OS_AUTH_SECRET, and OS_SECRET_KEY are injected at runtime —
# never bake them into the image.
