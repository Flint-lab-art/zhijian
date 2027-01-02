---
title: "arch-btrfs-install"
slug: "arch-btrfs-install"
sort_order: 0
status: "draft"
parent: "archlinux-721e351a-archlinux"
allow_comments: true
---
**用途**：在 UEFI 环境下一键完成 Arch Linux + Btrfs 子卷 + GRUB 的基础安装：格式化分区、创建 `@` / `@home` 子卷、pacstrap、生成 fstab、进入 chroot 完成主机名/时区/locale/用户/引导配置。  
**依赖**：Arch 安装 ISO 环境、`dosfstools`、`btrfs-progs`、`arch-install-scripts`、`pacstrap`、`genfstab`、`arch-chroot`；脚本需以 root 在 live 环境执行  
**适用环境**：Arch Linux live ISO，UEFI + GPT，Intel CPU  
**状态**：可用，但分区设备写死，执行前必须确认磁盘

## 脚本

```bash
#!/usr/bin/env bash
set -euo pipefail

# --------------------------
# Live environment part
# --------------------------
live_stage() {
    echo "==== Live stage: sync time ===="
    timedatectl set-ntp true
    timedatectl status

    echo "==== Format partitions ===="
    mkfs.fat -F32 /dev/sda1
    mkswap /dev/sda2
    mkfs.btrfs -L myArch -f /dev/sda3

    echo "==== Create btrfs subvolumes ===="
    mount -t btrfs -o compress=zstd /dev/sda3 /mnt
    btrfs subvolume create /mnt/@
    btrfs subvolume create /mnt/@home
    umount /mnt

    echo "==== Mount subvolumes ===="
    mount -t btrfs -o subvol=/@,compress=zstd /dev/sda3 /mnt
    mkdir -p /mnt/home
    mount -t btrfs -o subvol=/@home,compress=zstd /dev/sda3 /mnt/home

    mkdir -p /mnt/boot
    mount /dev/sda1 /mnt/boot
    swapon /dev/sda2

    echo "==== Pacstrap base system ===="
    pacstrap -K /mnt base base-devel linux linux-firmware btrfs-progs dhcpcd archlinux-keyring neovim zsh

    echo "==== Generate fstab ===="
    genfstab -U /mnt > /mnt/etc/fstab

    # Copy this script into new system for chroot run
    cp "$0" /mnt/arch-install-inner.sh
    chmod +x /mnt/arch-install-inner.sh

    echo "==== Enter chroot ===="
    arch-chroot /mnt /arch-install-inner.sh chroot-stage
}

# --------------------------
# Chroot inside new system
# --------------------------
chroot_stage() {
    echo "==== Chroot stage: basic config ===="

    # Hostname
    echo "MyArch" > /etc/hostname

    # Timezone
    ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime
    hwclock --systohc

    # Locale: en_US only
    > /etc/locale.gen
    echo "en_US.UTF-8 UTF-8" >> /etc/locale.gen
    locale-gen
    echo 'LANG=en_US.UTF-8' > /etc/locale.conf

    echo "=== Set root password ==="
    passwd root

    echo "==== Install bootloader & base tools ===="
    pacman -S --needed intel-ucode grub efibootmgr fastfetch sudo

    grub-install --target=x86_64-efi --efi-directory=/boot --bootloader-id=ARCH
    grub-mkconfig -o /boot/grub/grub.cfg

    systemctl enable dhcpcd

    echo "==== Create user kody ===="
    useradd -m -G wheel kody
    echo "=== Set password for kody ==="
    passwd kody

    echo '%wheel ALL=(ALL:ALL) ALL' > /etc/sudoers.d/wheel
    chmod 0440 /etc/sudoers.d/wheel

    rm -f /arch-install-inner.sh
    echo "==== Chroot setup done ===="
}

# Route argument
if [[ "${1:-}" == "chroot-stage" ]]; then
    chroot_stage
else
    live_stage
    echo
    echo "All install steps finished."
    echo "Run: exit, then umount -R /mnt && reboot"
fi
```

## 使用方式

```bash
# 1. 在 live 环境先确认磁盘和分区
lsblk

# 2. 假设已经分好：
# /dev/sda1  EFI  512M  FAT32
# /dev/sda2  swap 按内存需要
# /dev/sda3  btrfs 剩余空间

# 3. 赋予执行权限并运行
chmod +x arch-btrfs-install.sh
./arch-btrfs-install.sh

# 4. chroot 阶段结束后
exit
umount -R /mnt
reboot
```

## 注意事项

- **会直接格式化 `/dev/sda1`、`/dev/sda2`、`/dev/sda3`**，没有确认提示。跑之前务必用 `lsblk` 确认盘符，不要把数据盘当成安装盘。
- 分区方案写死为：`sda1` = EFI、`sda2` = swap、`sda3` = Btrfs。换盘或换分区号需要改脚本顶部所有设备路径。
- `cp "$0"` 依赖脚本以**文件路径**方式执行；如果通过 `bash <(curl ...)` 或管道执行，`$0` 不是真实文件，chroot 阶段会断。建议先保存到本地再跑。
- `intel-ucode` 只适用于 Intel CPU；AMD 平台要改成 `amd-ucode`。
- `dhcpcd` 只覆盖基础 DHCP；无线网络需要额外装 `iwd` 或 `NetworkManager`，否则新系统第一次启动可能没网。
- `useradd -m -G wheel kody` 没有指定 `-s /bin/zsh`，虽然装了 zsh，新用户默认 shell 仍是 bash；需要的话补 `chsh -s /bin/zsh kody` 或改 `useradd` 参数。
- locale 只生成了 `en_US.UTF-8`，没有 `zh_CN.UTF-8`；时区是上海但系统语言是英文，这是有意为之的话忽略。
- `grub-install` 使用 `/boot` 作为 EFI 目录，前提是 `/dev/sda1` 已挂载到 `/mnt/boot`。如果以后想把 EFI 放到 `/efi`，这里和 fstab 都要跟着改。
- `set -euo pipefail` 下任一步失败都会立即退出；如果已经格式化了一半，需要手动清理后重来。
- 最后提示 `exit` 后 `umount -R /mnt && reboot`，不要直接 reboot，先卸载挂载点。
- `passwd root` 和 `passwd kody` 是交互式输入，批量无人值守场景需要改成 `chpasswd`。

## 变更记录

- 2026-12-21：初版收录，支持 UEFI + GPT + Btrfs 子卷 + GRUB 的 Arch 基础安装。