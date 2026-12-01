#!/system/bin/sh
# 更好的开机日志 · 开机完成通知
# 在系统启动完成、解锁进入桌面后，往通知栏发送一条可手动清除的通知。
#
# 关键修复：KernelSU 以 root（u:r:ksu:s0）执行本脚本，直接调用
# `cmd notification post` 虽然返回 0，但通知会被系统静默丢弃、根本不进通知栏。
# 实测必须降权到 shell（uid 2000 / com.android.shell）发送，通知才会真正显示。
# 该通知不带 ongoing / NO_CLEAR 标记，用户可在通知栏直接删除。

MODDIR=${0%/*}
case "$MODDIR" in */*) ;; *) MODDIR=/data/adb/modules/better_bootlog ;; esac
[ -d "$MODDIR/bin" ] || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || exit 0
. "$MODDIR/bin/lib.sh"

init_dirs 2>/dev/null
rotate_log 2>/dev/null

log_line INFO "boot-completed 触发，准备发送开机完成通知"

# 1) 等待系统启动完成
i=0
while [ "$(prop_get sys.boot_completed)" != "1" ] && [ "$i" -lt 30 ]; do
    sleep 1
    i=$((i + 1))
done

# 2) 等待首次解锁完成（CE 存储可用 = 已进入桌面）
i=0
while [ "$(prop_get sys.user.0.ce_available)" != "true" ] && [ "$i" -lt 120 ]; do
    sleep 1
    i=$((i + 1))
done

# 3) 读取本次会话的解锁耗时
sdir=$(readlink -f "$DATA_DIR/current" 2>/dev/null)
[ -n "$sdir" ] || sdir=$(ls -1dt "$DATA_DIR"/history/*/ 2>/dev/null | head -n 1 | sed 's:/*$::')
unlock_up=""
if [ -f "$sdir/unlock" ]; then
    unlock_up=$(sed -n 's/^uptime=//p' "$sdir/unlock" 2>/dev/null | head -n 1)
fi
[ -n "$unlock_up" ] || unlock_up=$(cat /proc/uptime 2>/dev/null | awk '{print int($1)}')

title="更好的开机日志"
tag="bbl_boot_done"
text="开机完成 · 解锁耗时 ${unlock_up} 秒"

# 4) 优先降权到 shell(uid 2000) 发送；root 直接发的通知会被系统丢弃
sent=0
if command -v su >/dev/null 2>&1; then
    out=$(su 2000 -c "cmd notification post -t '$title' '$tag' '$text'" 2>&1)
    case "$out" in
        *"posting for user"*) sent=1 ;;
    esac
    [ "$sent" -eq 1 ] || log_line WARN "降权发送未确认：$out"
fi

# 5) 回退：以当前身份直接发送（部分环境 root 也能显示）
if [ "$sent" -eq 0 ]; then
    out2=$(cmd notification post -t "$title" "$tag" "$text" 2>&1)
    case "$out2" in
        *"posting for user"*) sent=1; log_line WARN "降权失败，已以 root 回退发送" ;;
        *) log_line ERROR "通知发送失败：$out2"; exit 0 ;;
    esac
fi

log_line INFO "开机完成通知已发送：$text"
exit 0
