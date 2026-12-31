---
title: 计费、Space 钱包与商业化
description: 查看个人余额与按量计费明细，为共享 Space 钱包充值或开启公开助力，并在 Space 商务中创建一次性产品与权益供已发布 App 售卖。
seoDescription: 在 Cohub 中查看个人余额、账单活动与用量统计，通过划转付费余额或在线支付为共享 Space 钱包充值并开启公开助力，以及在 Space 商务中创建一次性产品、功能与积分权益并绑定到已发布 App。使用 Web UI 与 CLI 管理计费、钱包与商业化。
---

本页说明如何查看你的个人 Cohub 余额与按量计费明细，如何为共享 Space 钱包充值以统一支付 Space 内的用量，以及如何通过 Space 商务在已发布 App 中售卖一次性产品与权益。

## 个人账单与按量计费

个人用量默认从你的账户余额与有效订阅配额中扣除。所有个人账单操作都在 **设置 → 账单**（`/settings/billing`；旧路径 `/settings/balance` 会自动重定向到 `/settings/billing`）完成。

### 计费项与定价规则

Cohub 对模型对话、多模态生成与工作区资源按量计量：

- **模型与 Agent：** LLM 对话回合（`generation.llm`）、原始补全（`generation.llm.raw`）与决策调用（`generation.decision`）。
- **多模态生成：** 图像（`generation.image`）、视频（`generation.video`）、音频与音乐（`generation.audio`、`generation.music`）以及 3D（`generation.3d`）。
- **工作区资源：** Sandbox 算力（`sandbox.compute`）、Space 存储（`space.storage`）与自定义域名（`app.domain`）。

结算与优惠规则：

- **定价时机：** 多模态生成任务、原始补全与决策调用在准入时确定价格并按该快照扣费；LLM 对话消息在单条消息完成结算时按消息创建时间对应的规则计价。
- **折扣不叠加：** 当多条活动折扣或订阅折扣同时匹配时，只生效最低倍率，不会叠加折上折。
- **配额优先于余额：** 若某项生成参数（如视频时长秒数）受配额规则覆盖，系统会在准入时优先扣减配额，未覆盖部分再按折扣价扣余额；任务失败或取消时配额会退回。完全由配额覆盖的生成在账单活动中显示为 `$0.00`。

### 在网页端查看余额、来源与活动

打开 **设置 → 账单**（`/settings/billing`）可以查看：

- **余额与方案概览：** 当前净余额、生效方案及续费/到期日期、7 天内到期的额度，以及 **充值**、**升级**（或 **变更方案**）和 **兑换码** 入口。
- **余额来源：** 展开可查看各笔有效余额与配额的剩余/原始额度与到期时间，并可按需加载已用完或已过期来源。
- **活动标签页：** 按天分组展示资金与用量明细，支持按 **全部**、**消费**、**发放**、**退款** 筛选；点击右上角 **按 Space 和模型查看用量**（`/settings/activity`）可查看跨 Space 的 token、费用与请求汇总，以及花在哪些 App、定时任务、Hook 或渠道上。每条消费明细也会标出它来自哪个 App 或自动化。
- **方案标签页**（`/settings/billing?tab=plans`）：对比订阅方案、购买一次性额度包并查看订阅记录。

### 在 CLI 中查看账单与用量

```bash
cohub me billing                                  # 查看净余额、当前方案及 7/30 天内过期额度
cohub me billing-activity --filter usage          # 筛选：usage、grant 或 refund
cohub me billing-activity --limit 20 --cursor <cursor>
cohub me activity --days 7                        # 汇总所有 Space 的 token、费用与请求数
cohub me activity --from 2026-01-01 --to 2026-02-01
```

`cohub me billing-activity` 默认每页返回 50 条（上限 100）。`cohub me activity` 默认统计最近 30 天；`--days` 不能与 `--from`/`--to` 同时使用，传入 `--to` 时必须同时提供 `--from`。以上命令均支持 `--json` 输出。

