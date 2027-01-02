---
title: "music-metadata-fetch"
slug: "music-metadata-fetch"
sort_order: 1
status: "draft"
parent: "doc-c1d3f4ad"
allow_comments: true
---
**用途**：批量补全 MP3/FLAC 的歌词、标题、歌手、专辑、日期、曲目号等标签；优先从网易云搜索元数据和封面，失败后用 MusicBrainz + Cover Art Archive 兜底；最后输出缺失字段报告。  
**依赖**：`bash`、`ffmpeg`、`ffprobe`、`curl`、`jq`、`syncedlyrics`  
**适用环境**：Linux（Arch / Debian 通用），需要可访问网易云 API、MusicBrainz、Cover Art Archive  
**状态**：可用（依赖外部非官方接口，稳定性受网络和接口风控影响）

## 脚本

```bash
#!/usr/bin/env bash
set -uo pipefail

# ==========================================
# 配置
# ==========================================

TARGET_DIR="${1:-.}"

MB_USER_AGENT="${MB_USER_AGENT:-MusicTagFetcher/1.0 (personal use)}"

REPORT="$TARGET_DIR/metadata_incomplete.txt"

# MusicBrainz 请求间隔
MB_DELAY=1.1

# ==========================================
# 基础检查
# ==========================================

if [[ ! -d "$TARGET_DIR" ]]; then
    echo "错误: 目录不存在 -> $TARGET_DIR"
    exit 1
fi

for cmd in ffmpeg ffprobe curl jq syncedlyrics; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "错误: 缺少依赖 -> $cmd"
        exit 1
    fi
done

shopt -s nullglob nocaseglob

files=("$TARGET_DIR"/*.mp3 "$TARGET_DIR"/*.flac)

if ((${#files[@]} == 0)); then
    echo "目录中没有找到 MP3 或 FLAC 文件"
    exit 0
fi

: >"$REPORT"

# ==========================================
# 读取音频标签
# ==========================================

get_tag() {
    local file="$1"
    local tag="$2"

    ffprobe -v error \
        -show_entries format_tags \
        -of json "$file" 2>/dev/null |
        jq -r --arg tag "${tag,,}" '
            (.format.tags // {})
            | to_entries
            | map({
                key: (.key | ascii_downcase),
                value: .value
            })
            | from_entries
            | .[$tag] // empty
        ' 2>/dev/null || true
}

# ==========================================
# 检查内嵌封面
# ==========================================

has_cover() {
    local file="$1"

    ffprobe -v error \
        -select_streams v \
        -show_entries stream=codec_type \
        -of json "$file" 2>/dev/null |
        jq -e '
            [.streams[]? | select(.codec_type == "video")]
            | length > 0
        ' >/dev/null 2>&1
}

# ==========================================
# 安全写入音频标签
# ==========================================

write_metadata() {
    local file="$1"
    shift

    local ext="${file##*.}"
    local tmp="${file%.*}.metadata-tmp.${ext,,}"

    if ffmpeg -y -v error \
        -i "$file" \
        -map 0 \
        -c copy \
        -map_metadata 0 \
        "$@" \
        "$tmp"; then

        mv -f "$tmp" "$file"
        return 0
    else
        rm -f "$tmp"
        return 1
    fi
}

# ==========================================
# 文件名解析
# 格式：歌曲名 - 歌手.flac
# ==========================================

parse_filename() {
    local filename="$1"

    local title=""
    local artist=""

    if [[ "$filename" == *" - "* ]]; then
        title="${filename% - *}"
        artist="${filename##* - }"
    else
        title="$filename"
    fi

    printf '%s\n%s\n' "$title" "$artist"
}

# ==========================================
# 网易云音乐搜索
# ==========================================

fetch_netease_metadata() {
    local title="$1"
    local artist="$2"

    local query encoded response

    query="$title $artist"

    encoded=$(jq -rn --arg q "$query" '$q | @uri')

    response=$(curl -fsSL \
        --connect-timeout 10 \
        --max-time 20 \
        -H 'Referer: https://music.163.com/' \
        "https://music.163.com/api/search/get?s=${encoded}&type=1&limit=10" \
        2>/dev/null) || return 1

    # 优先匹配歌手
    jq -cer --arg artist "$artist" '
        [
            .result.songs[]?
            | select(
                (
                    [
                        .artists[]?.name,
                        .ar[]?.name
                    ] | join(" ")
                ) | contains($artist)
            )
        ][0] // empty
    ' <<<"$response"
}

# ==========================================
# 网易云封面
# ==========================================

get_netease_cover() {
    local song_json="$1"
    local output="$2"

    local url

    url=$(jq -r '
        .album.picUrl //
        .al.picUrl //
        empty
    ' <<<"$song_json")

    [[ -n "$url" ]] || return 1

    url="${url/#http:/https:}"

    curl -fsSL \
        --connect-timeout 10 \
        --max-time 30 \
        "$url" \
        -o "$output" 2>/dev/null || return 1

    [[ -s "$output" ]]
}

# ==========================================
# MusicBrainz + Cover Art Archive
# ==========================================

get_musicbrainz_cover() {
    local artist="$1"
    local album="$2"
    local output="$3"

    [[ -n "$artist" && -n "$album" ]] || return 1

    local query encoded response mbid cover_url

    query="release:\"$album\" AND artist:\"$artist\""

    encoded=$(jq -rn --arg q "$query" '$q | @uri')

    response=$(curl -fsSL \
        --connect-timeout 10 \
        --max-time 20 \
        -H "User-Agent: $MB_USER_AGENT" \
        "https://musicbrainz.org/ws/2/release/?query=${encoded}&fmt=json&limit=5" \
        2>/dev/null) || return 1

    mbid=$(jq -r '.releases[0].id // empty' <<<"$response")

    [[ -n "$mbid" ]] || return 1

    sleep "$MB_DELAY"

    response=$(curl -fsSL \
        --connect-timeout 10 \
        --max-time 20 \
        -H "User-Agent: $MB_USER_AGENT" \
        "https://coverartarchive.org/release/${mbid}" \
        2>/dev/null) || return 1

    cover_url=$(jq -r '
        [.images[]? | select(.front == true)][0] |
        .image //
        .thumbnails.large //
        .thumbnails."500" //
        empty
    ' <<<"$response")

    [[ -n "$cover_url" ]] || return 1

    curl -fsSL \
        --connect-timeout 10 \
        --max-time 30 \
        -H "User-Agent: $MB_USER_AGENT" \
        "$cover_url" \
        -o "$output" 2>/dev/null || return 1

    [[ -s "$output" ]]
}

# ==========================================
# 自动补全元数据
# ==========================================

complete_metadata() {
    local file="$1"
    local filename="$2"

    local title artist album
    local album_artist date_value
    local track disc
    local song_json=""
    local publish_time

    # 读取现有标签
    title=$(get_tag "$file" title)
    artist=$(get_tag "$file" artist)

    # 从文件名解析
    mapfile -t parsed < <(parse_filename "$filename")

    local name_title="${parsed[0]:-}"
    local name_artist="${parsed[1]:-}"

    [[ -n "$title" ]] || title="$name_title"
    [[ -n "$artist" ]] || artist="$name_artist"

    echo "[标签] 标题: ${title:-未知}"
    echo "[标签] 歌手: ${artist:-未知}"

    # 搜索网易云
    if [[ -n "$title" && -n "$artist" ]]; then
        song_json=$(fetch_netease_metadata "$title" "$artist" || true)
    fi

    album=""
    album_artist=""
    date_value=""
    track=""
    disc=""

    if [[ -n "$song_json" ]]; then

        # 从搜索结果获取信息
        [[ -n "$title" ]] || title=$(jq -r '.name // empty' <<<"$song_json")

        [[ -n "$artist" ]] || artist=$(jq -r '
            [.artists[]?.name, .ar[]?.name]
            | unique | join(" / ")
        ' <<<"$song_json")

        album=$(jq -r '.album.name // .al.name // empty' <<<"$song_json")

        album_artist=$(jq -r '
            [
                .album.artists[]?.name,
                .al.artists[]?.name
            ]
            | map(select(. != null))
            | unique | join(" / ")
        ' <<<"$song_json")

        publish_time=$(jq -r '.album.publishTime // .al.publishTime // empty' <<<"$song_json")

        if [[ "$publish_time" =~ ^[0-9]+$ ]] &&
            ((publish_time > 0)); then

            date_value=$(date -u \
                -d "@$((publish_time / 1000))" \
                +%Y-%m-%d 2>/dev/null || true)
        fi

        track=$(jq -r '.no // empty' <<<"$song_json")
        disc=$(jq -r '.cd // empty' <<<"$song_json")

        echo "[标签] 已匹配网易云歌曲"
    else
        echo "[标签] 网易云未匹配成功"
    fi

    # 只补充缺失的标签
    local -a args=()

    add_tag() {
        local key="$1"
        local value="$2"

        if [[ -n "$value" && -z "$(get_tag "$file" "$key")" ]]; then
            args+=(-metadata "$key=$value")
            echo "[补全] $key = $value"
        fi
    }

    add_tag title "$title"
    add_tag artist "$artist"
    add_tag album "$album"
    add_tag album_artist "$album_artist"
    add_tag date "$date_value"
    add_tag track "$track"
    add_tag disc "$disc"

    if ((${#args[@]} > 0)); then
        if write_metadata "$file" "${args[@]}"; then
            echo "[成功] 标签写入完成"
        else
            echo "[失败] 标签写入失败"
        fi
    fi
}

# ==========================================
# 自动下载封面
# ==========================================

download_cover() {
    local file="$1"
    local song_json="$2"
    local artist="$3"
    local album="$4"

    local cover_tmp

    if has_cover "$file"; then
        echo "[跳过] 已有封面"
        return 0
    fi

    cover_tmp=$(mktemp --suffix=.jpg)

    # 网易云优先
    if [[ -n "$song_json" ]] &&
        get_netease_cover "$song_json" "$cover_tmp"; then

        echo "[封面] 网易云获取成功"

    else
        echo "[封面] 尝试 MusicBrainz..."

        rm -f "$cover_tmp"
        cover_tmp=$(mktemp --suffix=.jpg)

        if ! get_musicbrainz_cover "$artist" "$album" "$cover_tmp"; then
            echo "[未找到] 没有匹配的专辑封面"
            rm -f "$cover_tmp"
            return 1
        fi

        echo "[封面] MusicBrainz 获取成功"
    fi

    # 检查图片是否有效
    if ! ffprobe -v error -select_streams v:0 \
        -show_entries stream=codec_type \
        -of csv=p=0 "$cover_tmp" >/dev/null 2>&1; then

        echo "[失败] 封面图片无效"
        rm -f "$cover_tmp"
        return 1
    fi

    # 写入封面
    local ext="${file##*.}"
    local tmp="${file%.*}.cover-tmp.${ext,,}"
    local -a extra_args=()

    if [[ "${ext,,}" == "mp3" ]]; then
        extra_args=(-id3v2_version 3)
    fi

    if ffmpeg -y -v error \
        -i "$file" \
        -i "$cover_tmp" \
        -map 0 \
        -map 1:v:0 \
        -c copy \
        -map_metadata 0 \
        -disposition:v:0 attached_pic \
        -metadata:s:v:0 title="Album cover" \
        -metadata:s:v:0 comment="Cover (front)" \
        "${extra_args[@]}" \
        "$tmp"; then

        mv -f "$tmp" "$file"
        echo "[成功] 封面已内嵌"
    else
        rm -f "$tmp"
        echo "[失败] 封面写入失败"
        rm -f "$cover_tmp"
        return 1
    fi

    rm -f "$cover_tmp"
}

# ==========================================
# 检查信息完整性
# ==========================================

check_metadata() {
    local file="$1"

    local -a fields=(
        title
        artist
        album
        album_artist
        date
        track
        disc
        composer
        lyricist
        genre
        publisher
        lyrics
    )

    local -a missing=()

    for field in "${fields[@]}"; do
        if [[ -z "$(get_tag "$file" "$field")" ]]; then
            missing+=("$field")
        fi
    done

    if ! has_cover "$file"; then
        missing+=("cover")
    fi

    if ((${#missing[@]} > 0)); then

        echo "[信息不完整] ${missing[*]}"

        printf '%s | 缺失: %s\n' \
            "$(basename "$file")" \
            "${missing[*]}" >>"$REPORT"

    else
        echo "[完整] 所有检查字段均存在"
    fi
}

# ==========================================
# 主程序
# ==========================================

total=${#files[@]}
success=0
failed=0

echo
echo "=========================================="
echo "       Music Metadata Fetcher"
echo "=========================================="
echo "目录: $TARGET_DIR"
echo "歌曲: $total"
echo "=========================================="

for f in "${files[@]}"; do

    echo
    echo "------------------------------------------"
    echo "处理: $(basename "$f")"
    echo "------------------------------------------"

    filename=$(basename "${f%.*}")

    # 1. 歌词处理
    existing=$(get_tag "$f" lyrics | tr -d '[:space:]')

    if [[ -n "$existing" ]]; then
        echo "[跳过] 已有歌词"
    else
        lrc="${f%.*}.lrc"

        mapfile -t parsed < <(parse_filename "$filename")

        query="${parsed[0]:-}"
        [[ -n "${parsed[1]:-}" ]] && query+=" ${parsed[1]}"

        echo "[歌词] 搜索: $query"

        syncedlyrics "$query" -p lrclib netease \
            -o "$lrc" >/dev/null 2>&1 || true

        if [[ -s "$lrc" ]]; then

            ext="${f##*.}"
            tmp="${f%.*}.lyrics-tmp.${ext,,}"

            if [[ "${ext,,}" == "flac" ]]; then
                tag_key="LYRICS"
            else
                tag_key="lyrics"
            fi

            if ffmpeg -y -v error \
                -i "$f" \
                -map 0 \
                -c copy \
                -map_metadata 0 \
                -metadata "$tag_key=$(cat "$lrc")" \
                "$tmp"; then

                mv -f "$tmp" "$f"
                rm -f "$lrc"

                echo "[成功] 歌词写入完成"
            else
                rm -f "$tmp"
                echo "[失败] 歌词写入失败"
            fi
        else
            rm -f "$lrc"
            echo "[未找到] 歌词"
        fi
    fi

    # 2. 补全元数据
    complete_metadata "$f" "$filename"

    # 3. 获取封面搜索信息
    title=$(get_tag "$f" title)
    artist=$(get_tag "$f" artist)
    album=$(get_tag "$f" album)

    # 4. 网易云搜索歌曲
    song_json=""

    if [[ -n "$title" && -n "$artist" ]]; then
        song_json=$(fetch_netease_metadata "$title" "$artist" || true)
    fi

    # 5. 下载封面
    if download_cover "$f" "$song_json" "$artist" "$album"; then
        ((success += 1))
    else
        ((failed += 1))
    fi

    # 6. 检查信息完整性
    check_metadata "$f"

done

# ==========================================
# 最终报告
# ==========================================

echo
echo "=========================================="
echo "              处理完成"
echo "=========================================="

echo "歌曲总数: $total"
echo "封面成功: $success"
echo "封面失败: $failed"

echo

if [[ -s "$REPORT" ]]; then
    echo "[报告] 以下歌曲的信息不完整:"
    echo "$REPORT"
    echo
    cat "$REPORT"
else
    echo "[报告] 所有歌曲的检查字段均完整"
    rm -f "$REPORT"
fi

echo
echo "=========================================="
```

