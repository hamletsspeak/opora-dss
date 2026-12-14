FROM node:24-bookworm-slim AS client
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
ARG VITE_API_URL
ARG VITE_SITE_URL
RUN npm run build

FROM nginx:alpine
ENV API_UPSTREAM=http://app:8787
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=client /app/dist /usr/share/nginx/html
EXPOSE 80
