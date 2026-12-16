-- 房间开房计费与后台归一第 2 批 2e「客房房型对上客房房价、客房房间自动挂接」（店主 2026-12-15 FJ23、FJ28，设计见 docs/ROOM_BILLING_1215.md 第 10 节）：
-- 客房这一类的房型（room_categories.source = 'hotel'，例如「客房 · 小房间」「客房 · 大房间」）挂一个客房房型（024 的 room_types，带每晚房价）。
-- 「新房费计价」打开以前客房照旧按 room_types 收：在这个房型下批量建的客房自动建客房房间并挂上它；房间移到这个房型时房间的客房房型跟着改；
-- 对不上的（房间挂的客房房型与房型上选的不一样）在后台列出来。第 3 批按房型收费以后只用来列旧数据，第 4 批随手工挂接一起去掉。
-- 外键、CHECK 先 NOT VALID，693 再 VALIDATE；外键建索引（房型一家店几十行，不用 CONCURRENTLY）。
-- 风险已知：只加一列（可空、默认空）和约束，不改已有数据；原有的行这一列都是空，满足新约束。
-- 回滚：先 docs/rollback/693_room_category_hotel_type_validate.down.sql，再 docs/rollback/692_room_category_hotel_type.down.sql。

ALTER TABLE room_categories ADD COLUMN hotel_room_type_id bigint;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_hotel_room_type_id_fkey FOREIGN KEY (hotel_room_type_id) REFERENCES room_types (id) NOT VALID;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_hotel_room_type_check CHECK (hotel_room_type_id IS NULL OR source = 'hotel') NOT VALID;
CREATE INDEX room_categories_hotel_room_type_idx ON room_categories (hotel_room_type_id) WHERE hotel_room_type_id IS NOT NULL;

COMMENT ON COLUMN room_categories.hotel_room_type_id IS '客房这一类的房型挂的客房房型（room_types）：「新房费计价」打开以前，这个房型下的客房按它收、建房时挂它（692 起，第 2 批 2e）';
