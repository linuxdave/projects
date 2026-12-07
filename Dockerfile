# Projects board — production image.
# Deployed to Amazon ECS Express Mode (Fargate) by .github/workflows/deploy.yml.
# The server honors PORT (Express Mode tasks get PORT=8080 below).

FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app

# Dependencies first, so this layer caches across code-only changes.
# AWS SDK v3 packages in package.json are the only runtime dependencies.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# App code: server + the static frontend it serves from the repo root.
COPY server ./server
COPY index.html app.js styles.css ./

# Local file mode (no TABLE_NAME/FILES_BUCKET) writes under server/;
# in AWS mode nothing local is written. Make the tree writable by the
# unprivileged node user either way.
RUN mkdir -p server/files && chown -R node:node /app
USER node

EXPOSE 8080

CMD ["npm", "start"]
