-- 回滚 693_room_category_hotel_type_validate.sql：VALIDATE 不用撤，只删登记（692 的回滚会连约束一起删）。先回滚它，再回滚 692。
DELETE FROM schema_migrations WHERE version = '693_room_category_hotel_type_validate.sql';
