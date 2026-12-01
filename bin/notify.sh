#!/system/bin/sh
# 更好的开机日志 · 通知发送
#
# 用法：
#   notify.sh boot                 发送开机完成通知（受 notify 配置开关控制）
#   notify.sh test                 发送测试通知（忽略开关，用于验证能力）
#   notify.sh send <标题> <正文>    按指定内容发送
#
# 输出一行结果：SENT clickable / SENT plain / FAILED <原因>
#
# 背景（实测结论）：
#   - root 直接 cmd notification post，通知会被 NotificationManagerService 静默丢弃，
#     因为 callingPackage 被解析成不存在的包 "root"（fixNotification 抛 NameNotFoundException）。
#   - 降权到 shell(uid 2000) 发送可见，但无法附带 PendingIntent（点击不能跳转）。
#   - 以 root 身份并显式指定 -p com.android.shell，可以同时满足"包存在"和"有权创建 PendingIntent"，
#     因此优先尝试这种方式（可点击直达 WebUI），失败再降权回退。

SDIR=${0%/*}
case "$SDIR" in */*) ;; *) SDIR=/data/adb/modules/better_bootlog/bin ;; esac
MODDIR=$(cd "$SDIR/.." 2>/dev/null && pwd) || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || MODDIR=/data/adb/modules/better_bootlog
. "$MODDIR/bin/lib.sh"

# 桌面上打开 WebUI 的组件与链接（KsuWebUI 支持通过 -d 直达模块页面）
WEBUI_COMPONENT=io.github.a13e300.ksuwebui/.MainActivity
WEBUI_URI=ksuwebui://webui/better_bootlog

TAG=bbl_boot_done

notify_present() {
    dumpsys notification --noredact 2>/dev/null | grep -q "$TAG"
}

# 方式一：root 发送，但归属包声明为 com.android.shell，并附带点击意图
post_clickable() {
    cmd notification post -p com.android.shell \
        -c "activity -n $WEBUI_COMPONENT -d $WEBUI_URI" \
        -t "$1" "$TAG" "$2" 2>&1
}

# 方式二：root 发送，归属包为 com.android.shell，不带点击意图
post_shell_pkg() {
    cmd notification post -p com.android.shell -t "$1" "$TAG" "$2" 2>&1
}

# 方式三：降权到 shell(uid 2000) 发送（实测稳定可见）
post_uid2000() {
    su 2000 -c "cmd notification post -t '$1' '$TAG' '$2'" 2>&1
}

# 方式四：以当前身份直接发送（最后兜底）
post_root() {
    cmd notification post -t "$1" "$TAG" "$2" 2>&1
}

try_method() {
    # $1 方法名（用于结果与日志），其余为命令输出
    name=$1
    out=$2
    sleep 1
    if notify_present; then
        log_line INFO "通知已发送（$name）"
        echo "SENT $name"
        return 0
    fi
    log_line WARN "通知方式 $name 未生效：$out"
    return 1
}

build_boot_text() {
    sdir=$(readlink -f "$DATA_DIR/current" 2>/dev/null)
    [ -n "$sdir" ] || sdir=$(ls -1dt "$DATA_DIR"/history/*/ 2>/dev/null | head -n 1 | sed 's:/*$::')
    up=""
    if [ -n "$sdir" ] && [ -f "$sdir/unlock" ]; then
        up=$(sed -n 's/^uptime=//p' "$sdir/unlock" 2>/dev/null | head -n 1)
    fi
    [ -n "$up" ] || up=$(uptime_sec)
    echo "开机完成 · 解锁耗时 ${up} 秒"
}

main() {
    mode=${1:-boot}
    case "$mode" in
        test)
            TAG=bbl_test
            title="更好的开机日志"
            text="测试通知 · 点开可打开看板"
            ;;
        send)
            title=$2
            text=$3
            [ -n "$title" ] || title="更好的开机日志"
            [ -n "$text" ] || text="通知内容为空"
            ;;
        *)
            if [ "$(cfg_get notify on)" = "off" ]; then
                log_line INFO "开机通知已关闭，跳过发送"
                echo "SKIPPED disabled"
                return 0
            fi
            title="更好的开机日志"
            text=$(build_boot_text)
            ;;
    esac

    out=$(post_clickable "$title" "$text")
    try_method clickable "$out" && return 0

    out=$(post_shell_pkg "$title" "$text")
    try_method shell-pkg "$out" && return 0

    out=$(post_uid2000 "$title" "$text")
    try_method uid2000 "$out" && return 0

    out=$(post_root "$title" "$text")
    try_method root "$out" && return 0

    log_line ERROR "通知发送失败，全部方式均未生效"
    echo "FAILED ${out:-无输出}"
    return 1
}

main "$@"
exit $?
