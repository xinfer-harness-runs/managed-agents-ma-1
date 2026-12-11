# One image for the server and the web table (R51); the proxy runs from it too, as `node dist/proxy/main.js`.
FROM node:22-bookworm-slim AS base
RUN npm install -g pnpm@10.28.0
WORKDIR /app

# The build: every dependency, then the server, the proxy and the web table into dist/.
FROM base AS build
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Only what runs.
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/server/main.js"]
