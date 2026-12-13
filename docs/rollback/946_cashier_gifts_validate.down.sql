-- 回滚 946_cashier_gifts_validate.sql（按摩礼遇与水吧赠饮）：只校验过约束，没有要撤的东西（约束随 945 的回滚一起改回）；先回滚它，再回滚 945。
DELETE FROM schema_migrations WHERE version = '946_cashier_gifts_validate.sql';
