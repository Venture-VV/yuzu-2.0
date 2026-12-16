-- yuzu:no-transaction
-- 692_room_category_hotel_type.sql 的外键与 CHECK 校验（新列原有的行都是空，房型一家店几十行，校验很快）。
-- 风险已知：原有的行 hotel_room_type_id 都是空，VALIDATE 不会失败。
-- 回滚：docs/rollback/693_room_category_hotel_type_validate.down.sql。

ALTER TABLE room_categories VALIDATE CONSTRAINT room_categories_hotel_room_type_id_fkey;
ALTER TABLE room_categories VALIDATE CONSTRAINT room_categories_hotel_room_type_check;
