FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY *.mjs pdf-render-policy.cjs electron-pdf-worker.cjs schema.sql catalog-registry-v2.sql ./
EXPOSE 4577
CMD ["node","server.mjs"]
