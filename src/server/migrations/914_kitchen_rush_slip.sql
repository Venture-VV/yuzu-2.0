-- 菜品 SKU 表第 2 批 2c（店主 2026-12-14「厨房屏先不用」，docs/DISH_SKU_MATRIX.md 第 2 节、docs/PENDING_DECISIONS.md SM22）：
-- 厨房屏停用时催单在档口打一张「催单」小单，厨房小单的种类加 rush。
-- 读出当时的约束表达式，只在小单种类那一份名单里加上 rush（不照 902 的旧名单重建，别的分支加过的条件照样留着）；NOT VALID，915 再 VALIDATE。
-- 风险已知：只放宽小单种类，不改已有数据；表达式里找不到唯一一处小单种类名单就整份失败，不会半截改。回滚：docs/rollback/914_kitchen_rush_slip.down.sql。
DO $$
DECLARE expression text; widened text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'kitchen_tickets'::regclass AND conname = 'kitchen_tickets_kind_check';
  IF expression IS NULL THEN RAISE EXCEPTION '厨房单的种类约束 kitchen_tickets_kind_check 不存在'; END IF;
  IF position('''rush''::text' IN expression) > 0 THEN RETURN; END IF;
  widened := replace(expression, '''urgent''::text, ''fire''::text]', '''urgent''::text, ''fire''::text, ''rush''::text]');
  IF widened = expression OR (length(widened) - length(expression)) <> length(', ''rush''::text') THEN
    RAISE EXCEPTION '厨房单的种类约束里找不到唯一一处小单种类名单：%', expression;
  END IF;
  ALTER TABLE kitchen_tickets DROP CONSTRAINT kitchen_tickets_kind_check;
  EXECUTE format('ALTER TABLE kitchen_tickets ADD CONSTRAINT kitchen_tickets_kind_check CHECK (%s) NOT VALID', widened);
END $$;
