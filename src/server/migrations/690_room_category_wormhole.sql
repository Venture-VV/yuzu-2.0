-- 房间开房计费与后台归一第 2 批 2d「房型种类加虫洞」（店主 2026-12-15 FJ3、FJ21，设计见 docs/ROOM_BILLING_1215.md 第 3.1 节）：
-- 房型的种类（room_categories.source）在技师服务房 service、开房计时房 party、客房 hotel、休息大厅 hall 之外加「虫洞」wormhole。
-- 种类是虫洞的房型里的业态都算虫洞位（不派技师、不点单、有清洁时段）；原来「房间 → 规则」里「虫洞位的业态」清单照旧算，第 4 批再去掉。
-- 读出当时的约束表达式再 OR 上新种类，不照旧名单重建；新约束先 NOT VALID，691 再 VALIDATE。
-- 风险已知：只放宽一条 CHECK（多认一种取值），不改已有数据，原有的行都满足新约束。
-- 回滚：先 docs/rollback/691_room_category_wormhole_validate.down.sql，再 docs/rollback/690_room_category_wormhole.down.sql。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'room_categories'::regclass AND conname = 'room_categories_source_check';
  IF expression IS NULL THEN RAISE EXCEPTION '房型种类的约束 room_categories_source_check 不存在'; END IF;
  ALTER TABLE room_categories DROP CONSTRAINT room_categories_source_check;
  EXECUTE format('ALTER TABLE room_categories ADD CONSTRAINT room_categories_source_check CHECK ((%s) OR source = %L) NOT VALID', expression, 'wormhole');
END $$;

COMMENT ON COLUMN room_categories.source IS '房型种类：service 技师服务房 / party 开房计时房 / hotel 客房 / hall 休息大厅 / wormhole 虫洞（690 起）';
