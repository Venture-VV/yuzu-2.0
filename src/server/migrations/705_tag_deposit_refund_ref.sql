-- 非现金押金、预付原路退要登记退款参考号（店主 2026-12-16 DL3「银行卡也要原路退」「微信支付宝也一样」，docs/CASHIER_REVAMP.md 第 10.3 节）：
-- 手工登记的微信、支付宝、银行卡收的押金 / 预付，结账时多出的部分、单独退的整笔，都在 POS 机或商户后台原路退回，
-- 收银员登记那次退款的参考号（退款小票上的参考号或退款单号）。tag_deposits 加 refund_ref，只在从押着改成已退时写；
-- 保护函数（935）只放行「押着 → 已退」这一次改动、已退以后整行不能改，不用换。
-- 风险已知：只加一列带常量默认值的列（PostgreSQL 11 起不重写表）；已有的行都是空串（没登记），不改已有数据。
-- 回滚：docs/rollback/705_tag_deposit_refund_ref.down.sql。
ALTER TABLE tag_deposits ADD COLUMN refund_ref text NOT NULL DEFAULT '';
COMMENT ON COLUMN tag_deposits.refund_ref IS 'DL3（店主 2026-12-16）：手工登记的微信、支付宝、银行卡收的，原路退回时登记的退款参考号（POS 退款小票的参考号或商户后台的退款单号）；结账时多出的部分或单独退的整笔。现金、储值、扫码自动退的为空串';
