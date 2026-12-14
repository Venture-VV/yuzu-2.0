-- yuzu:no-transaction
-- 684_room_inspectors.sql 的外键与 CHECK 校验（新表没有旧数据，校验很快）。
-- 风险已知：新表没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/685_room_inspectors_validate.down.sql。

ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_store_id_fkey;
ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_staff_id_fkey;
ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_added_by_fkey;
ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_removed_by_fkey;
ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_removed_check;
ALTER TABLE room_inspector_saves VALIDATE CONSTRAINT room_inspector_saves_store_id_fkey;
ALTER TABLE room_inspector_saves VALIDATE CONSTRAINT room_inspector_saves_saved_by_fkey;
ALTER TABLE room_inspector_saves VALIDATE CONSTRAINT room_inspector_saves_staff_ids_check;
ALTER TABLE room_inspector_saves VALIDATE CONSTRAINT room_inspector_saves_request_hash_check;
