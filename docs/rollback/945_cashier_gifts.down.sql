-- 回滚 945_cashier_gifts.sql（按摩礼遇与水吧赠饮，店主 2026-12-13）。先回滚 946；先停服务、先备份；只在回到这一版以前的版本时执行。
-- 已经记过水吧赠饮或按摩礼遇的折扣时中止：单项打折记录只追加、不能删、不能改规则，旧版不认这两种。
-- 「参与水吧赠送」那一列直接删掉（旧版不读它；后台取消过的勾选随之丢掉，回到这一版时重新勾）。
-- 约束改回以后在同一个事务里校验（VALIDATE），回滚完与 946 校验过的状态一样，不留 NOT VALID。
BEGIN;
DO $$
DECLARE expression text;
BEGIN
  IF EXISTS (SELECT 1 FROM bill_line_discounts WHERE rule IN ('water_gift', 'massage_gift')) THEN
    RAISE EXCEPTION '已经记过水吧赠饮或按摩礼遇的折扣，不能回滚 945（单项打折记录不能删、不能改规则）';
  END IF;
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'bill_line_discounts'::regclass AND conname = 'bill_line_discounts_rule_check';
  IF expression IS NOT NULL THEN
    expression := replace(expression, ' OR (rule = ''massage_gift''::text)', '');
    expression := replace(expression, ' OR (rule = ''water_gift''::text)', '');
    ALTER TABLE bill_line_discounts DROP CONSTRAINT bill_line_discounts_rule_check;
    EXECUTE format('ALTER TABLE bill_line_discounts ADD CONSTRAINT bill_line_discounts_rule_check CHECK (%s) NOT VALID', expression);
    ALTER TABLE bill_line_discounts VALIDATE CONSTRAINT bill_line_discounts_rule_check;
  END IF;
END $$;
ALTER TABLE service_items DROP COLUMN IF EXISTS water_gift;
COMMENT ON COLUMN bill_line_discounts.rule IS '8.2.8：系统按规则打的自动折扣（档 auto）是哪条规则：included_meal 含餐、buffet 自助、first_cup 首杯赠、round_off 手牌结账自动抹零（迁移 854）、play_pass 随门票结的娱乐与新生乐园门票（迁移 878）、group_package 团队套餐内用掉的明细（迁移 876）；人工打的为空';
DELETE FROM schema_migrations WHERE version = '945_cashier_gifts.sql';
COMMIT;
