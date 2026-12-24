---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`client.billing.getBalanceActivities()` returns `model`, `pricing` (list price, multiplier and quota) and `counterparty` on each activity, so clients no longer parse `description`. `cohub me billing-activity` shows the model with its list price and discount instead of the raw pricing suffix. `client.billing.getBalanceActivities()` 的每条流水新增 `model`、`pricing`（原价、倍率与配额）和 `counterparty`，客户端无需再解析 `description`。`cohub me billing-activity` 改为显示模型及其原价与折扣，不再露出原始定价后缀。
