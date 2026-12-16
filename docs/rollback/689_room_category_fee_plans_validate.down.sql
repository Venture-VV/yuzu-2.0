-- 回滚 689_room_category_fee_plans_validate.sql：VALIDATE 不用撤，只删登记（688 的回滚会连约束一起删）。先回滚它，再回滚 688。
DELETE FROM schema_migrations WHERE version = '689_room_category_fee_plans_validate.sql';