## Space 钱包

**Space 钱包**为单个 Space 提供独立共享资金池，用于在成员使用该 Space 时统一支付 Cohub 费用，而不消耗成员个人余额。Space 钱包与 Space 商务相互独立。

入口位于 **Space 设置 → Space 钱包**（`/spaces/<spaceId>/wallet`）。

### 扣费与回退规则

- **整笔扣费、钱包优先，不支持拆分支付：** Space 内的每笔费用都由一个账户整笔支付。Space 钱包能覆盖整笔费用时由钱包支付；否则，发起用户的个人余额仍为正时由个人支付；个人余额也无法支付时，由 Space 钱包支付，钱包可能短暂变为负数。
- **钱包最低余额：** Space 钱包余额不低于 **$0.50** 时，才能用它发起新的用量。Space 钱包和个人余额都无法继续支付时，正在运行的任务会停止，所以透支只限于已经发出的请求。
- **Space 钱包不套用个人订阅折扣：** 依赖个人权益的订阅折扣仅对个人账单生效，Space 钱包按公开价或活动价结算。若个人权益已使该次用量为免费，则不会路由到 Space 钱包。
- **异常扣费不转扣另一账户：** 扣费超时或出错时，不会改扣另一个账户。Chat 用量会对同一账户重试，其他用量会记录日志，等待核对。
- **不可提现且不授予权限：** 充入 Space 钱包的资金不可提现，向某个 Space 助力也不会获得该 Space 的成员身份或访问权限。

### 充值方式与限制

| 方式 | 入口 | 规则与限制 |
| --- | --- | --- |
| **划转个人余额（档位或自定义金额）** | **Space 钱包**（`/spaces/<spaceId>/wallet`）、`/spaces/<spaceId>/fund` 或 `cohub spaces wallet transfer` | 将**付费**个人余额（购买和订阅获得的额度）划入 Space 钱包，仅支持 **$1 至 $5,000** 的整数美元。自定义金额（**其他金额**）仅支持余额支付。免费额度与活动额度不可划转（随充值包附赠的额度计入已购额度），划转不可撤回。 |
| **在线支付（目录档位）** | **Space 钱包**、`/spaces/<spaceId>/fund` 或 `cohub spaces wallet recharge` | 通过在线结账购买一次性钱包充值档位（无额外赠送额度）。在网页端选择档位时，若你的可转余额足以覆盖该档位，默认优先余额支付，也可点击 **改为在线支付**。 |
| **公开助力** | `/spaces/<spaceId>/fund` 或已发布 App 顶栏的 **助力** 按钮 | 当 Space 主持者开启 **公开助力** 后，任何已登录用户都可为该钱包充值；但查看钱包余额与明细仍限于拥有 `space.view` 权限的用户。通过 App 的 **助力** 按钮划转的余额，会在钱包明细中显示来自哪个 App。 |

你的**可转余额**按 `min(剩余付费额度, 累计保留的付费额度 − 净已划转额度, 净余额)` 计算。付费额度指一次性购买和已付费订阅周期发放的额度；已过期的订阅周期只计入其中实际用掉的部分。余额划转仅允许用户本人登录会话发起，Agent 执行令牌与 App 会话无法调用。

若划转中途中断并返回 `processing`，后台恢复任务会自动继续入账，或将未入账部分按原额度类型与有效期退回你的个人余额。

### 权限矩阵

| 操作 | 所需权限 / 角色 |
| --- | --- |
| 查看 Space 钱包余额、充值目录与活动明细 | 已登录且具备 `space.view`（Host、Builder 或 Guest） |
| 在线充值或划转个人余额 | 已登录且具备 `space.view`，或已开启 **公开助力** 时的任意已登录用户（划转还需直接用户登录会话） |
| 开启或关闭 **公开助力**（`fundingEnabled`） | Space **Host**（`space.edit`） |

