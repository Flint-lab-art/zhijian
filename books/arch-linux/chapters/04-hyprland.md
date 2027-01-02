---
title: "Hyprland"
slug: "hyprland"
sort_order: 0
status: "draft"
parent: "doc-768ce293"
allow_comments: true
---
# Hyprland 配置与实战

本章记录基于 **Hyprland** 构建现代化 Wayland 平铺桌面的完整配置。配置采用 **Lua 模块化** 管理，按照“变量 → 环境 → 外观/布局/输入 → 显示器/权限 → 规则 → 自启动/键位”的顺序加载，便于维护与迁移。

## 1. 配置架构与模块加载

主入口为 `hyprland.lua`，通过 `require` 按职责拆分模块：

```lua
-- hyprland.lua
require("config.variables")
require("config.env")

require("config.appearance")
require("config.layouts")
require("config.input")

require("config.monitor")
require("config.permissions")

require("config.default-rules")
require("config.rules")

require("config.autostart")
require("config.keybindings")
```

| 模块 | 作用 |
| --- | --- |
| `variables.lua` | 共享变量：主修饰键、默认终端、文件管理器 |
| `env.lua` | 环境变量：光标、中文 Locale、Fcitx5 输入法 |
| `appearance.lua` | 间距、圆角、阴影、模糊、动画曲线 |
| `layouts.lua` | Master / Dwindle / Scrolling 布局参数 |
| `input.lua` | 键盘布局、触摸板、手势、设备 |
| `monitor.lua` | 显示器自动配置 |
| `permissions.lua` | 权限策略（默认注释，按需开启） |
| `default-rules.lua` | 通用窗口规则与 XWayland 修复 |
| `rules.lua` | 个人应用/图层规则 |
| `autostart.lua` | 开机自启动服务 |
| `keybindings.lua` | 快捷键绑定 |

### 核心变量

```lua
-- config/variables.lua
local mainMod = "SUPER"
local terminal = "kitty"
local fileManager = "strata"

return {
    mainMod = mainMod,
    terminal = terminal,
    fileManager = fileManager,
}
```

- 主修饰键：`SUPER`（Windows/Super 键）
- 终端：`kitty`
- 文件管理器：`strata`

---

## 2. 环境变量与中文输入法

`env.lua` 中配置了光标尺寸、中文语言环境以及 Fcitx5 输入法变量：

```lua
hl.env("XCURSOR_SIZE", "24")
hl.env("HYPRCURSOR_SIZE", "24")

hl.env("LANG", "zh_CN.UTF-8")
hl.env("LANGUAGE", "zh_CN:en_US")

hl.env("QT_IM_MODULE", "fcitx")
hl.env("XMODIFIERS", "@im=fcitx")
hl.env("SDL_IM_MODULE", "fcitx")
hl.env("GLFW_IM_MODULE", "ibus")
hl.env("INPUT_METHOD", "fcitx")
```

> 说明：`GLFW_IM_MODULE=ibus` 用于兼容 Kitty 等基于 GLFW 的应用通过 Fcitx5 输入中文。

---

## 3. 外观、动画与布局

### 3.1 通用外观

- 内间距 `gaps_in = 5`，外间距 `gaps_out = 20`
- 边框宽度 `border_size = 0`，隐藏边框
- 默认布局：`master`
- 圆角：`rounding = 10`
- 启用阴影与模糊：模糊 `size = 8`、`passes = 2`、`ignore_opacity = true`

```lua
general = {
    gaps_in = 5,
    gaps_out = 20,
    border_size = 0,
    layout = "master",
}
```

### 3.2 动画系统

自定义了多条贝塞尔曲线：

- `easeOutQuint`
- `easeInOutCubic`
- `linear`
- `almostLinear`
- `quick`

以及弹簧曲线 `easy`，用于窗口打开/关闭、工作区切换、图层淡入淡出等。

### 3.3 布局参数

`layouts.lua` 中配置：

- **Dwindle**：`preserve_split = true`
- **Master**：`new_status = "master"`，`mfact = 0.55`
- **Scrolling**：`fullscreen_on_one_column = true`

---

## 4. 输入设备与显示器

### 4.1 键盘与鼠标

- 键盘布局：`us`
- `kb_options = "ctrl:nocaps"`：将 CapsLock 映射为 Ctrl
- `follow_mouse = 1`
- 触摸板默认关闭自然滚动

```lua
input = {
    kb_layout = "us",
    kb_options = "ctrl:nocaps",
    follow_mouse = 1,
    sensitivity = 0,
    touchpad = {
        natural_scroll = false,
    },
}
```

### 4.2 触控板手势

三指水平滑动切换工作区：

```lua
hl.gesture({
    fingers = 3,
    direction = "horizontal",
    action = "workspace"
})
```

### 4.3 显示器

`monitor.lua` 采用自动模式：

```lua
hl.monitor({
    output = "",
    mode = "preferred",
    position = "auto",
    scale = "auto",
})
```

---

## 5. 自启动组件

`autostart.lua` 在 Hyprland 启动时依次拉起以下服务：

```lua
hl.on("hyprland.start", function()
    hl.exec_cmd("hyprpm reload")
    hl.exec_cmd("waybar")
    hl.exec_cmd("fcitx5 -d --replace")
    hl.exec_cmd("hyprpaper")
    hl.exec_cmd("hyprscratch init")
    hl.exec_cmd("pypr")
    hl.exec_cmd("swaync")
    hl.exec_cmd("hypridle")
    hl.exec_cmd("vicinae server")
end)
```

