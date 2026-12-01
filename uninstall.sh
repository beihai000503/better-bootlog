#!/system/bin/sh
# 更好的开机日志 · 卸载
# 默认保留历史记录（/data/adb/better_bootlog），只停掉后台监听进程。
# 需要彻底清除请手动执行：rm -rf /data/adb/better_bootlog

DATA_DIR=/data/adb/better_bootlog
MODDIR=${0%/*}
case "$MODDIR" in */*) ;; *) MODDIR=/data/adb/modules/better_bootlog ;; esac
[ -d "$MODDIR" ] || MODDIR=/data/adb/modules/better_bootlog

# 结束可能仍在运行的解锁监听
if [ -f "$MODDIR/bin/keyguard_watch.sh" ]; then
    pkill -f "better_bootlog/bin/keyguard_watch.sh" 2>/dev/null
    pkill -f "$MODDIR/bin/keyguard_watch.sh" 2>/dev/null
fi

exit 0
