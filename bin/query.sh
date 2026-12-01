#!/system/bin/sh
# 更好的开机日志 · WebUI 数据接口
# 以"分节文本"输出，前端按 ## 标记切分后解析，避免在 shell 里拼 JSON。
#
# 用法：
#   query.sh                      输出当前会话 + 历史列表 + 配置
#   query.sh b64                  同上，但输出 base64（单行，规避传输层对多行/制表符的处理）
#   query.sh detail <会话ID>       输出指定历史会话的详情
#   query.sh b64 detail <会话ID>   详情（base64）
#   query.sh setconfig <键> <值>    修改配置（skin / appearance / keep / notify）
#   query.sh testnotify           发送一条测试通知
#   query.sh clear                清空除当前会话外的历史记录

SDIR=${0%/*}
case "$SDIR" in */*) ;; *) SDIR=/data/adb/modules/better_bootlog/bin ;; esac
MODDIR=$(cd "$SDIR/.." 2>/dev/null && pwd) || MODDIR=/data/adb/modules/better_bootlog
[ -f "$MODDIR/bin/lib.sh" ] || MODDIR=/data/adb/modules/better_bootlog
. "$MODDIR/bin/lib.sh"

cmd=${1:-full}

emit_session() {
    d=$1
    echo "##META"
    cat "$d/meta" 2>/dev/null
    echo "##STAGES"
    cat "$d/stages" 2>/dev/null
    echo "##SERVICES"
    cat "$d/services" 2>/dev/null
    echo "##MODULES"
    cat "$d/modules" 2>/dev/null
    echo "##UNLOCK"
    cat "$d/unlock" 2>/dev/null
    echo "##FLAGS"
    echo "abnormal=$(cat "$d/abnormal" 2>/dev/null)"
}

render_detail() {
    sid=$1
    case "$sid" in
        ''|*[!0-9a-zA-Z_-]*)
            echo "##ERROR"
            echo "无效的会话 ID"
            return 1
            ;;
    esac
    d="$DATA_DIR/history/$sid"
    if [ ! -d "$d" ]; then
        echo "##ERROR"
        echo "会话不存在：$sid"
        return 1
    fi
    emit_session "$d"
    return 0
}

render_setconfig() {
    key=$1
    value=$2
    case "$key" in
        skin|appearance|keep|notify) ;;
        *)
            echo "##ERROR"
            echo "不支持的配置项"
            return 1
            ;;
    esac
    case "$value" in
        ''|*[!0-9a-zA-Z_-]*)
            echo "##ERROR"
            echo "配置值非法"
            return 1
            ;;
    esac
    if [ "$key" = "notify" ]; then
        case "$value" in
            on|off) ;;
            *)
                echo "##ERROR"
                echo "通知开关只能是 on 或 off"
                return 1
                ;;
        esac
    fi
    init_dirs
    tmp="$DATA_DIR/config.conf.tmp"
    grep -v "^$key=" "$DATA_DIR/config.conf" 2>/dev/null > "$tmp"
    echo "$key=$value" >> "$tmp"
    mv -f "$tmp" "$DATA_DIR/config.conf" 2>/dev/null
    echo "##OK"
    echo "saved"
    return 0
}

render_clear() {
    # 保留当前会话，其余全部删除
    ls -1t "$DATA_DIR/history" 2>/dev/null | tail -n +2 | while read -r old; do
        rm -rf "$DATA_DIR/history/$old" 2>/dev/null
    done
    echo "##OK"
    echo "cleared"
    return 0
}

render_testnotify() {
    if [ ! -f "$MODDIR/bin/notify.sh" ]; then
        echo "##ERROR"
        echo "缺少 notify.sh"
        return 1
    fi
    out=$(sh "$MODDIR/bin/notify.sh" test 2>&1)
    case "$out" in
        SENT*)
            echo "##OK"
            echo "$out"
            return 0
            ;;
        *)
            echo "##ERROR"
            echo "${out:-未知错误}"
            return 1
            ;;
    esac
}

render_full() {
    cur=$(readlink -f "$DATA_DIR/current" 2>/dev/null)
    if [ -z "$cur" ] || [ ! -d "$cur" ]; then
        cur=$(ls -1dt "$DATA_DIR"/history/*/ 2>/dev/null | head -n 1 | sed 's:/*$::')
    fi

    if [ -n "$cur" ] && [ -d "$cur" ]; then
        emit_session "$cur"
    else
        echo "##META"
        echo "empty=1"
        echo "##STAGES"
        echo "##SERVICES"
        echo "##MODULES"
        echo "##UNLOCK"
        echo "##FLAGS"
    fi

    echo "##HISTORY"
    for d in $(ls -1t "$DATA_DIR/history" 2>/dev/null); do
        p="$DATA_DIR/history/$d"
        be=$(sed -n 's/^boot_epoch=//p' "$p/meta" 2>/dev/null | head -n 1)
        cu=$(sed -n 's/^capture_uptime=//p' "$p/meta" 2>/dev/null | head -n 1)
        ue=$(sed -n 's/^epoch=//p' "$p/unlock" 2>/dev/null | head -n 1)
        us=$(sed -n 's/^source=//p' "$p/unlock" 2>/dev/null | head -n 1)
        ab=$(cat "$p/abnormal" 2>/dev/null)
        printf '%s\t%s\t%s\t%s\t%s\t%s\n' \
            "$d" "${be:-0}" "${ue:-0}" "${us:-none}" "${ab:-0}" "${cu:-0}"
    done

    echo "##CONFIG"
    echo "skin=$(cfg_get skin miuix)"
    echo "appearance=$(cfg_get appearance auto)"
    echo "keep=$(cfg_get keep "$DEFAULT_KEEP")"
    echo "notify=$(cfg_get notify on)"
    return 0
}

case $cmd in
b64)
    sub=${2:-}
    case "$sub" in
        detail)  out=$(render_detail "$3") ;;
        setconfig) out=$(render_setconfig "$3" "$4") ;;
        clear)   out=$(render_clear) ;;
        *)       out=$(render_full) ;;
    esac
    if [ -z "$out" ]; then
        out=$(printf '##ERROR\n空输出')
    fi
    printf '%s' "$out" | base64 2>/dev/null | tr -d '\r\n'
    echo ""
    ;;

detail)
    render_detail "$2"
    ;;

setconfig)
    render_setconfig "$2" "$3"
    ;;

clear)
    render_clear
    ;;

testnotify)
    render_testnotify
    ;;

*)
    render_full
    ;;
esac

exit 0