| 组件 | 作用 |
| --- | --- |
| `hyprpm reload` | 重新加载 Hyprland 插件 |
| `waybar` | 顶部/底部状态栏 |
| `fcitx5` | 中文输入法 |
| `hyprpaper` | 壁纸 |
| `hyprscratch` | 特殊工作区/便签类工具 |
| `pypr` | Pyprland 插件（下拉终端等） |
| `swaync` | 通知中心与勿扰模式 |
| `hypridle` | 空闲锁屏/息屏管理 |
| `vicinae server` | 应用启动器/服务端 |

---

## 6. 窗口与图层规则

### 6.1 默认规则

`default-rules.lua` 包含：

1. **忽略所有应用的最大化请求**
   ```lua
   hl.window_rule({
       name = "suppress-maximize-events",
       match = { class = ".*" },
       suppress_event = "maximize",
   })
   ```
2. **修复 XWayland 拖拽问题**
3. **`hyprland-run` 浮窗定位**：移动到 `20 monitor_h-120`

### 6.2 个人规则

`rules.lua` 中定义了常用应用体验：

- **Fcitx 输入法**：`no_focus = true`，避免抢焦点
- **下拉终端 `dropdown-terminal`**：
  - 移动到 `special:terminal silent`
  - `float = true`
  - 透明度 `0.85`
- **SwayNC 通知中心与 notifications 图层**：启用 `blur = true`
- **Hyprland Cheatsheet**：浮动、`opacity = 0.94`
- **pavucontrol**：浮动、居中、固定 `800×600`
- **Kitty**：圆角 `12`、无边框、`opacity = 0.85`

---

## 7. 快捷键速查

主修饰键为 `SUPER`。

### 7.1 应用与窗口

| 快捷键 | 功能 |
| --- | --- |
| `SUPER + Return` | 打开 Kitty |
| `SUPER + SHIFT + Return` | 当前窗口与 Master 交换 |
| `SUPER + SHIFT + Q` | 关闭当前窗口 |
| `SUPER + SHIFT + C` | 退出 Hyprland（优先调用 `hyprshutdown`） |
| `SUPER + E` | 打开文件管理器 `strata` |
| `SUPER + V` | 切换浮动/平铺 |
| `SUPER + P` | 切换伪平铺 |
| `SUPER + '` | 呼出/隐藏下拉终端 |
| `SUPER + CTRL + L` | 随机锁屏脚本 |
| `SUPER + /` | 打开 Hyprland Cheatsheet |

### 7.2 焦点与工作区

| 快捷键 | 功能 |
| --- | --- |
| `SUPER + H/J/K/L` | 焦点左/下/上/右 |
| `SUPER + 1..0` | 切换到工作区 1..10 |
| `SUPER + SHIFT + 1..0` | 移动当前窗口到工作区 1..10 |
| `SUPER + 鼠标左键拖动` | 拖动窗口 |
| `SUPER + 鼠标右键拖动` | 调整窗口大小 |

### 7.3 媒体与系统键

- 音量：`wpctl` 增减 5% / 静音
- 麦克风静音：`wpctl` 切换
- 亮度：`brightnessctl` 增减 5%
- 媒体控制：`playerctl` 播放/暂停/上一首/下一首
- 通知中心：`SUPER + N`
- 勿扰模式：`SUPER + SHIFT + N`

---

## 8. 插件：HyprCapture

使用 **HyprCapture** 插件实现区域截图。

- 仓库：`HyprCapture` (by `gfhdhytghd`)
- 插件名：`hyprcapture`
- 状态：`enabled: true`

### 安装与启用

```bash
hyprpm add https://github.com/gfhdhytghd/HyprCapture
hyprpm enable hyprcapture
hyprpm reload
```

自启动中已包含：

```lua
hl.exec_cmd("hyprpm reload")
```

### 键位绑定

`keybindings.lua` 中为 `F1` 绑定区域截图，并做了插件存在性判断：

```lua
if hl.plugin and hl.plugin.hyprcapture then
    -- 区域截图
    hl.bind("F1", hl.plugin.hyprcapture.open)
end
```

按下 `F1` 即可调用 HyprCapture 进行区域截图。

---

## 9. 权限配置（可选）

`permissions.lua` 默认全部注释，保持宽松策略。如需启用权限强制，可取消注释并配置：

```lua
hl.config({
    ecosystem = {
        enforce_permissions = true,
    },
})

hl.permission("/usr/(bin|local/bin)/grim", "screencopy", "allow")
hl.permission("/usr/(lib|libexec|lib64)/xdg-desktop-portal-hyprland", "screencopy", "allow")
hl.permission("/usr/(bin|local/bin)/hyprpm", "plugin", "allow")
```

> 权限修改需要重启 Hyprland 生效。

---

## 10. 本章小结

当前配置已经形成一套完整的日常桌面：

- **布局**：Master + Dwindle + Scrolling
- **视觉**：零边框、圆角、阴影、模糊、弹簧动画
- **输入**：CapsLock 映射 Ctrl、Fcitx5 中文输入、三指手势切工作区
- **生态**：Waybar + SwayNC + Hyprpaper + Hypridle + Pyprland + Vicinae
- **截图**：HyprCapture 插件，`F1` 触发