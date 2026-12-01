#!/system/bin/sh
# 更好的开机日志 · 启动入口
# 只做转发：真正逻辑在 bin/collect.sh，任何异常都不允许中断系统启动。

MODDIR=${0%/*}
# 兜底：若调用时没有给出路径（$0 无斜杠），回退到固定安装路径
case "$MODDIR" in */*) ;; *) MODDIR=/data/adb/modules/better_bootlog ;; esac
[ -d "$MODDIR/bin" ] || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || exit 0
. "$MODDIR/bin/lib.sh"

init_dirs 2>/dev/null

if [ -f "$MODDIR/bin/collect.sh" ]; then
    sh "$MODDIR/bin/collect.sh" >> "$DATA_DIR/run.log" 2>&1
fi

exit 0
