-- 回滚 692_room_category_hotel_type.sql：去掉客房房型挂的客房房型。
-- 这一列只决定以后建房、移房时挂哪个客房房型，已经建好的客房房间（rooms.room_type_id）不受影响；删掉以后要在「房间 → 客房」里手工挂。
DROP INDEX IF EXISTS room_categories_hotel_room_type_idx;
ALTER TABLE room_categories DROP CONSTRAINT IF EXISTS room_categories_hotel_room_type_check;
ALTER TABLE room_categories DROP CONSTRAINT IF EXISTS room_categories_hotel_room_type_id_fkey;
ALTER TABLE room_categories DROP COLUMN hotel_room_type_id;
DELETE FROM schema_migrations WHERE version = '692_room_category_hotel_type.sql';
