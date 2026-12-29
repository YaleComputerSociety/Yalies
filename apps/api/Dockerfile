FROM node:22.23.3-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
# Install from manifests alone so source edits reuse this layer. npm ci checks the
# lockfile against every workspace manifest, even those it does not install.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/pipeline/package.json apps/pipeline/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# The root postinstall builds shared code, which is not copied yet.
RUN npm pkg delete scripts.postinstall && npm ci -w yalies-backend -w yalies-shared --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build:shared && npm exec -w yalies-backend -- tsc
RUN npm prune --omit=dev --ignore-scripts -w yalies-backend -w yalies-shared --no-audit --no-fund
FROM node:22.23.3-slim
WORKDIR /workspace
ENV NODE_ENV=production
COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/packages/shared ./packages/shared
COPY --from=build /workspace/apps/api ./apps/api
WORKDIR /workspace/apps/api
CMD ["node", "build/index.js"]
