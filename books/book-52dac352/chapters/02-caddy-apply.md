---
title: "caddy-apply"
slug: "caddy-apply"
sort_order: 0
status: "draft"
parent: "doc-6f62910d"
allow_comments: true
---
**用途**：格式化、验证并重载 Caddy 配置，支持连带格式化 `Caddyfile.d` 下的站点文件。  
**依赖**：`bash`、`caddy`、`systemctl`（systemd）、`find`、`sudo`  
**适用环境**：Linux（systemd 管理 Caddy；Arch / Debian 通用）  
**状态**：可用

## 脚本

```bash
#!/usr/bin/env bash
# caddy-apply — 格式化、验证并重载 Caddy 配置
# 用法: sudo caddy-apply [Caddyfile路径]
# 默认路径: /etc/caddy/Caddyfile

set -u

CADDYFILE="${1:-/etc/caddy/Caddyfile}"
CADDY_DIR="$(dirname "$CADDYFILE")"
SNIPPET_DIR="$CADDY_DIR/Caddyfile.d"

if [[ ! -f "$CADDYFILE" ]]; then
    echo "错误: 找不到 Caddyfile: $CADDYFILE" >&2
    exit 1
fi

# ---------- 1. 格式化 ----------
if caddy fmt --help 2>&1 | grep -q -- '--imports'; then
    echo "==> 格式化 Caddyfile（包含 import 引用的文件）..."
    caddy fmt --overwrite --imports "$CADDYFILE" || true
else
    echo "==> 当前 Caddy 版本不支持 --imports，分别格式化主文件及站点文件..."
    caddy fmt --overwrite "$CADDYFILE" || true
    if [[ -d "$SNIPPET_DIR" ]]; then
        find "$SNIPPET_DIR" -type f -name '*.caddyfile' -print0 \
            | while IFS= read -r -d '' f; do
                caddy fmt --overwrite "$f" || true
            done
    fi
fi

# ---------- 2. 验证 ----------
echo "==> 验证配置..."
if ! caddy validate --config "$CADDYFILE"; then
    echo "配置验证失败，未重载 Caddy。请检查上面的错误。" >&2
    exit 1
fi

# ---------- 3. 重载 ----------
echo "==> 验证通过，重载 Caddy..."
sudo systemctl reload caddy

echo "==> 完成。Caddy 状态："
sudo systemctl status caddy --no-pager
```

## 使用方式

```bash
chmod +x caddy-apply
sudo mv caddy-apply /usr/local/bin/

# 默认路径
sudo caddy-apply

# 指定路径
sudo caddy-apply /etc/caddy/Caddyfile
```

## 注意事项

- 脚本用了 `set -u`，但没有 `set -e`。格式化失败会被 `|| true` 吞掉，只有**验证失败**会阻止重载，这是合理设计：格式化失败不一定代表配置不可用，验证通过才重载。
- `caddy fmt --imports` 需要较新版本 Caddy。旧版本会 fallback 到扫描 `Caddyfile.d/*.caddyfile`。如果你的站点文件**不是 `.caddyfile` 后缀**，fallback 分支不会格式化它们，需要改 `find -name` 的匹配规则。
- 验证命令只传了主 `Caddyfile`。只要主文件里有正确的 `import Caddyfile.d/*`，验证就会覆盖子文件；如果某个子文件没被 import，它不会参与验证。
- 重载用的是 `systemctl reload caddy`，不是 `restart`，不会中断现有连接。
- 需要 root 权限：既要改 `/etc/caddy` 下的文件，也要 `systemctl reload`。
- 如果 Caddy 跑在 Docker 里，这个脚本不适用，要改成 `docker compose exec` 或 `docker restart`。

## 变更记录

- 2026-12-21：初版收录，适配 systemd 管理的 Caddy，支持 `--imports` 与旧版本 fallback。