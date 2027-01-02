---
title: "ArchLinux 基础"
slug: "archlinux-721e351a"
sort_order: 0
status: "published"
allow_comments: true
---
# archlinux 的历史
- `2001 ~ 2002` —— 加拿大程序员兼吉他手 Judd Vinet 从 2001 年初开始开发 archlinux，并在 2002 年 3 月 11 日正式发行 0.1 版。它受到 Slackware、BSD、PLD Linux 和 CRUX 的启发。但是那时候这些发行版缺少软件包管理器。所以 Judd Vinet 以同样的简洁原则建立了 archlinux 发行版，并编写了 `pacman` 软件包管理器，自动处理软件包的安装、删除和更新。
- `2005` —— 2005 年 7 月 8 日，用 MediaWiki 搭建的 [ArchWiki](https://wiki.archlinuxcn.org/wiki/%E9%A6%96%E9%A1%B5) 开始运行。
- `2007` —— 2007 下半年，Judd Vinet 退出了 archlinux 的开发，并把统治权交给美国程序员 Aaron Griffin。
- `2012 ~ 2013` —— 2012 年 7 月发行的 archlinux 安装 ISO 映像开始放弃安装框架而转为使用不同的辅助脚本 arch-install-scripts 。并逐步开始将初始化系统迁移至 Systemd。
- `2017` —— archlinux 抛弃 32 位镜像和除 Multilib 仓库 外的所有 32 位包的维护。
- `2020` —— Arch 开始用新的流程选择未来的领袖，Aaron Griffin 决定不再担任项目领导，因此 Arch 通过选举方式正式确认 Levente Polyak 为新的领导。

# archlinux 的特点
> archlinux 的许多特点如同双刃剑，既是优点，也是缺点。

## 1. 简洁
archlinux 将简洁定义为：避免任何不必要的添加、修改和复杂增加。简单来说，archlinux 是一个可以让用户自己动手打造的操作系统。从安装到管理，archlinux 放手让用户处理一切。
用户可以自己决定使用哪种桌面环境、安装哪些组件和服务。这种精细化的控制能够赋予你一个精简的操作系统，可以让用户自由选择所需的组件来构建属于用户自己的系统。
但也正因为此配置 archlinux 相对于其它 Linux 发行版来说是繁琐。但繁琐是自由的代价。如果你是一个 DIY 爱好者，那么相信你会爱上 archlinux 的。

## 2. 滚动更新（现代）
滚动更新（rolling update）是指软件开发中经常性将更新发送到软件的概念。相较于滚动发行，有标准版本和小数点版本的版本号开发模式，必需通过重新安装以取代先前的发行版。archlinux 是没有版本概念的，它始终保持最新的状态，通俗地理解就相当于把发行版比喻为一部车，ubuntu 更新就是换一部新的，而 archlinux 就是把车里面旧的配件换成新的。
archlinux 是一个滚动发行版，这意味着：
新的内核和应用程序版本一经发布，就会立即向用户推送
当大多数其它 Linux 发行版还在提供旧的 Linux 内核版本时，archlinux 会迅速向用户提供最新的内核
而软件也是如此。如果 archlinux 仓库中的软件发布了新版本，archlinux 用户通常会比其他用户先获得新版本
在滚动发行模式下，一切都是新鲜和前沿的。用户不必把操作系统从一个版本升级到另一个版本，只要使用 pacman 的升级命令，便会始终保持最新的版本

## 3. 实用
archlinux 注重实用性，避免意识形态之争。最终的设计决策都是由开发者的共识决定。开发者依赖基于事实的技术分析和讨论，避免政治因素，不会被流行观点左右。
archlinux 的仓库中包含大量的软件包和编译脚本。用户可以按照需要自由选择。仓库中既提供了开源、自由的软件，也提供了闭源软件 （大部分闭源软件在 AUR 仓库中）。实用性大于意识形态。

## 4. 以用户为中心
许多 Linux 发行版都试图变得更“用户友好”，archlinux 则一直是且永远会是“以用户为中心”。archlinux 是为了满足贡献者的需求，而不是为了吸引尽可能多的用户。archlinux 适用于乐于自己动手的用户，他们愿意花时间阅读文档，解决自己的问题。




<CardGroup cols={2}>
<Card icon="book">
[Arch Linux 中文社区](https://www.archlinuxcn.org/)
Arch Linux是一个轻量的、灵活的Linux发行版，遵循K.I.S.S.原则。
</Card>
<Card icon="book">
[arch.icekylin](https://arch.icekylin.online/)
archlinux 简明指南
包含安装、配置、维护等，帮助新手快速上手
</Card>
</CardGroup>

