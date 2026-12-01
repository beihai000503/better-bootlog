#!/system/bin/sh
# 更好的开机日志 · 公共函数库
# 被 post-fs-data.sh / service.sh / bin/*.sh 以 source 方式引入。
# 只使用 busybox ash 支持的语法，保证 Android 13-17 通用。

DATA_DIR=/data/adb/better_bootlog
LOG_FILE=$DATA_DIR/run.log
LOG_MAX=262144          # 日志超过 256KB 时轮转
DEFAULT_KEEP=60         # 默认保留最近 60 次开机记录

# 创建数据目录（幂等）
init_dirs() {
    mkdir -p "$DATA_DIR/history" 2>/dev/null
    chmod 700 "$DATA_DIR" 2>/dev/null
    return 0
}

# 记录一条日志：$1 级别，$2 内容
log_line() {
    printf '%s [%-5s] %s\n' \
        "$(date '+%Y-%m-%d %H:%M:%S' 2>/dev/null)" \
        "${1:-INFO}" "${2:-}" >> "$LOG_FILE" 2>/dev/null
    return 0
}

# 日志文件过大时保留尾部，避免无限增长
rotate_log() {
    [ -f "$LOG_FILE" ] || return 0
    size=$(wc -c < "$LOG_FILE" 2>/dev/null | tr -d ' ')
    [ -n "$size" ] || return 0
    if [ "$size" -gt "$LOG_MAX" ]; then
        tail -c 65536 "$LOG_FILE" > "$LOG_FILE.tmp" 2>/dev/null &&
            mv -f "$LOG_FILE.tmp" "$LOG_FILE" 2>/dev/null
        log_line INFO "日志已轮转"
    fi
    return 0
}

now_epoch() {
    date '+%s' 2>/dev/null
}

# /proc/uptime 第一列，取整数秒（含休眠时间，不受校时影响）
uptime_sec() {
    set -- $(cat /proc/uptime 2>/dev/null)
    case "${1:-0}" in
        *.*) echo "${1%%.*}" ;;
        *)   echo "${1:-0}" ;;
    esac
}

prop_get() {
    getprop "$1" 2>/dev/null
}

# 读取配置项：$1 键，$2 默认值
cfg_get() {
    v=$(sed -n "s/^$1=//p" "$DATA_DIR/config.conf" 2>/dev/null | tail -n 1)
    if [ -n "$v" ]; then
        echo "$v"
    else
        echo "$2"
    fi
}
