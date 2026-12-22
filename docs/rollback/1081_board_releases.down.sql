-- 仅限从未登记版本的空库，先停写并备份。已有历史的实例保留表并回退应用。
-- 整段在同一条语句中原子执行，也可由演练事务统一回滚。
DO $$
DECLARE expression text; extra text := ' OR (op_type = ''board_release''::text))';
BEGIN
 LOCK TABLE board_releases, op_fences IN ACCESS EXCLUSIVE MODE;
 IF EXISTS (SELECT 1 FROM schema_migrations WHERE version='1082_board_releases_validate.sql') THEN
   RAISE EXCEPTION '请先回退 1082';
 END IF;
 IF EXISTS (SELECT 1 FROM board_releases) OR EXISTS (SELECT 1 FROM op_fences WHERE op_type='board_release') THEN
   RAISE EXCEPTION '已有看板记录或作废记录，禁止删表，请保留历史并回退应用';
 END IF;
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expression FROM pg_constraint WHERE conrelid='op_fences'::regclass AND conname='op_fences_op_type_check';
 IF right(expression, length(extra)) IS DISTINCT FROM extra THEN RAISE EXCEPTION '作废约束已有变动，请先回退后续迁移'; END IF;
 expression := left(expression, -length(extra)) || ')';
 ALTER TABLE op_fences DROP CONSTRAINT op_fences_op_type_check;
 EXECUTE format('ALTER TABLE op_fences ADD CONSTRAINT op_fences_op_type_check CHECK (%s)',expression);
 DROP TABLE board_releases;
 DELETE FROM schema_migrations WHERE version='1081_board_releases.sql';
END $$;