## 使用方式

```bash
chmod +x music-metadata-fetch

# 处理当前目录
./music-metadata-fetch

# 处理指定目录
./music-metadata-fetch /srv/music

# 自定义 MusicBrainz UA（建议带上联系方式）
MB_USER_AGENT='MusicTagFetcher/1.0 (me@example.com)' ./music-metadata-fetch /srv/music
```

文件名按 `歌曲名 - 歌手.flac` 解析；没有 ` - ` 时整段当标题，歌手留给标签或搜索。

## 注意事项

- **依赖 `syncedlyrics`**，它不是系统自带命令，需要提前安装并能正常访问 lrclib / 网易云。脚本启动时会检查，缺了直接退出。
- **网易云接口是非官方 API**，可能受 IP 风控、返回结构变化、地区限制影响。`fetch_netease_metadata` 失败会返回空，后面自动走 MusicBrainz 或只保留文件名解析结果。
- **MusicBrainz 有速率限制**，脚本里固定 `MB_DELAY=1.1`，两次请求之间 sleep 1.1 秒。不要把这个调小，否则可能被 503。`MB_USER_AGENT` 建议改成带真实联系方式的 UA。
- **只补缺失标签，不覆盖已有值**。`add_tag` 会先 `get_tag` 判断，已有就不写；所以重复运行是安全的，不会把手工修好的标签冲掉。
- **歌词只写缺失**。已有 lyrics 标签就跳过；FLAC 用 `LYRICS`，MP3 用 `lyrics`，大小写按各自容器的惯例。
- **先写临时文件再 `mv -f`**，ffmpeg 失败时原文件不动。但成功即覆盖，没有备份；批量跑之前建议先备份或拿副本目录试。
- **临时文件后缀是 `.metadata-tmp.mp3` / `.lyrics-tmp.flac` / `.cover-tmp.mp3`**，某些音乐软件或 Navidrome/Gonic 扫描时可能把它们当音频扫进去。最好在扫描前跑完，或者在音乐目录外处理。
- **`check_metadata` 的字段偏多**：`composer`、`lyricist`、`genre`、`publisher` 这些很多歌曲本来就没有，报告里会频繁出现“缺失”。这是设计上的完整性检查，不是脚本失败；如果只想看核心字段，把 `fields` 数组缩短即可。
- **`set -uo pipefail` 没有 `-e`**，单首歌失败不会中断批处理，靠计数和报告收尾。
- **不递归子目录**，只扫 `TARGET_DIR` 根目录下的 `.mp3` / `.flac`。按专辑分文件夹的曲库需要改成 `find` 递归。
- 脚本会改写原文件标签和封面，**不可逆**。如果音乐库是只读挂载或需要保留原始文件，先在副本上跑。

## 变更记录

- 2026-12-21：初版收录，支持歌词写入、网易云/MusicBrainz 元数据补全、封面下载、完整性报告。