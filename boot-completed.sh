#!/system/bin/sh
# 更好的开机日志 · 开机完成通知
# 在系统启动完成、解锁进入桌面后，往通知栏发送一条可手动清除的通知。
# 具体发送逻辑（含 root 通知被丢弃的规避方式）在 bin/notify.sh 中。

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

# 3) 再等 3 秒，避开解锁瞬间的系统繁忙期，提高通知可见率
sleep 3

# 4) 交给 notify.sh 发送（内部会做多方式重试与结果校验）
if [ -f "$MODDIR/bin/notify.sh" ]; then
    out=$(sh "$MODDIR/bin/notify.sh" boot 2>&1)
    log_line INFO "通知结果：$out"
fi

exit 0
