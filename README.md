# 知笺（Zhijian）

知笺是一个本地优先的个人笔记与知识书应用。它提供快速记录笔记、整理标签、创建书籍和章节、富文本编辑、图片与封面上传，以及 JSON 数据导入导出。当前版本使用单个本地账号，不提供注册、多用户或协作功能。

## 技术栈

- 前端：React、Vite、TypeScript、Tailwind CSS、shadcn/ui、lucide-react、TipTap
- 后端：Go、Gin、GORM、SQLite
- 富文本：以 HTML 存储；后端使用 bluemonday 白名单策略清洗 HTML
- 包管理：pnpm，依赖版本固定并提交 `frontend/pnpm-lock.yaml`

## 运行要求

- Go 1.27.5 或兼容版本
- Node.js，以及 pnpm 12.29.0 或兼容版本
- CGO 可用的 C 编译工具链（SQLite 驱动需要）

## 配置

在项目根目录创建 `.env`：

```sh
cp .env.example .env
```

编辑 `.env`，设置登录账号和密码。两项都是必填项；缺少任意一项时服务会拒绝启动。

```dotenv
ZHIJIAN_USERNAME=my-account
ZHIJIAN_PASSWORD=use-a-private-password

# 可选项
ZHIJIAN_ADDR=:8080
ZHIJIAN_DB_PATH=./data/zhijian.db
# HTTPS deployment: ZHIJIAN_COOKIE_SECURE=true
```

`.env` 不应提交到版本库。进程环境变量优先于 `.env` 中的同名设置。
HTTPS 部署应启用 `ZHIJIAN_COOKIE_SECURE=true`；Docker 镜像默认已启用，纯 HTTP 本地开发保持关闭。
如果服务经过 Caddy 反代，可将 Caddy 到应用的来源地址填入 `ZHIJIAN_TRUSTED_PROXIES`（逗号分隔的精确 IP/CIDR），让登录限速按真实访客来源计算；留空时只按 TCP 对端计数。

## 本地开发

先安装前端依赖：

```sh
pnpm --dir frontend install --frozen-lockfile
```

在一个终端启动后端。下面的命令从根目录加载 `.env`，再从 `backend` 目录运行 Go 服务：

```sh
set -a
. ./.env
set +a
(cd backend && go run ./cmd/server)
```

在另一个终端启动 Vite：

```sh
pnpm --dir frontend dev
```

打开 Vite 输出的本地地址。前端 `/api` 请求会转发到 `http://127.0.0.1:8080`。后端默认也在 `http://localhost:8080` 提供 API 和已嵌入的静态前端。

## Makefile

项目根目录执行 `make help` 查看目标。常用命令：

```sh
make install          # 按 pnpm-lock.yaml 安装前端依赖
make dev              # 同时启动 Vite 和 Go 开发服务
make lint             # 检查前端代码
make test             # 运行 Go 测试
make check            # lint、Go 测试和前端构建
make package          # 构建单文件程序
make run              # 构建并运行单文件程序
make clean            # 清理 dist 构建输出
```

`make dev-backend` 会读取项目根目录 `.env` 后启动 Go 服务；`make dev-frontend` 只启动 Vite。打包默认输出 `dist/zhijian`，可覆盖路径和文件名：

```sh
make package OUTPUT_DIR=/path/to/output OUTPUT_NAME=zhijian
```

服务默认监听 `:8080`。首次启动会创建 SQLite 数据库和数据目录。数据库默认为 `data/zhijian.db`；封面、笔记/章节正文图片和生活记录图片分别保存在数据库同级的 `uploads/cover`、`uploads/note` 与 `uploads/life` 目录中。正文图片目录每天检查一次，只清理超过 7 天且未被内容引用的图片。部署时应一并备份数据库和 `uploads` 目录。停服后再复制数据库文件，确保 WAL 中的数据已合并；需要不停服备份时，请使用 SQLite 在线备份机制。

## 当前功能

- 登录、会话校验和退出登录
- 首页时间线、笔记列表、标签浏览与搜索
- 生活记录流，支持文字、地点、日期和多张竖向图片
- 笔记快速记录
- 书籍创建、编辑、封面上传和删除
- 书籍章节创建、编辑、删除和 HTML 富文本
- 富文本粘贴图片上传
- 笔记、知识书、章节和生活记录的 JSON 导入与导出
- 响应式布局和暗色模式

## 数据与隐私

笔记、书籍、章节、生活记录和标签存储在本地 SQLite 数据库；上传图片存储在数据库同级的 `uploads` 目录。JSON 备份恢复请求上限为 64 MiB，图片会单独上传。账号密码由 `.env` 或进程环境变量提供，不存在注册 API。不要将 `.env`、数据库文件或上传目录提交到公开版本库。
