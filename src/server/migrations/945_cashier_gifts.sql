-- 按摩礼遇与水吧赠饮（店主 2026-12-12 至 12-13，AY1–AY15、WG1–WG8，docs/CASHIER_GIFTS.md）：
--   · service_items 加「参与水吧赠送」water_gift（默认 true，WG5）：水吧出品口的收费菜品勾上的才送；后台「菜品管理」里能取消。只对水吧的菜有意义，别的菜照存不用。
--   · bill_line_discounts.rule 加 water_gift（水吧赠饮：门票客人每 2 小时免一杯，取代 8.2.19 的 first_cup，以前记的 first_cup 照旧在）
--     与 massage_gift（按摩礼遇：结账时门票那一行减掉的裸票价）。都在当时的约束上追加（读出原表达式再 OR，同 854、876、878），先 NOT VALID，946 再校验。
-- 只加列、只放宽约束，不改已有数据，不加操作编号类型。
-- 回滚：先 docs/rollback/946_cashier_gifts_validate.down.sql，再 docs/rollback/945_cashier_gifts.down.sql。
ALTER TABLE service_items ADD COLUMN IF NOT EXISTS water_gift boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN service_items.water_gift IS '参与水吧赠送（WG5，迁移 945）：水吧出品口的收费菜品勾上的，门票客人每 2 小时免一杯时算它；默认 true，别的出品口的菜不看它';

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'bill_line_discounts'::regclass AND conname = 'bill_line_discounts_rule_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原 bill_line_discounts_rule_check 约束不存在'; END IF;
  IF position('''water_gift''' IN expression) = 0 THEN
    ALTER TABLE bill_line_discounts DROP CONSTRAINT bill_line_discounts_rule_check;
    EXECUTE format('ALTER TABLE bill_line_discounts ADD CONSTRAINT bill_line_discounts_rule_check CHECK ((%s) OR rule = ''water_gift'') NOT VALID', expression);
  END IF;
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'bill_line_discounts'::regclass AND conname = 'bill_line_discounts_rule_check';
  IF position('''massage_gift''' IN expression) = 0 THEN
    ALTER TABLE bill_line_discounts DROP CONSTRAINT bill_line_discounts_rule_check;
    EXECUTE format('ALTER TABLE bill_line_discounts ADD CONSTRAINT bill_line_discounts_rule_check CHECK ((%s) OR rule = ''massage_gift'') NOT VALID', expression);
  END IF;
END $$;
COMMENT ON COLUMN bill_line_discounts.rule IS '8.2.8：系统按规则打的自动折扣（档 auto）是哪条规则：included_meal 含餐、buffet 自助、first_cup 首杯赠（8.2.19，945 起不再记）、round_off 手牌结账自动抹零（迁移 854）、play_pass 随门票结的娱乐与新生乐园门票（迁移 878）、group_package 团队套餐内用掉的明细（迁移 876）、water_gift 水吧赠饮、massage_gift 按摩礼遇减掉的门票（迁移 945）；人工打的为空';
