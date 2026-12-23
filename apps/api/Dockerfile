# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace=@avatar/api
COPY apps/api/src apps/api/src
RUN mkdir -p apps/api/data public/models && chown node:node apps/api/data
USER node
ENV API_HOST=0.0.0.0
EXPOSE 4100
CMD ["node", "apps/api/src/index.ts"]