### 在 CLI 中管理 Space 钱包

```bash
cohub -s <space> spaces wallet balance
cohub -s <space> spaces wallet funding            # 查看充值档位、公开助力状态与你的可转余额
cohub -s <space> spaces wallet catalog
cohub -s <space> spaces wallet transfer 50        # 从付费个人余额划转整数美元（$1-$5,000）
cohub -s <space> spaces wallet transfer-status <request-uuid>
cohub -s <space> spaces wallet recharge <product-key>
cohub -s <space> spaces wallet confirm <request-uuid>
cohub -s <space> spaces wallet public-funding on  # on | off（仅 Host）
cohub -s <space> spaces wallet activity --json
```

当 `transfer` 或 `recharge` 遇到网络超时或 5xx 导致结果未知时，CLI 会打印带 `--request-id <uuid>` 的重试命令。复用同一个 UUID 会继续原有划转或订单，不会重复扣款。

**助力榜**按实际到账金额排序，默认显示最近 30 天的前 5 位支持者。可切换最近 7 天或累计，展开查看每笔金额和时间。只有具备 `space.view` 权限的登录用户能查看榜单。公开助力页面只向本人显示自己的累计助力。

```bash
cohub -s <space> spaces wallet contributions --period all --limit 5
cohub -s <space> spaces wallet contributions --peer-id <user-id>
```

## 赠送与助力

**设置 → 账单 → 赠送与助力**（`/settings/billing?tab=gifts`）按用户和 Space 汇总你送出的礼物和助力。选择「我收到的」查看别人送给你的礼品卡，不包含你管理的 Space 收到的助力。礼品卡按领取时间统计，等待领取、已撤回或已退回的不计入。统计可能稍晚于余额更新。

```bash
cohub me contributions --period 30d
cohub me contributions --filter space --period all
cohub me contributions --received --period 7d
```

## 礼物与礼品卡

在**礼品卡**页面（`/gifts`）把付费余额送给别人，**设置 → 账单 → 赠送与助力**和定价页也有入口。选一个金额，可选写一句留言，再选择发送方式：

| 发送方式 | 结果 |
| --- | --- |
| **生成链接** | 生成礼品卡链接（`/gifts/<id>#<code>`）。最先打开并登录的人可以把它领进自己的余额。被领取之前，你可以在**设置 → 账单 → 赠送与助力 → 我送出的礼品卡**里再次复制链接，或**撤回**：金额按原路退回，保留原有的有效期。礼品卡不会过期。 |
| **直接给某个用户** | 按用户名把金额直接打进对方的余额，对方会按自己的设置收到收件箱、推送和邮件通知。 |

规则：

- **能送多少：**礼物和 Space 钱包转入共用同一份可转出的付费余额（购买和订阅获得的额度）。余额不够时，页面会提供银行卡支付；付款金额先进入你的余额，再从中生成礼物。
- **对方得到什么：**领取后是对方账户里的已购余额，任何模型、App 和 Space 都能用。领取礼物不算付款，不会触发邀请奖励。
- **账单流水：**每份礼物都会在余额流水中显示为**送出礼物**、**收到礼物**或**礼物退回**（你撤回礼物，或礼物没能完成而自动退回时）。
- **会话要求：**生成和撤回礼物需要用户本人直接登录的会话，与余额转入相同。

```bash
cohub gifts tiers                              # 可选金额与可送出的余额
cohub gifts send 20 --message "生日快乐"        # 生成礼品卡链接
cohub gifts send 20 --to alice                 # 直接送给 @alice
cohub gifts ls                                 # 你送出的礼物，以及还在等待领取的链接
cohub gifts claim "https://cohub.live/gifts/<id>#<code>"
cohub gifts reclaim <id>
```

如果 `send` 以不确定的错误结束，用输出中的 `--request-id <uuid>` 重试；同一个 ID 不会重复扣款。

## Space 商务与 App 商业化

