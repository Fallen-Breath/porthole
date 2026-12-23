FROM node:24 AS frontend
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/index.html frontend/env.d.ts frontend/tsconfig*.json frontend/vite.config.ts ./
COPY frontend/public ./public
COPY frontend/src ./src
RUN npm run build-only

FROM golang:1.27 AS backend
WORKDIR /backend

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
RUN CGO_ENABLED=0 go build -o /out/porthole ./cmd/porthole

FROM alpine:latest
RUN apk add --no-cache git ripgrep tzdata

WORKDIR /app
COPY --from=backend /out/porthole ./porthole
COPY --from=frontend /frontend/dist ./web

ENV PORTHOLE_LISTEN=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/app/porthole"]
