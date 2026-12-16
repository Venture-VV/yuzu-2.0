-- 回滚 690_room_category_wormhole.sql：房型种类换回原来的四种（技师服务房、开房计时房、客房、休息大厅）。
-- 已经有房型的种类是虫洞的中止：先在「房间 → 房型与房价」把它改成休息大厅（再把它的业态写进「房间 → 规则」的「虫洞位的业态」），然后回滚。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_categories WHERE source = 'wormhole') THEN
    RAISE EXCEPTION '已经有房型的种类是虫洞，回滚前请先把它们改成休息大厅';
  END IF;
END $$;
ALTER TABLE room_categories DROP CONSTRAINT room_categories_source_check;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_source_check CHECK (source IN ('service', 'party', 'hotel', 'hall'));
COMMENT ON COLUMN room_categories.source IS NULL;
DELETE FROM schema_migrations WHERE version = '690_room_category_wormhole.sql';
