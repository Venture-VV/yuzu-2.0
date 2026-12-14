-- 房态待清房指派改成「查房员」（店主 2026-12-14，设计见 docs/CRM_ROOM_FLOW.md 第 49 节、docs/PENDING_DECISIONS.md RF60–RF64）：
--   主管先从当天在班的康美部员工里点几位当「今天的查房员」，待清的技师房、床位只派给他们（手动指派只在查房员里选，一键分配按床位均匀分）。
--   room_inspectors 记每个营业日谁是查房员：谁设的、什么时候；撤掉的记谁撤的、什么时候（不删行，留着查）。
--   同一家店、同一个营业日、同一个人只有一条在用的（部分唯一索引）；撤了再设是新的一行。只记名单，不存金额。
--   room_inspector_saves 记每一次「设查房员」（只追加）：操作编号、原请求摘要、设成了哪几位。同一编号原样重提返回、内容不同拒绝——
--   保存的回应丢了、别人又改过以后再点一次，不会把别人的改动盖回去（Codex 审查 #541）。
-- 用的是 660–699 里紧接着 681 空着的号（682、683 有人占过又放回，不用）；只依赖 001 的 staff 与 153 的 stores / yuzu_store()。
-- 外键、CHECK 先 NOT VALID，685 再 VALIDATE；外键各建索引。不加操作编号类型、不动「确认作废」约束：编号记在 room_inspector_saves.client_key（唯一）。
-- 风险已知：只加两张新表，不改现有数据。
-- 回滚：先 docs/rollback/685_room_inspectors_validate.down.sql，再 docs/rollback/684_room_inspectors.down.sql。

CREATE TABLE room_inspectors (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL DEFAULT yuzu_store(),
  business_date date NOT NULL,
  staff_id      bigint NOT NULL,
  added_by      bigint NOT NULL,
  added_at      timestamptz NOT NULL DEFAULT now(),
  removed_by    bigint,
  removed_at    timestamptz
);
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_added_by_fkey FOREIGN KEY (added_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_inspectors ADD CONSTRAINT room_inspectors_removed_check CHECK ((removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL OR removed_at >= added_at)) NOT VALID;
CREATE UNIQUE INDEX room_inspectors_day_uq ON room_inspectors (store_id, business_date, staff_id) WHERE removed_at IS NULL;
CREATE INDEX room_inspectors_store_day_idx ON room_inspectors (store_id, business_date);
CREATE INDEX room_inspectors_staff_id_fk_idx ON room_inspectors (staff_id);
CREATE INDEX room_inspectors_added_by_fk_idx ON room_inspectors (added_by);
CREATE INDEX room_inspectors_removed_by_fk_idx ON room_inspectors (removed_by) WHERE removed_by IS NOT NULL;

COMMENT ON TABLE room_inspectors IS '当天的查房员（店主 2026-12-14）：主管从当天在班的康美部员工里点的几位，待清的技师房、床位只派给他们（手动指派、一键按床位均分）；撤掉的记撤的人和时刻、不删。没有金额列';
COMMENT ON COLUMN room_inspectors.business_date IS '哪个营业日的查房员（按门店的营业日切换时刻算，过了切换时刻要重新设）';
COMMENT ON COLUMN room_inspectors.staff_id IS '查房员（设的时候是康美部的员工）';
COMMENT ON COLUMN room_inspectors.added_by IS '谁设的（有「客房打扫、维修」权限的主管）';
COMMENT ON COLUMN room_inspectors.removed_by IS '谁撤的；还在用的为空';
COMMENT ON COLUMN room_inspectors.removed_at IS '什么时候撤的；还在用的为空。同一天撤了再设是新的一行';

-- ───────────── 每一次「设查房员」（只追加） ─────────────
CREATE TABLE room_inspector_saves (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL DEFAULT yuzu_store(),
  business_date date NOT NULL,
  client_key    uuid NOT NULL,
  request_hash  text NOT NULL,
  staff_ids     bigint[] NOT NULL,
  saved_by      bigint NOT NULL,
  saved_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE room_inspector_saves ADD CONSTRAINT room_inspector_saves_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_inspector_saves ADD CONSTRAINT room_inspector_saves_saved_by_fkey FOREIGN KEY (saved_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_inspector_saves ADD CONSTRAINT room_inspector_saves_staff_ids_check CHECK (cardinality(staff_ids) <= 30) NOT VALID;
ALTER TABLE room_inspector_saves ADD CONSTRAINT room_inspector_saves_request_hash_check CHECK (char_length(request_hash) = 64) NOT VALID;
CREATE UNIQUE INDEX room_inspector_saves_client_key_uq ON room_inspector_saves (client_key);
CREATE INDEX room_inspector_saves_store_day_idx ON room_inspector_saves (store_id, business_date);
CREATE INDEX room_inspector_saves_saved_by_fk_idx ON room_inspector_saves (saved_by);
CREATE TRIGGER room_inspector_saves_append_only BEFORE UPDATE OR DELETE ON room_inspector_saves
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE room_inspector_saves IS '每一次「设查房员」（只追加）：操作编号、原请求摘要、设成了哪几位；同一编号原样重提返回、内容不同拒绝。没有金额列';
COMMENT ON COLUMN room_inspector_saves.business_date IS '设的是哪个营业日的查房员';
COMMENT ON COLUMN room_inspector_saves.client_key IS '这次保存的操作编号（同一编号原样重提返回这一次的结果）';
COMMENT ON COLUMN room_inspector_saves.request_hash IS '原请求（设成哪几位、打开时看到的名单）的 SHA-256，同一编号内容不同的拒绝';
COMMENT ON COLUMN room_inspector_saves.staff_ids IS '这次设成的查房员（员工编号，空 = 全撤掉）';
COMMENT ON COLUMN room_inspector_saves.saved_by IS '谁保存的';
