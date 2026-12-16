---
"@neta-art/cohub-cli": patch
---

`cohub runtime up` on Windows no longer refuses an elevated (administrator) process, including on PCs with User Account Control turned off. Collaborators execute with the privileges of the account that started the Runtime. 在 Windows 上，`cohub runtime up` 不再拒绝以管理员身份运行的进程，关闭了用户账户控制（UAC）的电脑也能连接。协作者执行命令时拥有启动 Runtime 的账户的权限。
