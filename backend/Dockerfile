FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY server/reports/requirements.txt ./server/reports/
COPY scripts/setup-pdf.mjs ./scripts/
RUN node scripts/setup-pdf.mjs

FROM base AS checked
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY tests ./tests
COPY data/examples ./data/examples
COPY data/ecommerce ./data/ecommerce
COPY data/llm-benchmark ./data/llm-benchmark
RUN npm run build && npm test && npm prune --omit=dev --no-audit --no-fund

FROM base AS api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/app/runtime \
    REPORT_PYTHON=/app/.venv/bin/python
COPY --from=checked /app/package.json ./
COPY --from=checked /app/node_modules ./node_modules
COPY --from=checked /app/server ./server
COPY --from=checked /app/shared ./shared
COPY --from=checked /app/data ./data
RUN mkdir -p /app/runtime && chown node:node /app/runtime
ARG APP_COMMIT
ENV APP_COMMIT=${APP_COMMIT}
USER node
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "server/index.ts"]
