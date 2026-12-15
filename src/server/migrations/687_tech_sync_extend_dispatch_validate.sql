-- yuzu:no-transaction
-- 验证 686_tech_sync_extend_dispatch.sql 新加的 NOT VALID 约束（不长时间锁表）。

ALTER TABLE bill_lines VALIDATE CONSTRAINT bill_lines_clock_extend_mode_check;
ALTER TABLE bill_lines VALIDATE CONSTRAINT bill_lines_planned_minutes_check;
ALTER TABLE technician_sessions VALIDATE CONSTRAINT technician_sessions_mobile_dispatch_status_check;
ALTER TABLE technician_sessions VALIDATE CONSTRAINT technician_sessions_mobile_accepted_by_fkey;
ALTER TABLE technician_sessions VALIDATE CONSTRAINT technician_sessions_mobile_accepted_pair_check;
