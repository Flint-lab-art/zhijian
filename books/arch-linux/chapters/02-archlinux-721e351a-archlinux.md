---
title: "ArchLinux 基本安装"
slug: "archlinux-721e351a-archlinux"
sort_order: 0
status: "published"
parent: "archlinux-721e351a"
allow_comments: true
---
# 1. 确认是否为 UEFI 模式
我们先来确认一下是否为 UEFI 模式：
```bash
ls /sys/firmware/efi/efivars
```
![basic-install_check-efi.Cst0GaUE](images/20261219-c9b0842c.png)
若输出了一堆东西（`efi` 变量），则说明已在 `UEFI` 模式。否则请确认你的启动方式是否为 `UEFI`。

# 2. 连接网络

<Note>
**备注**
archlinux 的安装必须要求网络环境。
</Note>

## 若使用无线连接
```bash
iwctl # 进入交互式命令行
device list # 列出无线网卡设备名，比如无线网卡看到叫 wlan0
station wlan0 scan # 扫描网络
station wlan0 get-networks # 列出所有 wifi 网络
station wlan0 connect wifi-name # 进行连接，注意这里无法输入中文。回车后输入密码即可
exit # 连接成功后退出
```
## 若使用有线连接
正常来说，只要插上一个已经联网的路由器分出的网线（DHCP），直接就能联网。
可以等待几秒等网络建立连接后再进行下一步测试网络的操作。
若笔记本没有网线接口请使用带网线接口的扩展坞。

# 3. 测试网络连通性
通过 ping 命令测试网络连通性:
```bash
ping -c 3 baidu.com
```
![basic-install_ping.BDHpp9ke](images/20261219-7c37bd16.png)
稍等片刻，若能看到数据返回，即说明已经联网。

# 4. 更新系统时钟
使用 `timedatectl` 确保系统时间是准确的。这一步不是可选的，正确的系统时间对于部分程序来说非常重要：
```bash
timedatectl set-ntp true # 将系统时间与网络时间进行同步
timedatectl status # 检查服务状态
```
![basic-install_time.Dmuxtefc](images/20261219-2987c717.png)

# 5. 分区和格式化（使用 Btrfs 文件系统）
## 5-1. 分区

<Warning>
**警告**

分区操作的部分命令具有危险性！除非你知道每一个命令在干什么，否则请不要执行！

同时，请提前做好数据备份，防止数据丢失！
</Warning>

/ 根目录：>= 128GB（和用户主目录在同一个 Btrfs 文件系统上）
/home 用户主目录：>= 128GB（和根目录在同一个 Btrfs 文件系统上）
/boot EFI 分区：500MB
Swap 分区：>= 电脑实际运行内存的 60%（设置这个大小是为了配置休眠准备）
1. 通过 `lsblk` 命令，区分要安装 archlinux 的磁盘（通过观察磁盘的大小、已存在的分区情况等判断）并显示当前磁盘的分区情况：
```bash
lsblk # 显示当前分区情况
```
![basic-install_partition-1.Bh1Xqg5R](images/20261219-e8b8b50f.png)
此处要分区和安装 archlinux 的磁盘即为 `sda`。请根据你的实际情况判断！

2. 接下来使用 cfdisk 命令对磁盘分区（对于 SATA 协议的硬盘，x 为字母 a、b 或 c 等等；对于 NVME 协议的硬盘，x 为数字 0、1 或 2 等等，请根据实际情况判断）：
```bash
cfdisk /dev/sdx # 对安装 archlinux 的磁盘分区
```
![basic-install_partition-2.DLT4hhE7](images/20261219-b9c8135d.png)
进入 cfdisk 分区工具之后，你会看到如图所示的界面。通过方向键 ↑ 和 ↓ 可以在要操作磁盘分区或空余空间中移动；通过方向键 ← 和 → 在对当前高亮的磁盘分区或空余空间要执行的操作中移动。

