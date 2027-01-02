---
title: "mp4-add-cover"
slug: "mp4-add-cover"
sort_order: 2
status: "draft"
parent: "doc-c1d3f4ad"
allow_comments: true
---
**用途**：为当前目录下所有 `.mp4` 视频添加同一张封面图，输出到 `./output`，不修改原视频。  
**依赖**：`bash`、`ffmpeg`  
**适用环境**：Linux（Arch / Debian 通用）  
**状态**：可用，但封面流映射建议按实际视频流确认

## 脚本

```bash
#!/usr/bin/env bash

# 用法: ./add_cover.sh /path/to/cover.jpg
# 功能: 为当前目录下所有 .mp4 文件添加统一的封面图，输出到 ./output 目录

set -euo pipefail

if [[ $# -ne 1 ]]; then
    echo "用法: $0 <封面图片路径>" >&2
    exit 1
fi

COVER_IMAGE="$1"

if [[ ! -f "$COVER_IMAGE" ]]; then
    echo "错误: 封面文件不存在: $COVER_IMAGE" >&2
    exit 1
fi

if ! command -v ffmpeg &>/dev/null; then
    echo "错误: 未找到 ffmpeg，请先安装: sudo pacman -S ffmpeg" >&2
    exit 1
fi

mkdir -p output

shopt -s nullglob
for video in *.mp4; do
    # 跳过已在 output 目录中的文件，避免重复处理
    [[ "$video" == output/* ]] && continue

    output_file="output/${video}"
    echo "处理: $video -> $output_file"

    ffmpeg -i "$video" -i "$COVER_IMAGE" \
        -map 0 -map 1 -c copy \
        -disposition:v:1 attached_pic \
        "$output_file" -y -loglevel error
done
echo "所有文件处理完成。输出位于 ./output 目录。"
```

## 使用方式

```bash
chmod +x add_cover.sh
./add_cover.sh /path/to/cover.jpg
```

执行后原目录下的 `.mp4` 会输出到 `./output/`，原文件不动。

## 注意事项

- **`-map 1` 会把封面图片的所有流都带进来**，不只是视频流；更稳的写法是 `-map 0 -map 1:v:0`。
- **`-disposition:v:1 attached_pic` 依赖输出流顺序**。它假设封面是第二个视频流；如果原视频本身有多条视频流，`v:1` 可能不是封面。建议确认后改成对应的流索引。
- **MP4 的 `attached_pic` 兼容性有限**。部分播放器/客户端不显示 MP4 内嵌封面，或者只认特定封装方式；如果是给音乐播放器用，MP3/FLAC 比 MP4 更稳。
- **`set -euo pipefail` 会让单个 ffmpeg 失败时整个批处理中断**。如果想批量跑完并记录失败，改成 `if ! ffmpeg ...; then echo "失败: $video"; continue; fi`。
- **`output/` 已存在时会被覆盖同名文件**，因为 ffmpeg 带了 `-y`。建议在空目录或副本目录运行。
- **`[[ "$video" == output/* ]]` 这条实际不会命中**：`for video in *.mp4` 只匹配当前目录，不会递归进 `output/`。留着无害，但起不到跳过作用。
- **`-y` 放在输出文件后面也能生效**，但更常见的写法是 `ffmpeg -y -i ...`，便于阅读。
- **封面图片建议用 JPG/PNG**，尺寸不要太大；`-c copy` 不会转码封面，原样封装。
- 只处理当前目录，不递归子目录；需要递归的话把 `for` 改成 `find . -maxdepth 1 -name '*.mp4'` 或按需调整。

## 变更记录

- 2026-12-21：初版收录，支持批量为 MP4 添加统一封面并输出到 `./output`。