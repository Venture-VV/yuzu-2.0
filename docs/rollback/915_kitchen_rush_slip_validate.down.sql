-- 回滚 915_kitchen_rush_slip_validate.sql（菜品 SKU 表第 2 批 2c）：只校验过约束，不用撤。先回滚它，再回滚 914。
DELETE FROM schema_migrations WHERE version = '915_kitchen_rush_slip_validate.sql';