3. 首先创建 Swap 分区。选中 Free space > 再选中操作 [New] > 然后按下回车 Enter 以新建 swap 分区（类似 Windows 的交换文件）
![basic-install_partition-3.BjLUGd3s](images/20261219-b1240ba0.png)

4. 按下回车后会提示输入 分区大小，Swap 分区建议为电脑内存大小的 60%，或者和内存大小相等 > 然后按下回车 Enter
![basic-install_partition-4.Dqv4NCG5](images/20261219-8797b4da.png)

5. 默认新建的类型是 Linux filesystem，我们需要将类型更改为 Linux swap。选中操作 [Type] > 然后按下回车 Enter > 通过方向键 ↑ 和 ↓ 选中 Linux swap > 最后按下回车 Enter
![basic-install_partition-5.Dyfk--lB](images/20261219-14789832.png)
![basic-install_partition-6.B8rtj9qg](images/20261219-0fb6ebb9.png)
![basic-install_partition-7._YVoQizt](images/20261219-e2b941af.png)

6. 我们再只需要一个分区即可（因为使用 Btrfs 文件系统，所以根目录和用户主目录在一个分区上），所以类似的：选中 Free space > 再选中操作 [New] > 然后按下回车 Enter 以新建分区
![basic-install_partition-8.B5Mxus1B](images/20261219-5e86ce98.png)

7. 输入 分区大小（默认是剩余的全部空间。请根据实际情况输入）> 然后按下回车 Enter
![basic-install_partition-9.CHsqU1Wz](images/20261219-f758b574.png)

8. 分区类型默认即可，无需更改。接下来选中操作 [Write] 并回车 Enter > 输入 yes 并回车 Enter 确认分区操作
![basic-install_partition-10.B4WDaAwE](images/20261219-5fb6499f.png)
![basic-install_partition-11.BbqbEG9-](images/20261219-9748b380.png)

9. 选中操作 [Quit] 并回车 Enter 以退出 cfdisk 分区工具
![basic-install_partition-12.CDCzeWEA](images/20261219-7afbefc3.png)

10. 分区完成后，使用 `fdisk` 或 `lsblk` 命令复查分区情况：
```bash
fdisk -l # 复查磁盘情况
```
![basic-install_partition-13.BZSCCyuz](images/20261219-e966af24.png)
![basic-install_partition-14.BzdDh6PY](images/20261219-157c89ab.png)

## 5-2. 格式化并创建 Btrfs 子卷
### 5-2.0. 格式化 EFI 分区
```bash
mkfs.fat -F32 /dev/sdxn
```
### 5-2-1. 格式化 Swap 分区
通过以下命令格式化对应的 Swap 分区，请按照实际情况替换 x 和 n（下同）：
```bash
mkswap /dev/sdxn
```
![basic-install_mkswap.CzM8dA_8](images/20261219-6ecfeac7.png)

### 5-2-2. 格式化 Btrfs 分区
1. 首先我们需要将整一个分区格式化为 Btrfs 文件系统。使用如下命令进行格式化：
```bash
mkfs.btrfs -L myArch /dev/sdxn
```
<Tip>
**📑 命令参数说明**
-  -L 选项后指定该分区的 LABLE，这里以 myArch 为例，也可以自定义，但不能使用特殊字符以及空格，且最好有意义
</Tip>
![basic-install_mkbtrfs-1.CpWxbwoC](images/20261219-18114d17.png)

2. 为了创建子卷，我们需要先将 Btrfs 分区挂载到 /mnt 下：
```bash
mount -t btrfs -o compress=zstd /dev/sdxn /mnt
```
<Tip>
**📑 命令参数说明**
- -t 选项后指定挂载分区文件系统类型
- -o 选项后添加挂载参
  - compress=zstd —— 开启透明压缩
</Tip>

3. 使用 df 命令复查挂载情况：
```bash
df -h # -h 选项会使输出以人类可读的单位显示
```
![basic-install_mkbtrfs-2.CNm0O5gq](images/20261219-45458536.png)

