#!/system/bin/sh
# 更好的开机日志 · 开机事件采集
# 职责：
#   1. 判断上次启动是否正常收尾
#   2. 记录开机时刻与采集时刻
#   3. 解析 logcat events 得到各启动阶段耗时
#   4. 记录关键系统服务状态与已安装模块状态
#   5. 给出"首次解锁"时间（早期快照 / 实时监听）
#   6. 按保留策略清理旧记录
# 所有步骤都做了容错，任何一步失败只写日志，不影响后续步骤。

SDIR=${0%/*}
case "$SDIR" in */*) ;; *) SDIR=/data/adb/modules/better_bootlog/bin ;; esac
MODDIR=$(cd "$SDIR/.." 2>/dev/null && pwd) || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || MODDIR=/data/adb/modules/better_bootlog
. "$MODDIR/bin/lib.sh"

init_dirs
rotate_log
log_line INFO "===== 开始采集开机事件 ====="

# ---------- 1. 上次启动是否异常 ----------
prev_failed=0
if [ -f "$DATA_DIR/prev_failed" ]; then
    prev_failed=$(cat "$DATA_DIR/prev_failed" 2>/dev/null)
    [ -n "$prev_failed" ] || prev_failed=1
fi

last_dir=$(ls -1t "$DATA_DIR/history" 2>/dev/null | head -n 1)
if [ "$prev_failed" = "1" ] && [ -n "$last_dir" ] && [ -d "$DATA_DIR/history/$last_dir" ]; then
    echo 1 > "$DATA_DIR/history/$last_dir/abnormal" 2>/dev/null
    log_line WARN "上次启动未正常收尾：$last_dir"
fi

# ---------- 2. 建立本次会话目录 ----------
now=$(now_epoch)
up=$(uptime_sec)
[ -n "$now" ] || now=$(date '+%s' 2>/dev/null)
[ -n "$now" ] || exit 0
[ -n "$up" ] || up=0

boot_epoch=$((now - up))
sid=$(date '+%Y-%m-%d_%H-%M-%S' 2>/dev/null)
[ -n "$sid" ] || sid="session_$now"

sdir="$DATA_DIR/history/$sid"
mkdir -p "$sdir" 2>/dev/null
ln -sfn "$sdir" "$DATA_DIR/current" 2>/dev/null

# ---------- 3. 运行环境 ----------
if [ "${KSU:-}" = "true" ]; then
    ROOT_ENV=KernelSU
elif [ -f /data/adb/magisk/util_functions.sh ]; then
    ROOT_ENV=Magisk
else
    ROOT_ENV=unknown
fi

KSU_VER=$(/data/adb/ksu/bin/ksud -V 2>/dev/null | head -n 1)
[ -n "$KSU_VER" ] || KSU_VER=unknown

# ---------- 4. 基础信息 ----------
{
    echo "session_id=$sid"
    echo "boot_epoch=$boot_epoch"
    echo "capture_epoch=$now"
    echo "capture_uptime=$up"
    echo "prev_failed=$prev_failed"
    echo "brand=$(prop_get ro.product.brand)"
    echo "model=$(prop_get ro.product.model)"
    echo "device=$(prop_get ro.product.device)"
    echo "android=$(prop_get ro.build.version.release)"
    echo "sdk=$(prop_get ro.build.version.sdk)"
    echo "patch=$(prop_get ro.build.version.security_patch)"
    echo "kernel=$(uname -r 2>/dev/null)"
    echo "abi=$(prop_get ro.product.cpu.abi)"
    echo "root_env=$ROOT_ENV"
    echo "ksu_version=$KSU_VER"
    echo "ce_available=$(prop_get sys.user.0.ce_available)"
} > "$sdir/meta" 2>/dev/null

# ---------- 5. 启动阶段耗时 ----------
# logcat events 行格式：MM-DD HH:MM:SS.mmm  PID  TID I TAG: VALUE
logcat -b events -d 2>/dev/null |
    grep -E ' I (boot_progress_[a-z_]+|sf_stop_bootanim|wm_boot_animation_done):' |
    awk '{
        clock = $2;
        tag = $6;
        sub(/:$/, "", tag);
        split(clock, t, ":");
        ms = (t[1] * 3600 + t[2] * 60 + t[3]) * 1000;
        if (first == 0) first = ms;
        printf "%d\t%s\t%s\n", ms - first, tag, clock;
    }' > "$sdir/stages" 2>/dev/null

