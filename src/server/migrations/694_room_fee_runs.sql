-- 房间开房计费与后台归一第 3 批 3b「开始计费 / 撤销计费」（店主 2026-12-15 FJ4–FJ7、FJ13、FJ36、FJ37、FJ47，设计见 docs/ROOM_BILLING_1215.md 第 4.2 节）：
-- 门店开关「新房费计价」打开以后，房间点「开始计费」建一张计费单，存开始那一刻这间房房型收费方案的快照（segments，换房一段一份），
-- 房费按它与开始计费以来的用时算（@shared/room-fee-calc）。房间结束（退房、下钟后自动转待清、收银台最后一位结账）改成 ended；
-- 开始计费 15 分钟内撤销（超过要值班经理及以上）改成 revoked，记原因与经办人。一间房同时只有一张在计费的（部分唯一索引兜底）。
-- 金额不存在这里：记账照旧是明细（bill_lines）加 room_fee_charges。开始计费时先挂起开费（FJ7），房间结束时挂余下的或差额；
-- room_fee_charges 多一列 run_id 记是哪一张计费单收的（旧的按登记单收的为空），结束时按它扣掉已经挂了的。
--   segments：[{"at": 开始或换进来的时刻, "spaceId": 房间, "room": 房号, "categoryId": 房型, "plan": 收费方案快照}]，第一段的 at 就是 started_at；
--   choice：开房时选的（只卖套餐的档、客房的过夜或钟点），按小时的为空。
-- 房间事件不加种类：开始计费、撤销计费记成「房费」（room_fee）事件，detail.feeAction 写 start / revoke。事件种类约束在 775、830 按名单重建过，
-- 新装时按文件名 6xx 排在它们前面，在这里追加的种类会被冲掉（2026-12-16 本地用例发现），所以不动它。
-- 外键、CHECK 先 NOT VALID，695 再 VALIDATE；外键各建索引。
-- 风险已知：只加一张新表、给 room_fee_charges 加一列可空的 run_id（只追加的表加列不改已有的行，旧行为空），
-- 不改已有的数据；不加操作编号类型（开始、撤销照房间动作记 space_dispatch）。
-- 回滚：先 docs/rollback/695_room_fee_runs_validate.down.sql，再 docs/rollback/694_room_fee_runs.down.sql。

CREATE TABLE room_fee_runs (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL DEFAULT yuzu_store(),
  space_id      bigint NOT NULL,
  visit_id      bigint NOT NULL,
  status        text NOT NULL DEFAULT 'running',
  started_at    timestamptz NOT NULL,
  started_by    bigint NOT NULL,
  segments      jsonb NOT NULL,
  choice        jsonb,
  ended_at      timestamptz,
  ended_by      bigint,
  revoke_reason text,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_space_id_fkey FOREIGN KEY (space_id) REFERENCES spaces (id) NOT VALID;
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES visits (id) NOT VALID;
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_started_by_fkey FOREIGN KEY (started_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_ended_by_fkey FOREIGN KEY (ended_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX room_fee_runs_store_id_fk_idx ON room_fee_runs (store_id);
CREATE INDEX room_fee_runs_space_id_fk_idx ON room_fee_runs (space_id, started_at);
CREATE INDEX room_fee_runs_visit_id_fk_idx ON room_fee_runs (visit_id);
CREATE INDEX room_fee_runs_started_by_fk_idx ON room_fee_runs (started_by);
CREATE INDEX room_fee_runs_ended_by_fk_idx ON room_fee_runs (ended_by);
-- 一间房同时只有一张在计费的
CREATE UNIQUE INDEX room_fee_runs_running_uq ON room_fee_runs (space_id) WHERE status = 'running';

ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_status_check CHECK (status IN ('running', 'ended', 'revoked')) NOT VALID;
-- 在计费的没有结束时刻；结束、撤销的有，而且不早于开始；撤销的写了原因
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_end_check
  CHECK (
    (status = 'running') = (ended_at IS NULL)
    AND (ended_at IS NULL OR ended_at >= started_at)
    AND (status <> 'revoked' OR (revoke_reason IS NOT NULL AND length(revoke_reason) BETWEEN 1 AND 64))
    AND version >= 1
  ) NOT VALID;
ALTER TABLE room_fee_runs ADD CONSTRAINT room_fee_runs_segments_check
  CHECK (jsonb_typeof(segments) = 'array' AND jsonb_array_length(segments) BETWEEN 1 AND 50 AND (choice IS NULL OR jsonb_typeof(choice) = 'object')) NOT VALID;

COMMENT ON TABLE room_fee_runs IS '房间计费单（店主 2026-12-15 第 3 批，docs/ROOM_BILLING_1215.md 第 4.2 节）：门店开关「新房费计价」打开以后点「开始计费」建一张，按开始那一刻房型收费方案的快照算房费；一间房同时只有一张在计费的';
COMMENT ON COLUMN room_fee_runs.space_id IS '现在在哪间房（换房带过去，segments 里有每一段）';
COMMENT ON COLUMN room_fee_runs.visit_id IS '房费挂给谁：开始计费时先登记的那位';
COMMENT ON COLUMN room_fee_runs.status IS 'running 计费中 / ended 房间结束 / revoked 撤销（开始计费 15 分钟内，超过要值班经理及以上）';
COMMENT ON COLUMN room_fee_runs.segments IS '[{"at", "spaceId", "room", "categoryId", "plan"}]：开始计费、每次换房那一刻的房间与收费方案快照（价格整数分）';
COMMENT ON COLUMN room_fee_runs.choice IS '开房时选的：{"kind": "package", "hours": 6} 只卖套餐的档、{"kind": "clock", "hours": 3} 客房钟点、{"kind": "night"} 过夜；按小时的为空';
COMMENT ON COLUMN room_fee_runs.ended_at IS '结束或撤销的时刻';
COMMENT ON COLUMN room_fee_runs.revoke_reason IS '撤销的原因（撤销时必填）';
COMMENT ON COLUMN room_fee_runs.version IS '版本号：每改一次加一';

-- 房费记录记上是哪一张计费单收的（新列都为空，建索引很快）
ALTER TABLE room_fee_charges ADD COLUMN run_id bigint;
ALTER TABLE room_fee_charges ADD CONSTRAINT room_fee_charges_run_id_fkey FOREIGN KEY (run_id) REFERENCES room_fee_runs (id) NOT VALID;
CREATE INDEX room_fee_charges_run_id_fk_idx ON room_fee_charges (run_id);
COMMENT ON COLUMN room_fee_charges.run_id IS '哪一张房间计费单收的（第 3 批 3b：开始计费时的起开费、房间结束时余下的或差额）；按登记单收的旧房费为空';
