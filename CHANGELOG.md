# 更新日志

## 1.0.6

- 通知发送改为「多方式依次尝试 + `dumpsys notification` 校验」，不再以返回码为准
- 设置中新增「开机通知」开关与「发送测试通知」按钮
- 版本号与 `versionCode` 同步递增

## 1.0.5

- 修复 root 身份调用 `cmd notification post` 时通知被系统静默丢弃的问题
- 改为降权到 shell（uid 2000）发送，通知真正进入通知栏且可手动清除
- 新增 `module.yaml`，用于提交 KernelSU Modules 收录

## 1.0.4

- 新增 `boot-completed.sh`：系统启动完成、解锁进入桌面后发送开机完成通知
- 采集逻辑与看板细节优化

## 1.0.2

- 首个可用版本：开机采集、首次解锁监听、WebUI 看板、CSV / JSON 导出