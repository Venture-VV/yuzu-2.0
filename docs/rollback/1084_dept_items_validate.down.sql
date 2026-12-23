-- 回滚 1084_dept_items_validate.sql：只校验过约束，没有要撤的东西；先回滚它，再回滚 1083。
DELETE FROM schema_migrations WHERE version = '1084_dept_items_validate.sql';
