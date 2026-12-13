---
name: yuzu-charge-rule
description: 柚子 yuzu 加或改影响「客人付多少钱」的规则之前用——票种时长与档位、畅玩券、随门票结（挂账时折成 0、结账时再定）、房费（按晚、按时间、同房加人、先走后走）、包房套餐、预付与押金、团队分账：先列全这条规则的每个算钱入口（结账、F12 预览、退房、自动转待清、团队先离场、分次挂账、转单），每个入口各算一遍对照，再写分次挂 vs 一次挂、先走 vs 后走、预览 vs 入账、挂账后改规则的对照用例，最后接 `cli check` 的账单一致性自检。规矩原文在可靠性清单 R34、R36、R39 与各规则的设计文档，这里只给做的先后与踩过的坑。不用于加锁、操作编号、结果待确认（用 `yuzu-write-path`）、迁移（用 `yuzu-migration`）、只改金额的显示样式（用 `yuzu-ui`）。
---

# 改「收多少钱」的规则

店主 2026-12-13 采纳的周检推荐（台账 #467）。依据：`docs/VERIFICATION.md` 第 6 节近 4 周有 7 条少收或与明细不符（畅玩券分次挂少收、关开关后全免、同房加人后走的房费 0、房费自检不认新表、「留下 · 先付」大字少算……），共同的根子是**只改了报问题的那一个入口**。规矩不在这里抄：原文在可靠性清单 R34「同一条规则的每个入口」、R36「页面算的和入账的是同一个数」、R39「挂账时折成 0、结账时再定」（`scripts/reliability.config.mjs`），两边不一致以原文为准。

## 1. 开工先读

1. 这条规则的设计文档：票种 `docs/TICKET_PICK.md`、畅玩券 `docs/PLAY_PASS.md`、房费 `docs/CRM_ROOM_FLOW.md`（第 37 节起）、价目 `docs/PRICE_CATALOG.md`、收银台 `docs/CASHIER_REVAMP.md`；还没定的走 `docs/PENDING_DECISIONS.md`（`AGENTS.md`「开发约定」）。
2. `docs/VERIFICATION.md` 第 6 节按规则名（畅玩、房费、票、预付）`grep` 一遍，看同一条规则以前漏过哪个入口。
3. 算法在哪：同一个数只许有一份算法，放 `src/shared/`（票种 `src/shared/ticket-pick.ts`、畅玩券 `src/shared/play-pass.ts`、结账 `src/shared/checkout.ts`）。页面、打印、服务端各写一份就是 R36 的坑。

## 2. 列全算钱入口（写进 PR 说明「同类入口查过哪些」）

先 `grep` 规则的函数名找出所有调用方，再对照下面这张表，一个不落：

| 入口                           | 在哪                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 挂账（一次挂、分几次挂）       | `src/server/modules/frontdesk/bills.ts` 的 `postChargesTx`                                                                        |
| 转单、拆行                     | 同文件 `moveLines`（顺着 `bill_line_moves` 找回最初那一行）、`src/server/modules/frontdesk/line-split.ts`                         |
| F12 预览 / 结账核对            | `src/server/modules/frontdesk/checkout-preview.ts` 的 `previewCheckout`                                                           |
| 结账入账                       | `src/server/modules/frontdesk/checkout.ts`、`checkout-charges.ts`                                                                 |
| 预付、押金                     | `src/server/modules/frontdesk/prepay.ts` 的 `prepayQuote`、`tag-deposits.ts`                                                      |
| 团队先离场、分账               | `src/server/modules/frontdesk/team-leave.ts`（`teamSplitOf`）                                                                     |
| 房费：退房、自动转待清、收银台 | `src/server/modules/room-center-fees.ts` 的 `quoteRoomFee`、`cashierRoomFees`，调用方 `room-center-ops.ts`、`room-center-auto.ts` |
| 页面与打印                     | `src/client/features/frontline/`（收银台底部大字、小票）、`src/client/features/print/`（预结单、预付单）                          |
| 报表与自检                     | `src/server/modules/frontdesk/checks.ts`（`cli check`）                                                                           |

## 3. 每个入口各算一遍

1. 挑一组固定数字（票价、时长、份数、入住时刻），手算出应收，写在 PR 说明里。
2. 每个入口都拿这组数字算，结果必须一样；不一样的先修到一样，再往下写。
3. 折成 0 的行（`insertAutoDiscount`）：结账时**不以此刻规则生效为前提**读它（R39，照 `src/server/modules/play-pass-data.ts` 的 `loadPlayActivity`）。
4. 新记了一种收费记录（新表、新的明细种类）：同时改 `checks.ts` 的对应自检，让它认得新记录（12-12 的坑：房费记进 `room_fee_charges`，自检只认旧表，所有升级门禁被拦）。

## 4. 对照用例（去掉修复要能变红）

| 对照                                               | 断言                       | 照这份写                                                                       |
| -------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------ |
| 分几次各挂一份 vs 一次挂两份                       | 应收一样                   | `tests/play-pass.test.ts`「各挂一份」                                          |
| 转单前 vs 转单后                                   | 两人合计不变               | `tests/play-pass.test.ts`「A 的转给 B」                                        |
| 先走的结账 vs 后走的结账；先点退房 vs 直接到收银台 | 整段只收一次、不漏后来者   | `tests/room-desk-1211.test.ts`                                                 |
| F12 预览 / 页面大字 vs 入账                        | 同一个数                   | `tests/cashier-characterization.test.ts`、`e2e/frontline-cashier-stay.spec.ts` |
| 挂账以后关开关、改价、停用再结账                   | 照价收或按已记的定，不全免 | `tests/play-pass.test.ts`「已随门票结、结账前规则变了」                        |
| 结账、退房以后跑自检                               | 自检全过                   | `tests/futian-1126.test.ts`「FT-10」                                           |
| 分账加总                                           | 每人加起来 = 总额          | `tests/money-properties.test.ts`（属性用例）                                   |

快测 `npx vitest run tests/<这次的>.test.ts`；只动纯函数的先跑 `npm run test:unit`。

## 5. 收尾

1. `npm run check:reliability` 命中的 R34、R36、R39 逐条核对，写进 PR 说明，「同类入口查过哪些」照第 2 节那张表写。
2. 金额变了的特征化用例（`tests/cashier-characterization.test.ts`）要说得出为什么变，不是改到绿为止。
3. 规则的默认值没定的标「待确认」、记进 `docs/PENDING_DECISIONS.md`；然后照 `yuzu-review` 交 PR。

## 6. 不许

- 只修报问题的那个入口；页面、打印另写一份算法。
- 用浮点数算钱；为了变绿改特征化用例的金额、放宽断言（`AGENTS.md`「验证规则」第 5 条）。
- 在试用库、正式库上试结账（`AGENTS.md`「环境隔离」）。