**Space 商务**为单个 Space 建立独立的产品目录与订单账本，用于在 Space 内已发布的 App 中售卖一次性产品并授予访问权益或可消耗积分。

### 前置条件与初始化

- **角色要求：** 查看（`space.commerce.view`）与管理（`space.commerce.manage`）商务均需要 Space **Host** 角色。
- **方案要求：** 初始化与管理 Space 商务需要 **Max** 方案（`space.commerce` 权益）。
- **网页端入口：** 打开 **Space 设置 → 商务**（`/spaces/<spaceId>/settings/commerce`），点击 **设置** 完成当前 Space 的一次性初始化。

### 权益、产品与不可变约束

Space 商务由两类对象组成：

1. **权益（Benefits）**——买家购买后获得的能力：
   - **功能权益（`feature`）：** 用于控制访问权限，可附带扁平 JSON 元数据（值为字符串、数字或布尔值）。创建后仍可修改名称、描述、状态（`active` / `archived`，归档后不可恢复）与元数据。
   - **积分权益（`credits`）：** 归属当前 Space 的可消耗整数积分（`amount` ≥ 1），可选过期天数（`expiresInDays` ≥ 1）。创建后类型、积分数量与有效期**不可修改**。
2. **产品（Products）**——买家在结账页购买的商品：
   - 仅支持美元一次性付费，最低 **$0.50**（最多两位小数）。
   - 可选 **包含 Cohub 余额**（`--cohub-balance-usd`）：整数美元，范围 **$1** 至产品售价，购买后会直接充入买家的平台个人余额。对应的 Cohub 余额权益由平台自动托管，不能手动编辑、绑定或解绑。
   - **不可变字段：** 系统 Key（`productKey`）、售价（`amountUsd`）与包含的 Cohub 余额在**创建后均不可修改**。需要调价或变更附带余额时，请归档旧产品并新建带版本的新产品（如 `pro_pack_v2`）。
   - **可修改字段：** 名称、描述、状态（`draft`、`active`、`archived`）与可见性（`public`、`private`）。草稿（`draft`）产品对买家不可见，可在此状态下配置并绑定或解绑权益；归档（`archived`）产品或权益后不可恢复。

将已启用的权益绑定到草稿或已启用的产品，待产品启用后买家完成支付即可立刻生效。

### 与已发布 App 关联

同一 Space 下的已发布 App 可直接按 `productKey` 解析并售卖该 Space 的公开生效产品，无需额外建立关联表。在 App 代码中通过 `client.app.commerce` 解析产品、读取 `getEntitlements()`、发起 `purchase({ productKey })`、核对订单并调用 `consumeCredits()`，详见 [App 开发](/zh/docs/developers/apps)。

### 在 CLI 中管理 Space 商务与 App 商业化

管理 Space 商务目录（`cohub -s <space> spaces commerce`）：

```bash
cohub -s <space> spaces commerce setup

cohub -s <space> spaces commerce benefits create --name "Pro Access" --type feature --metadata-json '{"enabled":true}'
cohub -s <space> spaces commerce benefits create --name "100 Runs" --type credits --amount 100 --expires-in-days 30
cohub -s <space> spaces commerce benefits list
cohub -s <space> spaces commerce benefits update --benefit-key <key> --name "Pro Access Plus"
cohub -s <space> spaces commerce benefits archive --benefit-key <key> --yes

cohub -s <space> spaces commerce products create --name "Starter Pack" --amount-usd 9.99 --status active --visibility public
cohub -s <space> spaces commerce products create --name "Bundle" --amount-usd 10 --cohub-balance-usd 5
cohub -s <space> spaces commerce products list
cohub -s <space> spaces commerce products update --product-key <key> --description "Updated summary"
cohub -s <space> spaces commerce products archive --product-key <key> --yes

cohub -s <space> spaces commerce bind --product-key <product-key> --benefit-key <benefit-key>
cohub -s <space> spaces commerce unbind --product-key <product-key> --benefit-key <benefit-key> --yes
cohub -s <space> spaces commerce orders list --page 1 --limit 20
```

