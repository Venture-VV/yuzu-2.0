-- yuzu:no-transaction
-- 992_room_terminal_device.sql 的 CHECK 校验（新列旧行全是空，校验很快）。
-- 风险已知：新列没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/993_room_terminal_device_validate.down.sql。

ALTER TABLE room_terminals VALIDATE CONSTRAINT room_terminals_device_hash_check;
