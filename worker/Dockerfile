# Gumdrup worker image. Build from the web/ folder (the worker bundles code from web/src):
#   docker build -f worker/Dockerfile -t gumdrup-worker .
# One image runs both services: `node dist/index.cjs worker` or `node dist/index.cjs realtime`.

FROM node:22-slim AS build
WORKDIR /app
COPY worker/package.json worker/package-lock.json ./worker/
RUN cd worker && npm ci
COPY tsconfig.json ./
COPY src ./src
COPY worker ./worker
# Typecheck runs in CI (it needs the web app's node_modules); the bundle only needs esbuild.
RUN cd worker && npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY worker/package.json worker/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/worker/dist ./dist
USER node
EXPOSE 8080 8081
ENTRYPOINT ["node", "--enable-source-maps", "dist/index.cjs"]
CMD ["worker"]
