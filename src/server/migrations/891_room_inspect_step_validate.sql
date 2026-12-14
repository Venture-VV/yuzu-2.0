-- yuzu:no-transaction
-- 890_room_inspect_step.sql 的 CHECK 校验（新列都是默认值 'inspect'；房间事件的种类只多不少，校验不会失败）。
-- 风险已知：新列的现有行都是默认值，VALIDATE 不会失败。
-- 回滚：docs/rollback/891_room_inspect_step_validate.down.sql。

ALTER TABLE room_inspectors VALIDATE CONSTRAINT room_inspectors_duty_check;
ALTER TABLE room_inspector_saves VALIDATE CONSTRAINT room_inspector_saves_duty_check;
ALTER TABLE space_room_events VALIDATE CONSTRAINT space_room_events_kind_check;
