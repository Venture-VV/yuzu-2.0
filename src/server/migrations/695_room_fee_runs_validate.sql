-- yuzu:no-transaction
-- 694_room_fee_runs.sql 的外键与 CHECK 校验（新表没有旧数据；房费记录的 run_id 新加、都为空）。
-- 风险已知：新表没有旧数据，新列都为空，VALIDATE 不会失败。
-- 回滚：docs/rollback/695_room_fee_runs_validate.down.sql。

ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_store_id_fkey;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_space_id_fkey;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_visit_id_fkey;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_started_by_fkey;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_ended_by_fkey;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_status_check;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_end_check;
ALTER TABLE room_fee_runs VALIDATE CONSTRAINT room_fee_runs_segments_check;
ALTER TABLE room_fee_charges VALIDATE CONSTRAINT room_fee_charges_run_id_fkey;
