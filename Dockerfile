FROM node:22-alpine

WORKDIR /app

COPY package.json server.js ./
COPY src ./src
COPY public ./public
COPY modules ./modules
COPY hooks ./hooks
COPY scripts ./scripts
COPY config.example.json .env.example ./

RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
