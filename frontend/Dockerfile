# ==============================================================================
# VaultDAO — Frontend multi-stage Dockerfile
#
# Stages:
#   builder  — installs deps, runs `npm run build`, produces /app/dist
#   dev      — Vite dev server with hot reload (used by docker-compose.yml)
#   runner   — production Nginx image with SPA fallback + security headers
#
# The repo uses package-lock.json (npm).  pnpm-lock.yaml exists only at the
# workspace root and is NOT used for the frontend build.
# ==============================================================================

# ---- builder ----------------------------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# Copy lockfile and manifest first so the layer is cached unless deps change.
# Only package-lock.json — the repo canonical lockfile.  pnpm-lock.yaml is
# intentionally NOT copied here (it belongs to the workspace root, not to the
# frontend package).
COPY package.json package-lock.json ./

RUN npm ci --legacy-peer-deps

# Copy the rest of the source after deps are installed.
COPY . .

RUN npm run build


# ---- dev --------------------------------------------------------------------
FROM node:22-alpine AS dev

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

COPY . .

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host"]


# ---- runner -----------------------------------------------------------------
FROM nginx:1.27-alpine AS runner

# Remove the default Nginx config that ships with the image.
RUN rm /etc/nginx/conf.d/default.conf

# Our server block (SPA fallback + security headers + gzip) is installed as a
# template: the image entrypoint runs envsubst on it at start-up, writing
# /etc/nginx/conf.d/default.conf. Only BACKEND_URL is substituted, so nginx
# runtime variables such as $uri are left untouched. BACKEND_URL (extra CSP
# connect-src origin) defaults to empty.
COPY nginx/default.conf /etc/nginx/templates/default.conf.template
ENV BACKEND_URL="" \
    NGINX_ENVSUBST_FILTER="^BACKEND_URL$"

# Let the unprivileged nginx user write the rendered config, cache and pid.
RUN chown -R nginx:nginx /etc/nginx/conf.d /var/cache/nginx \
 && touch /var/run/nginx.pid \
 && chown nginx:nginx /var/run/nginx.pid

# Copy compiled SPA assets from the builder stage.
COPY --from=builder /app/dist /usr/share/nginx/html

# Nginx runs as the built-in 'nginx' user (uid 101) — no root required at
# runtime.  The parent image already sets this up; we just make it explicit.
USER nginx

EXPOSE 80

# Healthcheck so compose and orchestrators can probe liveness without curl.
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://localhost/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
