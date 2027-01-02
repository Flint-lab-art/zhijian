# syntax=docker/dockerfile:1

# ---------- 阶段 1：构建前端 ----------
FROM node:22-alpine AS frontend-builder

RUN corepack enable


RUN pnpm config set registry https://registry.npmjs.org

WORKDIR /app/frontend

COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY frontend/ ./
RUN pnpm build

# ---------- 阶段 2：编译 Go 后端 ----------
FROM golang:1.27-alpine AS backend-builder

# ① 安装 CGO 编译所需的 gcc 和 musl-dev
RUN apk add --no-cache gcc musl-dev

# ② 关键：将 CGO_ENABLED 从 0 改为 1
ENV CGO_ENABLED=1
ENV GOOS=linux

# ③ 确保 GOPROXY 已配置（沿用你之前的设置）
ENV GOPROXY=https://goproxy.cn,direct

WORKDIR /app/backend

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./

RUN rm -rf ./cmd/server/web
COPY --from=frontend-builder /app/frontend/dist/ ./cmd/server/web/

# ④ 编译命令不再需要显式设置 CGO_ENABLED，因为 ENV 已经生效
RUN --mount=type=cache,id=zhijian-go-build,target=/root/.cache/go-build,sharing=locked \
    go build -trimpath -ldflags='-s -w' -o /out/zhijian ./cmd/server

# ---------- 阶段 3：运行镜像 ----------
FROM alpine:3.25.1

RUN apk add --no-cache ca-certificates tzdata && \
    adduser -D -H -u 10001 appuser

WORKDIR /app

COPY --from=backend-builder /out/zhijian /app/zhijian

RUN mkdir -p /app/data && chown -R appuser:appuser /app/data

USER appuser

ENV ZHIJIAN_ADDR=:8080 \
    ZHIJIAN_DB_PATH=/app/data/zhijian.db \
    ZHIJIAN_COOKIE_SECURE=true

EXPOSE 8080
VOLUME ["/app/data"]

ENTRYPOINT ["/app/zhijian"]
