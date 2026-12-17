-- 回滚 704_pay_by_leave_op_validate.sql（代付离场）：只校验过约束，没有要撤的东西（约束随 703 的回滚一起改回）；先回滚它，再回滚 703。
DELETE FROM schema_migrations WHERE version = '704_pay_by_leave_op_validate.sql';
