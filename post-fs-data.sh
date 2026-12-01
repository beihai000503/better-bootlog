#!/system/bin/sh
# 更好的开机日志 · 早期快照
# 在模块脚本最早可以运行的时刻记录一次时间。
# 说明：FBE 加密设备上 /data/adb 要等首次解锁后才可用，因此这里的时刻
# 基本等于"首次解锁完成时刻"，用来估算 开机 -> 解锁 的耗时。

MODDIR=${0%/*}
case "$MODDIR" in */*) ;; *) MODDIR=/data/adb/modules/better_bootlog ;; esac
[ -d "$MODDIR/bin" ] || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || exit 0
. "$MODDIR/bin/lib.sh"

init_dirs 2>/dev/null

now=$(now_epoch 2>/dev/null)
up=$(uptime_sec 2>/dev/null)
[ -n "$now" ] || exit 0

# 上次启动留下了 boot_pending，说明上次启动流程没有正常收尾
if [ -f "$DATA_DIR/boot_pending" ]; then
    echo 1 > "$DATA_DIR/prev_failed" 2>/dev/null
fi
echo "$now" > "$DATA_DIR/boot_pending" 2>/dev/null

# 每次开机只记录第一份早期快照，避免被后续脚本覆盖
if [ ! -f "$DATA_DIR/early" ]; then
    printf 'epoch=%s\nuptime=%s\n' "$now" "$up" > "$DATA_DIR/early" 2>/dev/null
fi

exit 0
