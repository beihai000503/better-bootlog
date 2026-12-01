#!/system/bin/sh
# 更好的开机日志 · 安装脚本
# 刷入时输出设备检测信息，并完成权限设置。

ui_print " "
ui_print "======================================"
ui_print "   更好的开机日志  v1.0.6"
ui_print "======================================"

API_LV=$(getprop ro.build.version.sdk)
REL=$(getprop ro.build.version.release)
BRAND=$(getprop ro.product.brand)
MODEL=$(getprop ro.product.model)
DEVICE=$(getprop ro.product.device)
PATCH=$(getprop ro.build.version.security_patch)
ABI=$(getprop ro.product.cpu.abi)
KERNEL=$(uname -r)

ui_print "- 设备      : ${BRAND} ${MODEL} (${DEVICE})"
ui_print "- 系统      : Android ${REL}  API ${API_LV}"
ui_print "- 安全补丁  : ${PATCH:-未知}"
ui_print "- 内核      : ${KERNEL}"
ui_print "- 架构      : ${ABI:-未知}  (安装器 ${ARCH:-?})"
ui_print "- 数据目录  : /data/adb/better_bootlog"

# ---------- Root 环境 ----------
if [ "${KSU:-}" = "true" ]; then
    ROOT_ENV="KernelSU"
elif [ -f /data/adb/magisk/util_functions.sh ]; then
    ROOT_ENV="Magisk"
else
    ROOT_ENV="未知"
fi

KSU_VER=$(/data/adb/ksu/bin/ksud -V 2>/dev/null | head -n 1)
if [ -n "$KSU_VER" ]; then
    ui_print "- Root      : ${ROOT_ENV} ${KSU_VER}"
else
    ui_print "- Root      : ${ROOT_ENV}"
fi

# ---------- 兼容性判断（Android 13-17 = API 33-37） ----------
if [ -n "$API_LV" ] && [ "$API_LV" -ge 33 ] 2>/dev/null && [ "$API_LV" -le 37 ] 2>/dev/null; then
    ui_print "- 兼容性    : 通过（Android 13-17 支持范围内）"
elif [ -n "$API_LV" ] && [ "$API_LV" -gt 37 ] 2>/dev/null; then
    ui_print "- 兼容性    : 警告，系统高于 Android 17，未经验证"
else
    ui_print "- 兼容性    : 警告，系统低于 Android 13，未经验证"
fi

ui_print "- 挂载方式  : 不使用 system 分区，无需 metamodule"

# ---------- 权限 ----------
if ! command -v set_perm >/dev/null 2>&1; then
    # 极简后备，防止非标准安装器缺少 set_perm
    set_perm() {
        chown "$2:$3" "$1" 2>/dev/null
        chmod "$4" "$1" 2>/dev/null
    }
    set_perm_recursive() {
        find "$1" -type d -exec chmod "$4" {} + 2>/dev/null
        find "$1" -type f -exec chmod "$5" {} + 2>/dev/null
        chown -R "$2:$3" "$1" 2>/dev/null
    }
fi

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/service.sh" 0 0 0755
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755
set_perm "$MODPATH/boot-completed.sh" 0 0 0755
set_perm "$MODPATH/uninstall.sh" 0 0 0755
set_perm_recursive "$MODPATH/bin" 0 0 0755 0755
# 注意：webroot 的权限与 SELinux context 由 KernelSU 自动设置，
# 这里不要手动 chmod，否则可能导致 WebUI 无法调用 ksu.exec。

ui_print "- 权限      : 脚本已设置（webroot 交由 KernelSU 管理）"
ui_print " "
ui_print "安装完成，重启后自动开始记录第一次开机。"
ui_print "重启后在 KernelSU 管理器的模块页点击 WebUI 查看看板。"
