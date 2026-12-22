-- yuzu:no-transaction
-- 1072_tech_0to1_core.sql 外键与 CHECK 约束后置校验。
-- 风险已知：1072 新增列为空值或放宽既有上限，VALIDATE 仅加 SHARE UPDATE EXCLUSIVE 锁，不阻塞业务读写。
-- 回滚：docs/rollback/1073_tech_0to1_core_validate.down.sql。

ALTER TABLE technician_shifts VALIDATE CONSTRAINT technician_shifts_oa_shift_fk;
ALTER TABLE technician_leaves VALIDATE CONSTRAINT technician_leaves_range_check;
ALTER TABLE oa_attendance_covers VALIDATE CONSTRAINT oa_attendance_covers_tech_leave_fk;
ALTER TABLE oa_attendance_covers VALIDATE CONSTRAINT oa_attendance_covers_source_check;
ALTER TABLE oa_attendance_covers VALIDATE CONSTRAINT oa_attendance_covers_leave_type_check;
