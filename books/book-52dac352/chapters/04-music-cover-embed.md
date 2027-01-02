---
title: "music-cover-embed"
slug: "music-cover-embed"
sort_order: 0
status: "draft"
parent: "doc-c1d3f4ad"
allow_comments: true
---
**用途**：批量检查 MP3/FLAC 是否已有内嵌封面，没有的按“同名图片”从封面目录匹配并内嵌，最后输出缺失/失败报告。  
**依赖**：`bash`、`ffmpeg`、`ffprobe`  
**适用环境**：Linux（Arch / Debian 通用）  
**状态**：可用

## 脚本

```bash
#!/usr/bin/env bash
set -uo pipefail

# ==========================================
# 配置
# ==========================================

TARGET_DIR="${1:-.}"
COVER_DIR="${2:-$TARGET_DIR/cover}"

REPORT="$TARGET_DIR/cover_report.txt"

# 支持的音频格式
shopt -s nullglob nocaseglob

# ==========================================
# 检查依赖
# ==========================================

for cmd in ffmpeg ffprobe; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "错误: 缺少依赖 -> $cmd"
        exit 1
    fi
done

if [[ ! -d "$TARGET_DIR" ]]; then
    echo "错误: 音乐目录不存在 -> $TARGET_DIR"
    exit 1
fi

if [[ ! -d "$COVER_DIR" ]]; then
    echo "错误: 封面目录不存在 -> $COVER_DIR"
    exit 1
fi

files=(
    "$TARGET_DIR"/*.mp3
    "$TARGET_DIR"/*.flac
)

if ((${#files[@]} == 0)); then
    echo "没有找到 MP3 或 FLAC 文件"
    exit 0
fi

# ==========================================
# 检查是否已有封面
# ==========================================

has_cover() {
    local file="$1"

    ffprobe -v error \
        -select_streams v \
        -show_entries stream=codec_type \
        -of json "$file" 2>/dev/null |
        grep -q '"codec_type": "video"'
}

# ==========================================
# 查找对应封面
# ==========================================

find_cover() {
    local basename="$1"
    local candidate

    local extensions=(
        png
        jpg
        jpeg
        webp
        bmp
    )

    for ext in "${extensions[@]}"; do
        candidate="$COVER_DIR/$basename.$ext"

        if [[ -s "$candidate" ]]; then
            printf '%s\n' "$candidate"
            return 0
        fi
    done

    return 1
}

# ==========================================
# 内嵌封面
# ==========================================

embed_cover() {
    local audio="$1"
    local cover="$2"

    local ext="${audio##*.}"
    local ext_lower="${ext,,}"

    local tmp="${audio%.*}.cover-tmp.${ext_lower}"

    local -a extra_args=()

    # MP3 使用 ID3v2.3
    if [[ "$ext_lower" == "mp3" ]]; then
        extra_args=(-id3v2_version 3)
    fi

    # 检查图片是否有效
    if ! ffprobe -v error \
        -select_streams v:0 \
        -show_entries stream=codec_type \
        -of csv=p=0 "$cover" >/dev/null 2>&1; then

        echo "[失败] 封面图片无效"
        return 1
    fi

    # 无损写入封面
    if ffmpeg -y -v error \
        -i "$audio" \
        -i "$cover" \
        -map 0 \
        -map 1:v:0 \
        -c copy \
        -map_metadata 0 \
        -disposition:v:0 attached_pic \
        -metadata:s:v:0 title="Album cover" \
        -metadata:s:v:0 comment="Cover (front)" \
        "${extra_args[@]}" \
        "$tmp"; then

        mv -f "$tmp" "$audio"
        return 0

    else
        rm -f "$tmp"
        return 1
    fi
}

# ==========================================
# 主处理流程
# ==========================================

: >"$REPORT"

total=${#files[@]}
success=0
skipped=0
failed=0
missing=0

echo
echo "=========================================="
echo "          Music Cover Embedder"
echo "=========================================="
echo "音乐目录: $TARGET_DIR"
echo "封面目录: $COVER_DIR"
echo "歌曲数量: $total"
echo "=========================================="

for audio in "${files[@]}"; do

    filename=$(basename "$audio")
    basename="${filename%.*}"

    echo
    echo "------------------------------------------"
    echo "歌曲: $filename"
    echo "------------------------------------------"

    # 已有封面则跳过
    if has_cover "$audio"; then
        echo "[跳过] 已有内嵌封面"
        ((skipped += 1))
        continue
    fi

    # 查找对应封面
    cover=$(find_cover "$basename") || {
        echo "[未找到] 缺少对应封面"

        printf '%s\n' "$filename" >>"$REPORT"

        ((missing += 1))
        continue
    }

    echo "[匹配] $(basename "$cover")"

    # 写入封面
    if embed_cover "$audio" "$cover"; then
        echo "[成功] 封面已内嵌"
        ((success += 1))
    else
        echo "[失败] 封面写入失败"
        printf '%s | 写入失败\n' "$filename" >>"$REPORT"
        ((failed += 1))
    fi

done

# ==========================================
# 最终报告
# ==========================================

echo
echo "=========================================="
echo "              处理完成"
echo "=========================================="

echo "歌曲总数:       $total"
echo "成功写入:       $success"
echo "已有封面跳过:   $skipped"
echo "缺少封面:       $missing"
echo "写入失败:       $failed"

echo

if [[ -s "$REPORT" ]]; then
    echo "以下歌曲需要手动处理:"
    echo

    cat "$REPORT"

    echo
    echo "报告位置: $REPORT"
else
    rm -f "$REPORT"
    echo "所有需要处理的歌曲均已成功匹配！"
fi

echo
echo "=========================================="
```

