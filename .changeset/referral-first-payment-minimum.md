---
"@neta-art/cohub": minor
---

Referral rewards now go to accounts that have never paid, new or existing, when their first payment is at least `reward.minFirstPaymentUsd` ($10). In-app purchases count at the product's USD price, whatever the store's currency. A first payment below the minimum settles the referral as `ineligible`, and claiming with an account that has already paid returns `409` with status `already_paid`.
