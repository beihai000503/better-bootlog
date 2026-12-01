#!/system/bin/sh
# 更好的开机日志 · 首次解锁监听
# 仅在采集时设备尚未解锁的情况下启动。
# 使用 getprop sys.user.0.ce_available 判断（开销极低，2 秒一次）：
#   - true 表示用户 0 的凭证加密存储已可用，即已完成首次解锁
# 最长等待 60 分钟，超时退出，绝不常驻占用资源。

SDIR=${0%/*}
case "$SDIR" in */*) ;; *) SDIR=/data/adb/modules/better_bootlog/bin ;; esac
MODDIR=$(cd "$SDIR/.." 2>/dev/null && pwd) || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || MODDIR=/data/adb/modules/better_bootlog
. "$MODDIR/bin/lib.sh"

sdir=$(readlink -f "$DATA_DIR/current" 2>/dev/null)
[ -n "$sdir" ] || sdir=$(ls -1dt "$DATA_DIR"/history/*/ 2>/dev/null | head -n 1 | sed 's:/*$::')
[ -d "$sdir" ] || exit 0

# 已被采集阶段判定过解锁，无需重复记录
[ -f "$sdir/unlock" ] && exit 0

log_line INFO "解锁监听开始 session=$(basename "$sdir")"

i=0
while [ "$i" -lt 1800 ]; do
    if [ "$(prop_get sys.user.0.ce_available)" = "true" ]; then
        now=$(now_epoch 2>/dev/null)
        up=$(uptime_sec 2>/dev/null)
        if [ -n "$now" ] && [ -n "$up" ]; then
            printf 'epoch=%s\nuptime=%s\nsource=watch\n' "$now" "$up" > "$sdir/unlock" 2>/dev/null
            log_line INFO "首次解锁完成（监听）uptime=${up}s"
        fi
        exit 0
    fi
    sleep 2
    i=$((i + 1))
done

log_line WARN "解锁监听超时退出"
exit 0
