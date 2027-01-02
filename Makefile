SHELL := /bin/bash

ROOT_DIR := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
FRONTEND_DIR := $(ROOT_DIR)/frontend
BACKEND_DIR := $(ROOT_DIR)/backend
WEB_DIR := $(BACKEND_DIR)/cmd/server/web

OUTPUT_DIR ?= $(ROOT_DIR)/dist
OUTPUT_NAME ?= zhijian
OUTPUT_PATH := $(abspath $(OUTPUT_DIR))/$(OUTPUT_NAME)
GO ?= go
PNPM ?= pnpm
DOCKER ?= docker
DOCKER_IMAGE ?= zhijian:latest
DOCKER_ARCHIVE ?= $(ROOT_DIR)/zhijian-latest.tar

.DEFAULT_GOAL := help
.PHONY: help install dev dev-frontend dev-backend lint test check frontend-build embed-frontend package build run docker-build docker-save docker-package clean

help:
	@printf '%s\n' \
	  '知笺开发与打包目标：' \
	  '  make install          安装前端锁定版本依赖' \
	  '  make dev              同时启动 Vite 和 Go 开发服务' \
	  '  make dev-frontend     只启动 Vite' \
	  '  make dev-backend      只启动 Go 服务（读取根目录 .env）' \
	  '  make lint             检查前端代码' \
	  '  make test             运行 Go 测试' \
	  '  make check            运行 lint、Go 测试和前端构建' \
	  '  make frontend-build   构建前端' \
	  '  make package          构建并嵌入前端，输出单文件程序' \
	  '  make run              打包并运行单文件程序' \
	  '  make docker-build     构建 Docker 镜像 zhijian:latest' \
	  '  make docker-save      构建镜像并导出 zhijian-latest.tar' \
	  '  make docker-package   同 docker-save' \
	  '  make clean            删除 dist 构建输出' \
	  '  make package OUTPUT_DIR=/path OUTPUT_NAME=zhijian' \
	  '  make docker-save DOCKER_IMAGE=zhijian:latest DOCKER_ARCHIVE=/path/zhijian-latest.tar'

install:
	$(PNPM) --dir "$(FRONTEND_DIR)" install --frozen-lockfile

dev-frontend:
	$(PNPM) --dir "$(FRONTEND_DIR)" dev

dev-backend:
	@set -a; if [ -f "$(ROOT_DIR)/.env" ]; then . "$(ROOT_DIR)/.env"; fi; set +a; cd "$(BACKEND_DIR)"; exec $(GO) run ./cmd/server

dev:
	$(MAKE) --no-print-directory -j2 dev-frontend dev-backend

lint:
	$(PNPM) --dir "$(FRONTEND_DIR)" lint

test:
	cd "$(BACKEND_DIR)" && $(GO) test ./...

check: lint test frontend-build

frontend-build:
	$(PNPM) --dir "$(FRONTEND_DIR)" build

embed-frontend: frontend-build
	rm -rf "$(WEB_DIR)"
	mkdir -p "$(WEB_DIR)"
	cp -R "$(FRONTEND_DIR)/dist/." "$(WEB_DIR)/"

package: install
	$(MAKE) --no-print-directory embed-frontend
	mkdir -p "$(dir $(OUTPUT_PATH))"
	cd "$(BACKEND_DIR)" && $(GO) build -trimpath -ldflags='-s -w' -o "$(OUTPUT_PATH)" ./cmd/server
	@printf 'Built: %s\n' "$(OUTPUT_PATH)"

build: package

run: package
	"$(OUTPUT_PATH)"

docker-build:
	$(DOCKER) build -t "$(DOCKER_IMAGE)" .

docker-save: docker-build
	$(DOCKER) save -o "$(DOCKER_ARCHIVE)" "$(DOCKER_IMAGE)"

docker-package: docker-save

clean:
	rm -rf "$(ROOT_DIR)/dist" "$(FRONTEND_DIR)/dist"