针对已发布 App 查询或测试商业化接口（`cohub apps commerce`）：

```bash
cohub apps commerce products resolve --app-id <app-id> --product-key <product-key>
cohub apps commerce entitlements --app-id <app-id>
cohub apps commerce credits consume --app-id <app-id> --amount 10 --reason "Run generation"
cohub apps commerce purchase --app-id <app-id> --product-key <product-key>
cohub apps commerce orders get --app-id <app-id> --order-id <order-id>
```

在 App Action 内执行时，`--app-id` 默认使用当前 App ID。

## 边界与常见错误

| 现象或错误 | 原因与处理方式 |
| --- | --- |
| Space 钱包有余额，但仍扣了个人余额 | Space 钱包仅在余额足以覆盖**整笔费用**时支付，且不享受个人订阅折扣；否则由仍为正数的个人余额支付。请先将 Space 钱包余额充至高于整笔费用。 |
| 个人余额足够，但划转提示可转余额不足 | 仅支持划转**付费**余额，即购买和订阅获得的额度（`$1–$5,000` 整数美元）；免费发放额度与活动额度不可划入 Space 钱包。 |
| 在 Sandbox 或 Agent 中运行 `cohub spaces wallet transfer` 报 `transfer_forbidden` | 余额划转要求直接用户登录会话，不接受 Agent 执行令牌或 App 会话。请在用户终端取消 `COHUB_EXECUTION_TOKEN` 并执行 `cohub auth login` 后重试。 |
| 划转或钱包结账超时、报 5xx 错误 | 使用 CLI 输出的 `--request-id <uuid>` 重试同一笔请求，或用 `cohub spaces wallet transfer-status <uuid>` / `confirm <uuid>` 查询状态；未入账的划转余额会自动退回个人账户。 |
| 钱包充值不可用（`wallet_business_unavailable` 或 `wallet_unsupported_credits`） | 当前部署未配置独立的 Space 钱包账单业务，或钱包内存在非已购/全局额度；此时用量会照常走个人账单，需由部署方修正配置。 |
| **Space 设置 → 商务**提示 **管理商务需要 Max 方案**，或 CLI 报 402/403 | 管理 Space 商务同时需要 Space **Host** 角色（`space.commerce.manage`）与有效的 **Max** 方案（`space.commerce` 权益）。 |
| 无法修改产品售价、附带 Cohub 余额或积分权益数量 | 售价、附带 Cohub 余额以及积分权益的数量与有效期在创建后均不可修改；请归档旧项并创建新版本。 |
| 在已归档产品上绑定或解绑权益失败，或编辑 Cohub 余额权益报 403 | 已归档的产品与权益为只读终态，存在有效履约承诺的产品也不可解绑权益；平台托管的 Cohub 余额权益禁止手动绑定、解绑或修改。 |
| `cohub apps commerce` 报 `app not found` 或权限不足 | App 商业化接口仅适用于**已发布**的 App；若 App 可见性为 `space`，调用者还需具备该 Space 的 `space.view` 权限。 |

## 下一步

- [BYOK](/zh/docs/account/byok) —— 使用自有 API key 或模型订阅运行对话而不消耗 Cohub 余额
- [Apps](/zh/docs/create/apps) —— 发布 App 与配置可见性，启用商业化产品与公开助力按钮
- [App 开发](/zh/docs/developers/apps) —— 在 App 代码中接入 `client.app.commerce` 结账、权益与积分消耗
- [成员、邀请与权限](/zh/docs/collaborate/members-and-access) —— 了解控制钱包与商务权限的 Space 角色（Host / Builder / Guest）
- [CLI](/zh/docs/developers/cli) —— `cohub me`、`cohub spaces` 与 `cohub apps` 完整命令参考
