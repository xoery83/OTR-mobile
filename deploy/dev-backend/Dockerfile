FROM node:24-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY backend ./backend
COPY assets/TripXO-AppIcon.png ./assets/TripXO-AppIcon.png
COPY src/data ./src/data
COPY src/domain ./src/domain
COPY scripts/source-pdf-v2-linux/profile.mjs ./scripts/source-pdf-v2-linux/profile.mjs
COPY src/data/auth/accountGeneration.ts src/data/auth/accountRequestContext.ts ./src/data/auth/
RUN npm run backend:build && npm run backend:build:capture

FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app
RUN useradd --system --uid 10001 --create-home otr \
    && mkdir -p /var/lib/otr \
    && chmod 0755 /var/lib/otr

COPY --from=build --chown=otr:otr /app/dist/server.mjs ./server.mjs
COPY --from=build --chown=otr:otr /app/dist/server-capture.mjs ./server-capture.mjs

USER otr
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