# 追加一条"模块可运行"作为时间轴终点，代表系统已就绪
printf '%d\t%s\t%s\n' "$((up * 1000))" "system_ready" "-" >> "$sdir/stages" 2>/dev/null

# ---------- 6. 关键服务状态 ----------
: > "$sdir/services" 2>/dev/null
for svc in servicemanager zygote surfaceflinger vold netd installd media audioserver keystore2 wificond; do
    st=$(prop_get "init.svc.$svc")
    [ -n "$st" ] || st="--"
    printf '%s\t%s\n' "$svc" "$st" >> "$sdir/services" 2>/dev/null
done

# ---------- 7. 已安装模块（启动项）状态 ----------
: > "$sdir/modules" 2>/dev/null
for d in /data/adb/modules/*/; do
    [ -d "$d" ] || continue
    mid=$(basename "$d")
    mname=$(sed -n 's/^name=//p' "$d/module.prop" 2>/dev/null | head -n 1)
    mver=$(sed -n 's/^version=//p' "$d/module.prop" 2>/dev/null | head -n 1)
    enabled=1
    [ -f "$d/disable" ] && enabled=0
    [ -e "$d/remove" ] && enabled=0
    [ -n "$mname" ] || mname=$mid
    [ -n "$mver" ] || mver="--"
    printf '%s\t%s\t%s\t%s\n' "$mid" "$mname" "$mver" "$enabled" >> "$sdir/modules" 2>/dev/null
done

# ---------- 8. 首次解锁时间 ----------
early_epoch=""
early_up=""
if [ -f "$DATA_DIR/early" ]; then
    early_epoch=$(sed -n 's/^epoch=//p' "$DATA_DIR/early" 2>/dev/null | head -n 1)
    early_up=$(sed -n 's/^uptime=//p' "$DATA_DIR/early" 2>/dev/null | head -n 1)
    mv -f "$DATA_DIR/early" "$sdir/early" 2>/dev/null
fi

ce=$(prop_get sys.user.0.ce_available)
unlock_epoch=""
unlock_up=""
unlock_src=""

if [ "$ce" = "true" ]; then
    if [ -n "$early_epoch" ]; then
        unlock_epoch=$early_epoch
        [ -n "$early_up" ] || early_up=$up
        unlock_up=$early_up
        unlock_src=early
    else
        unlock_epoch=$now
        unlock_up=$up
        unlock_src=capture
    fi
fi

if [ -n "$unlock_epoch" ]; then
    printf 'epoch=%s\nuptime=%s\nsource=%s\n' "$unlock_epoch" "$unlock_up" "$unlock_src" \
        > "$sdir/unlock" 2>/dev/null
    log_line INFO "首次解锁：uptime=${unlock_up}s 来源=${unlock_src}"
else
    # 设备尚未解锁（无 FBE 或 Direct Boot 场景），交给监听脚本继续等
    if [ -f "$MODDIR/bin/keyguard_watch.sh" ]; then
        nohup sh "$MODDIR/bin/keyguard_watch.sh" >/dev/null 2>&1 &
        log_line INFO "当前未解锁，已启动首次解锁监听"
    fi
fi

# ---------- 9. 按保留策略清理 ----------
keep=$(cfg_get keep "$DEFAULT_KEEP")
case "$keep" in
    ''|*[!0-9]*) keep=$DEFAULT_KEEP ;;
esac
[ "$keep" -ge 5 ] || keep=5

count=$(ls -1 "$DATA_DIR/history" 2>/dev/null | wc -l | tr -d ' ')
[ -n "$count" ] || count=0
if [ "$count" -gt "$keep" ]; then
    ls -1t "$DATA_DIR/history" 2>/dev/null | tail -n +$((keep + 1)) | while read -r old; do
        [ "$old" = "$sid" ] && continue
        rm -rf "$DATA_DIR/history/$old" 2>/dev/null
    done
fi

# ---------- 10. 收尾 ----------
# 注意：开机完成通知不在此处发送。service.sh 运行于 late_start 阶段，
# 此时 sys.boot_completed 尚未置 1，通知会被系统丢弃。
# 通知改由 boot-completed.sh 在系统完全启动后发送。
rm -f "$DATA_DIR/boot_pending" "$DATA_DIR/prev_failed" 2>/dev/null
log_line INFO "采集完成 session=$sid boot_epoch=$boot_epoch uptime=${up}s"
exit 0
