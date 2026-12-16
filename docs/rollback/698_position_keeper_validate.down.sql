-- 回滚 698_position_keeper_validate.sql：只校验过约束，不用撤。先回滚 699、再回滚它，最后回滚 697。
DELETE FROM schema_migrations WHERE version = '698_position_keeper_validate.sql';
