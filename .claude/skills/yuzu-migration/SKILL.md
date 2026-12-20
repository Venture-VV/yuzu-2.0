---
name: yuzu-migration
description: 新增数据库结构、数据、约束或索引迁移时，核对编号、旧版升级、幂等与回滚。不用于修改已发布迁移、实现业务写入或操作在线库。
---

# 加一个迁移

店主 2026-12-12 采纳的周检推荐（台账 #467）。规矩原文在 `AGENTS.md`「开发约定」、`docs/DB_REVIEW_V8147.md`、可靠性清单 R02、R05、R09、R10（`scripts/reliability.config.mjs`），两边不一致以原文为准。

## 1. 先占号，再写文件

0. 号段（店主 2026-12-16，FJ52 / JG23）：新迁移**从 `1000` 起用四位号**（`1000`–`9999`，不以 0 开头），**占号仍去 #384**。迁移按编号数值执行，`1000_` 排在 `993_` 之后；`0999_`、`10000_` 这类写法 `npm run check:migrations` 拒绝。
1. 找号：`ls src/server/migrations | sort -n | tail`，再读 #384 最后一页评论（`gh api 'repos/tiebanyinshi/yuzu-2.0/issues/384/comments?per_page=100&page=N'`），在同一段里接着用没人占、没人用的号。
2. 占号：在 #384 评论，照前面几条的格式——`【主线·开发】占 \`NNNN\`–\`NNNN\`｜主线｜做什么（店主 日期，设计文档）`，末尾署名。要 VALIDATE 的连 `\_validate` 那一份的号一起占。
3. 在 `docs/ROADMAP.md` 第 7 节补一行，然后才用这个号。

## 2. 写迁移

- 文件名 `编号_英文短名.sql`（新号四位，如 `1000_room_price.sql`；短名只用小写字母、数字、下划线）；开头几行注释写做什么、设计文档、`-- 风险已知：`（有的话）与回滚脚本路径（照 `src/server/migrations/990_room_terminal.sql`）。
- **新表**：`COMMENT ON TABLE`，金额列注明「分」；按店分的表加 `store_id bigint NOT NULL DEFAULT yuzu_store()`（会员、钱包、券、价目全公司一套，不分店）。只追加的表（单据、流水、作废登记）照同类表建禁止改删的触发器（`yuzu_forbid_mutation`）。
- **外键与 CHECK**：新外键同时建索引；外键、CHECK 先 `NOT VALID`，`VALIDATE` 放在紧接着的 `_validate` 那一份，第一行写 `-- yuzu:no-transaction`（照 `src/server/migrations/991_room_terminal_validate.sql`）。大表建索引也放在这种不在事务里的迁移里，用 `CREATE INDEX CONCURRENTLY`（规矩在 `src/server/migrate.ts` 开头）。
- **「确认作废」与操作编号加业务类型、岗位加一类**：读出当时的约束表达式再 `OR` 上新类型，不照哪份旧名单重建（写法见 `src/server/migrations/162_customer_workbench.sql` 开头）；代码里在 `src/server/lib/fences.ts` 登记同名类型。几个分支的迁移谁先跑不一定，重建会把别人加的类型冲掉。
- **改已有数据、删列、改类型、加 NOT NULL**：`npm run check:migrations` 会拦，在那一句前写 `-- 风险已知：<怎么保证不丢不错>`，说明要真成立。账本表（单据、流水、明细）已有的行原则上不改（R05）。
- 金额整数分，数量整数（库存千分之一单位）。

## 3. 配套

1. **回滚脚本** `docs/rollback/<迁移>.down.sql`（最近的迁移都有；做法见 `docs/COMMANDS.md` 回滚那一段）。删只追加表的记录要先关它的禁删触发器、删完再打开（`tests/rollback-append-only.test.ts` 查）。
2. **升级用例**：改已有数据的，写 `tests/upgrade-<名>.test.ts`，用 `tests/helpers.ts` 的 `schemaBefore` 先建旧库再升级（照 `tests/upgrade-benefits.test.ts`）。
3. **数据字典**：照 `scripts/gen-data-dictionary.mjs` 开头的命令，在只跑过迁移的空库上重新生成 `docs/DATA_DICTIONARY.md`，不手改（`tests/schema-health.test.ts` 核对）。

## 4. 验证

- 秒级：`npm run check:migrations`（相对 origin/main），`npx vitest run -c vitest.unit.config.ts tests/rollback-append-only.test.ts`。
- 要数据库的快测：`npx vitest run tests/migrations-list.test.ts tests/schema-health.test.ts tests/op-fences-constraint.test.ts` 加这次的升级用例。
- `npm run check:reliability` 命中的 R02、R05、R09、R10 逐条核对，写进 PR 说明；然后照 `yuzu-review` 交 PR。

## 5. 不许

- 改、删、改名已经发布到任何环境的迁移——有问题写新的迁移。
- 用别人占了的号，或没占号就用。
- 为了过 `check:migrations` 写空话的「风险已知」；在试用库、正式库上试跑迁移。
