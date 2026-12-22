-- 防并发第一期：重复下单提醒（店主 2026-12-22，docs/PENDING_DECISIONS.md「防并发」BK7）：
--   · 账单明细记下是哪一处登录挂的（posted_login）。几个人共用一个账号、或同一个账号在两台机器上登录时，
--     只看经办人分不清是不是同一处，提醒「3 分钟内另一处刚点过同样的」要用它；
--   · 存的是登录会话摘要再取的 16 位短标记，认不回登录令牌；系统入账、客人自助、升级前的明细为空。
-- 只给提醒用，不参与计价、对账与权限，所以不进 yuzu_bill_line_guard() 的不可改列清单。
-- 风险已知：只加一个可空列（不重写表），不加约束、不改已有数据；回滚见 docs/rollback/1076_bill_line_login.down.sql。

ALTER TABLE bill_lines ADD COLUMN posted_login text;
COMMENT ON COLUMN bill_lines.posted_login IS '哪一处登录挂的（登录会话的短标记，认不回令牌）：重复下单提醒用来区分同一个账号的两处登录；系统入账、升级前的为空';
