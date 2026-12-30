FROM node:20-slim

WORKDIR /app

# Server deps
COPY server/package*.json server/
RUN cd server && npm ci --production

# Bridge deps
COPY tiktok-bridge/package*.json tiktok-bridge/
RUN cd tiktok-bridge && npm ci --production

# App code
COPY server/ server/
COPY tiktok-bridge/ tiktok-bridge/
COPY widgets/ widgets/
COPY theme.js config.js* ./
COPY gift_images/ gift_images/

# Data volume for economy + db
RUN mkdir -p data
VOLUME /app/data

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
