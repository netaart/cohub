---
"@neta-art/cohub": minor
---

`space.wallet.transfer()` and `space.wallet.createOrder()` accept an optional `appId` to record which published App of the Space a contribution came from. Wallet activity returns it as `attribution` on balance transfers. `space.wallet.transfer()` 和 `space.wallet.createOrder()` 新增可选的 `appId`，用于记录助力来自 Space 内的哪个已发布 App；余额划转的钱包明细会在 `attribution` 中返回该 App。
