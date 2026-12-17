---
"@neta-art/cohub": patch
---

`estimateColdResend` uses the model's long prompt cache lifetime when the cached chat Turn requested `cacheControl.ttl: "1h"`, and returns `null` when that lifetime is unknown. Turn index items carry `cacheTtl: "1h"` for such Turns. `estimateColdResend` 在缓存所在的 chat Turn 请求了 `cacheControl.ttl: "1h"` 时改用模型的长缓存时长，时长未知则返回 `null`；这类 Turn 的索引项带 `cacheTtl: "1h"`。