## 使用方式

```bash
chmod +x music-cover-embed

# 封面放在音乐目录下的 cover/ 子目录，同名匹配
./music-cover-embed /srv/music

# 封面和音乐在同一目录
./music-cover-embed /srv/music /srv/music

# 指定独立封面目录
./music-cover-embed /srv/music /srv/covers
```

匹配规则：`/srv/music/某首歌.flac` 会去找 `/srv/covers/某首歌.{png,jpg,jpeg,webp,bmp}`，按顺序取第一个非空文件。

## 注意事项

- **默认封面目录是 `$TARGET_DIR/cover`**。如果你的封面和音乐文件混在同一目录，必须显式传第二个参数为同一个目录，否则脚本会报“封面目录不存在”。
- **`has_cover` 判断的是有没有任何 video 流**，不区分是内嵌封面还是别的视频流。如果某个音频里已经有其他视频流，会被跳过；对纯音乐文件来说这就是封面，逻辑没问题。
- **封面写入用 `-c copy`**，不重新编码音频，只把图片作为 `attached_pic` 附加进去，保留原元数据。MP3 强制 ID3v2.3，兼容性更好。
- **先写临时文件再 `mv` 覆盖**，ffmpeg 失败时原文件不动。但 `mv -f` 是原子替换，成功即覆盖，没有备份；如果音乐文件很重要，建议运行前先备份或先在副本目录试跑。
- **不处理已有封面的文件**，所以脚本可以反复运行，幂等。
- **报告文件 `cover_report.txt`** 写在目标目录下，列出缺封面和写入失败的文件；全部成功时会自动删除这个报告文件。
- `set -uo pipefail` 没有 `-e`，所以单首歌失败不会中断整个批处理，靠计数和报告收尾，适合批量场景。
- 文件名含多个点（如 `a.b.flac`）时，`basename="${filename%.*}"` 得到 `a.b`，会去找 `a.b.png`，匹配逻辑是一致的。
- 如果封面图片损坏，`ffprobe` 检查会失败并记入失败报告，不会写坏音频。
- 脚本只扫 `TARGET_DIR` 根目录下的 `.mp3` / `.flac`，不递归子目录。如果音乐是按文件夹分专辑的，需要改成 `find` 递归，并同步调整封面查找逻辑。

## 变更记录

- 2026-12-21：初版收录，支持 MP3/FLAC 批量内嵌封面、已有封面跳过、缺失/失败报告。