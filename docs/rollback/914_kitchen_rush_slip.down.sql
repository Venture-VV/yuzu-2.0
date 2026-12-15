-- 回滚 914_kitchen_rush_slip.sql（菜品 SKU 表第 2 批 2c）：厨房小单的 rush（催单）种类收回。先回滚 915，再回滚这一份。
-- 厨房单只追加、不删：已经登记过催单小单的库，种类约束保持放宽（只发一条提示）。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM kitchen_tickets WHERE change_kind = 'rush') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'kitchen_tickets'::regclass AND conname = 'kitchen_tickets_kind_check';
    ALTER TABLE kitchen_tickets DROP CONSTRAINT kitchen_tickets_kind_check;
    EXECUTE format('ALTER TABLE kitchen_tickets ADD CONSTRAINT kitchen_tickets_kind_check CHECK (%s)', replace(expression, ', ''rush''::text]', ']'));
  ELSE
    RAISE NOTICE '已有催单小单，kitchen_tickets_kind_check 保持放行 rush';
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '914_kitchen_rush_slip.sql';
