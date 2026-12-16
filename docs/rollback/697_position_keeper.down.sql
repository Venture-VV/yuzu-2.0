-- 回滚 697_position_keeper.sql：员工档案的岗位、岗位表的键收回 finance.keeper（财务部的库管）。先回滚 699、698，再回滚这一份。
-- 还有账号或岗位表用着 finance.keeper 就中止（699 的回滚会先删岗位；有账号用库管的先在后台改掉）。先停服务、先备份。
DO $$
DECLARE
  t record;
  expression text;
  narrowed text;
BEGIN
  IF EXISTS (SELECT 1 FROM staff WHERE position = 'finance.keeper') OR EXISTS (SELECT 1 FROM position_catalog WHERE key = 'finance.keeper') THEN
    RAISE EXCEPTION '还有账号或岗位表用着库管（finance.keeper），先回滚 699、把账号改到别的岗位';
  END IF;
  FOR t IN SELECT * FROM (VALUES ('staff', 'staff_position_check'), ('position_catalog', 'position_catalog_key_check')) AS v (tbl, con) LOOP
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = t.tbl::regclass AND conname = t.con;
    CONTINUE WHEN expression IS NULL OR position('finance.keeper' IN expression) = 0;
    narrowed := regexp_replace(expression, '^\(\((.*)\) OR \("?\w+"? = ''finance\.keeper''::text\)\)$', '\1');
    IF narrowed = expression THEN RAISE EXCEPTION '约束 %.% 不是 697 放宽的样子：%', t.tbl, t.con, expression; END IF;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', t.tbl, t.con);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s))', t.tbl, t.con, narrowed);
  END LOOP;
END $$;
DELETE FROM schema_migrations WHERE version = '697_position_keeper.sql';
