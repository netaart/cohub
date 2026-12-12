---
"@neta-art/cohub-cli": patch
---

Lower the required Node.js version from 24 to 22.21+ (22.x) or 24+. Node.js 20 and earlier 22.x releases now exit with a clear version error instead of a module SyntaxError, and an HTTP(S) proxy on Node.js 24.0–24.4, which lacks `--use-env-proxy`, fails with a clear error instead of `bad option`.
