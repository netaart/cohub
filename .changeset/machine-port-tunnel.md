---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Ports on your machine now open like a tunnel: every HTTP method, cookies, uploads, streaming, redirects and WebSockets work, so apps that sign in, save or hot reload do too. Each port keeps its address, and its link works until you close the port. `disallow-port` closes the link and open connections at once.

机器上的端口现在像内网穿透（tunnel）一样打开：支持所有 HTTP 方法、Cookie、上传、流式响应、重定向和 WebSocket，需要登录、保存或热更新的应用都能正常使用。每个端口的网址固定，链接长期有效，直到你关闭该端口。`disallow-port` 会立即让链接失效并断开已有连接。