### 5-2-3. 创建 Btrfs 子卷
1. 通过以下命令创建两个 Btrfs 子卷，之后将分别挂载到 / 根目录和 /home 用户主目录：
```bash
btrfs subvolume create /mnt/@ # 创建 / 目录子卷
btrfs subvolume create /mnt/@home # 创建 /home 目录子卷
```
![basic-install_mkbtrfs-3.DnVJ6tP6](images/20261219-033d8376.png)

2. 通过以下命令复查子卷情况：
```bash
btrfs subvolume list -p /mnt
```
![basic-install_mkbtrfs-4.Q0fek3jd](images/20261219-c3bbd6e2.png)

3. 子卷创建好后，我们需要将 /mnt 卸载掉，以挂载子卷：
```bash
umount /mnt
```
![basic-install_mkbtrfs-5.EEnZGPJv](images/20261219-3824e9f1.png)

## 6. 挂载
1. 在挂载时，挂载是有顺序的，需要从根目录开始挂载。使用如下命令挂载子卷：
```bash
mount -t btrfs -o subvol=/@,compress=zstd /dev/sdxn /mnt # 挂载 / 目录
mkdir /mnt/home # 创建 /home 目录
mount -t btrfs -o subvol=/@home,compress=zstd /dev/sdxn /mnt/home # 挂载 /home 目录
mkdir -p /mnt/boot # 创建 /boot 目录
mount /dev/sdxn /mnt/boot # 挂载 /boot 目录
swapon /dev/sdxn # 挂载交换分区
```
![basic-install_mount-1.DSGPGhwn](images/20261219-2a74b082.png)
![basic-install_mount-2.C_eaivrb](images/20261219-5ffac58e.png)

2. 使用 df 命令复查挂载情况：
```bash
df -h
```
![basic-install_mount-3.9HC0QeP4](images/20261219-2f6692b7.png)

3. 使用 free 命令复查 Swap 分区挂载情况：
```bash
free -h # -h 选项会使输出以人类可读的单位显示
```
![basic-install_mount-4.BOyAfSXA](images/20261219-be6178e6.png)

## 7. 安装系统
通过如下命令使用 pacstrap 脚本安装基础包：
```bash
pacstrap -K /mnt base base-devel linux linux-firmware btrfs-progs neovim     sudo zsh dhcpcd
# 如果使用btrfs文件系统，额外安装一个btrfs-progs包
```
<Note>
**📑 命令参数说明：**
- base-devel —— base-devel 在 AUR 包的安装过程中是必须用到的
- linux —— 内核软件包，这里建议先不要替换为其它内核
- linux-firmware —— 硬件固件软件包，包含显卡、无线网卡、蓝牙等设备运行所需的固件文件
</Note>
![basic-install_pacstrap-2.6jDXL0pu](images/20261219-2d8bf3e2.png)
经过一系列安装时提示信息的刷屏，这些包就安装好了。

## 8. 生成 fstab 文件
`fstab` 用来定义磁盘分区。它是 Linux 系统中重要的文件之一。使用 `genfstab` 自动根据当前挂载情况生成并写入 `fstab` 文件：
```bash
genfstab -U /mnt > /mnt/etc/fstab
cat /mnt/etc/fstab
```
![basic-install_fstab.CtqAJn7q](images/20261219-582e4722.png)

## 9. change root
使用以下命令把系统环境切换到新系统下：
```bash
arch-chroot /mnt
```
![basic-install_chroot.d0svrCrQ](images/20261219-dc846554.png)
此时，原来安装盘下的 /mnt 目录就变成了新系统的 / 目录。同时，可以发现命令行的提示符颜色和样式也发生了改变。

