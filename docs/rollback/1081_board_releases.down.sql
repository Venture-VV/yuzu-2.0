-- 仅限从未登记版本的空库，先停写并备份。已有历史的实例保留表并回退应用。
BEGIN;
LOCK TABLE board_releases, op_fences IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE expression text;
BEGIN
 IF EXISTS (SELECT 1 FROM board_releases) OR EXISTS (SELECT 1 FROM op_fences WHERE op_type='board_release') THEN
   RAISE EXCEPTION '已有看板记录或作废记录，禁止删表，请保留历史并回退应用';
 END IF;
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expression FROM pg_constraint WHERE conrelid='op_fences'::regclass AND conname='op_fences_op_type_check';
 expression := replace(expression, ' OR (op_type = ''board_release''::text)', '');
 IF position('''board_release''' IN expression)>0 THEN RAISE EXCEPTION '作废约束已有变动，请核对'; END IF;
 ALTER TABLE op_fences DROP CONSTRAINT op_fences_op_type_check;
 EXECUTE format('ALTER TABLE op_fences ADD CONSTRAINT op_fences_op_type_check CHECK (%s)',expression);
END $$;
DROP TABLE board_releases;
DELETE FROM schema_migrations WHERE version='1081_board_releases.sql';
COMMIT;
