FROM node:26-alpine AS build
WORKDIR /src
# keep pnpm on the same major version that wrote pnpm-lock.yaml (Node 25+ no longer bundles corepack)
RUN npm install -g pnpm@10
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY src ./src
RUN pnpm run build

FROM node:26-alpine
#ENV LOG_LEVEL=3
#ENV MQTT_HOST=1.1.1.1
#ENV RINNAI_HOST=2.2.2.2
#ENV RINNAI_PORT=27847
WORKDIR /app
# esbuild bundles all dependencies into index.js, so no node_modules are needed at runtime
COPY --from=build /src/dist/index.js .
CMD ["node", "index.js"]