## 10. 设置主机名与时区
1. 首先在 /etc/hostname 设置主机名：
```bash
echo "MyArch" >> /etc/hostname
```
加入你想为主机取的主机名，这里比如叫 MyArch。
2. 随后设置时区，在 /etc/localtime 下用 /usr 中合适的时区创建符号链接：
```bash
ln -sf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime
```

## 11. 硬件时间设置
使用如下命令将系统时间同步到硬件时间：
```bash
hwclock --systohc
```
## 12. 设置 Locale
`Locale` 决定了软件使用的语言、书写习惯和字符集。
1. 编辑 `/etc/locale.gen`，去掉 `en_US.UTF-8 UTF-8` 以及 `zh_CN.UTF-8 UTF-8` 行前的注释符号（`#`）：
```bash
nvim /etc/locale.gen
```
![basic-install_locale-1.BesWF7lc](images/20261219-3c5e55dd.png)
![basic-install_locale-2.DWnbYuMb](images/20261219-a36c94d8.png)

<Note>
**ℹ️ 提示**

有几个选项极具迷惑性，请不要取消注释错了。
</Note>

2. 然后使用如下命令生成 `locale`：
```bash
locale-gen
```
![basic-install_locale-3.lyU3oGqg](images/20261219-d4db4987.png)

3. 向 /etc/locale.conf 输入内容：
```bash
echo 'LANG=en_US.UTF-8'  > /etc/locale.conf
```

## 13. 为 root 用户设置密码
```bash
passwd root
```
![basic-install_passwd.C4vgFnXJ](images/20261219-0b3520ce.png)

## 14. 安装微码
通过以下命令安装对应芯片制造商的微码：
```bash
pacman -S intel-ucode # Intel
pacman -S amd-ucode # AMD
```

## 15. 安装引导程序
1. 安装相应的包：
```bash
pacman -S grub efibootmgr
```

<Note>
**📑 命令参数说明：**

- -S 选项后指定要通过 pacman 包管理器安装的包：
  - grub —— 启动引导器
  - efibootmgr —— efibootmgr 被 grub 脚本用来将启动项写入 NVRAM
</Note>

2. 安装 GRUB 到 EFI 分区：
```bash
grub-install --target=x86_64-efi --efi-directory=/boot --bootloader-id=ARCH
```
<Note>
**📑 命令参数说明：**

- -efi-directory=/boot —— 将 grubx64.efi 安装到之前的指定位置（EFI 分区）
- -bootloader-id=ARCH —— 取名为 ARCH
</Note>
![basic-install_grub-1.BRcfVSlw](images/20261219-7cd429f3.png)

3. 最后生成 GRUB 所需的配置文件：
```bash
grub-mkconfig -o /boot/grub/grub.cfg
```
![basic-install_grub-3.1YkNI2Qy](images/20261219-9bfb71d8.png)

## 16. 完成安装
1. 输入以下命令：
```bash
exit # 退回安装环境
umount -R /mnt # 卸载新分区
reboot # 重启
```
![basic-install_finish.BFJMMeTg](images/20261219-061c54f8.png)
![basic-install_last-step-1.BbAeF2iD](images/20261219-9bd45fdb.png)
如图即为 GRUB 引导界面。
2. 重启后使用 root 账户登录系统：
![basic-install_last-step-2.OQfzBdal](images/20261219-b86f4add.png)
3. 设置开机自启并立即启动 dhcpcd 服务，即可连接网络：
```bash
systemctl enable --now dhcpcd
print -c 3 www.baidu.com
```
![basic-install_last-step-3.CRy-Yj5U](images/20261219-6d674b9e.png)
4. `fastfetch` 可以将系统信息和发行版 logo 一并打印出来。通过 `pacman` 安装 `fastfetch`：
```bash
pacman -S fastfetch
```
使用 `fastfetch` 打印系统信息：
```bash
fastfetch
```
![basic-install_fastfetch.Dc0n1esH](images/20261219-9bf00963.png)


# 参考
[arch.icekylin.online](https://arch.icekylin.online/guide/rookie/basic-install)