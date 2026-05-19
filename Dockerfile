# ── Stage 1: install dependencies ────────────────────────────────────────────
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# ── Stage 2: application (dev server / unit+API tests) ───────────────────────
FROM node:20-alpine AS app
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# Source is bind-mounted at runtime; node_modules are preserved via anon volume
EXPOSE 3000
CMD ["npm", "run", "dev"]

# ── Stage 3: playwright (UI integration tests) ───────────────────────────────
FROM mcr.microsoft.com/playwright:v1.60.0-noble AS playwright
WORKDIR /app
COPY package*.json ./
RUN npm ci
# Source is bind-mounted at runtime; node_modules are preserved via anon volume
CMD ["npx", "playwright", "test"]
