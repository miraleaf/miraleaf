# syntax=docker/dockerfile:1.7
# Miraleaf server: collaboration API + web UI + DeepSeek Harness. Papers are compiled on
# each user's computer by the Miraleaf desktop app (desktop/), never here. The image does
# carry a small TeX so the server can render single fragments (a TikZ picture, a plot) for
# people in a plain browser — see lib/snippets.mjs. Build with --build-arg MIRALEAF_TEX=0
# for an image without TeX (about 700 MB smaller); the feature then reports itself off.

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG MIRALEAF_TEX=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      git ca-certificates tini python3 poppler-utils \
    && if [ "$MIRALEAF_TEX" = "1" ]; then apt-get install -y --no-install-recommends \
      texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-pictures \
      texlive-science texlive-fonts-recommended preview-latex-style lmodern; fi \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 MIRALEAF_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["node", "bin/server.mjs"]
