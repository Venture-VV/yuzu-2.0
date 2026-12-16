-- 房间第 3 批 3d-3：开瓶费与消费项目「不收服务费」（店主 2026-12-15 FJ26、FJ45，docs/ROOM_BILLING_1215.md 第 6 节）：
--   · service_items 加「不收服务费」no_service_fee（默认 false）：勾上的项目（开瓶费、赔偿费）挂到账上照收，
--     手牌结账、团员结账与桌台结账算服务费时不进基数。结账时按项目现在的勾选算（同丢牌赔偿，服务费在结账时才算）。
--   · 「开瓶费·白酒 / 洋酒 / 红酒」由店主在「价目与套餐 → 消费项目」建（分类写「开瓶费」），这里不建数据。
-- 只加列，不改已有数据、不加约束（所以不另配 VALIDATE 那一份），不加操作编号类型（开瓶费照挂账 bill_post 记）。
-- 号：8.2.13 采购自购那一段（700–709）剩下的，2026-12-16 在 #384 占号。
-- 回滚：docs/rollback/702_item_no_service_fee.down.sql。
ALTER TABLE service_items ADD COLUMN IF NOT EXISTS no_service_fee boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN service_items.no_service_fee IS '不收服务费（FJ26、FJ45，迁移 702）：勾上的项目（开瓶费、赔偿费）照价挂账，手牌结账、团员结账、桌台结账算服务费时不进基数；按结账时的勾选算';
