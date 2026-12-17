-- yuzu:no-transaction
-- 996_technician_extra_kinds.sql 的 CHECK 校验（新列旧行都是空数组，校验很快）。
-- 风险已知：新列只有默认值，VALIDATE 不会失败。
-- 回滚：docs/rollback/997_technician_extra_kinds_validate.down.sql。

ALTER TABLE technicians VALIDATE CONSTRAINT technicians_extra_kinds_check;
