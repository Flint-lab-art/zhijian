---
title: "Linux"
slug: "linux-8c3e1caa"
sort_order: 0
status: "draft"
allow_comments: true
---
# Linux

## 本卷定位

记录 Linux 认证链路、权限模型、隔离机制与跨组件边界案例。重点不是罗列命令，而是看“机制在哪里成立、在哪里被绕过”。

## 已收录

- **CVE-2026-123158 漏洞学习笔记（OpenSSH + musl）**  
  musl `crypt()` 超长密码返回 `*`，与 shadow 锁定标记语义冲突，旧版 OpenSSH 字符串比较导致认证绕过。

## 与其他卷的关系

- 与 Windows 卷对照：Windows 篇偏“验证主体被替换”，Linux 篇偏“组件语义被误读”
- 与跨平台对比卷对照：登录凭据层级、磁盘加密与登录密码绑定