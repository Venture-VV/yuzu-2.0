-- 回滚 954_receipt_measure_unit_validate.sql（收货的自定义单位）：只校验过约束，没有要撤的东西（约束随 953 的回滚一起处理）；先回滚它，再回滚 953。
DELETE FROM schema_migrations WHERE version = '954_receipt_measure_unit_validate.sql';
