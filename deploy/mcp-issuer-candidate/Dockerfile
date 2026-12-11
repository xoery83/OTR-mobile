FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY mcp/package.json mcp/package-lock.json ./mcp/
COPY browser/auth-consent/package.json browser/auth-consent/package-lock.json ./browser/auth-consent/
RUN npm ci --ignore-scripts && npm ci --prefix mcp --ignore-scripts \
 && npm ci --prefix browser/auth-consent --ignore-scripts
COPY deploy/mcp-issuer-candidate/config.mjs deploy/mcp-issuer-candidate/check-ingress.mjs /artifact/
COPY backend ./backend
COPY mcp ./mcp
COPY browser/auth-consent ./browser/auth-consent
COPY src ./src
COPY docs/mcp ./docs/mcp
COPY assets/TripXO-AppIcon.png assets/google-sign-in-mark.png ./assets/
COPY scripts/auth/build-oauth-consent.mjs ./scripts/auth/build-oauth-consent.mjs
COPY scripts/source-pdf-v2-linux/profile.mjs ./scripts/source-pdf-v2-linux/profile.mjs
RUN node backend/src/mcpIssuer/build.mjs /artifact/index.mjs \
 && node scripts/auth/build-oauth-consent.mjs /artifact/browser.mjs \
 && cp backend/src/mcpIssuer/package*.json backend/src/mcpIssuer/start.mjs /artifact/ \
 && npm ci --prefix /artifact --ignore-scripts --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /artifact
COPY --from=build --chown=node:node /artifact/ ./
USER node
CMD ["node", "start.mjs"]
