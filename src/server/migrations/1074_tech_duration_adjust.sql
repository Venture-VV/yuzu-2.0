-- 技师板块 0→1 断点治理第 2 批（店主 2026-12-22 拍板，断点 3 方案 B：严格防漏打卡 + 后台审批留痕补录漏起钟时长）：
--   · 新建只追加表 technician_session_duration_adjustments，记录保健部/管理层对原始实际分钟为 0 的已下钟钟单的时长补录；
--   · 同一张钟单多次补录时，以编号最大（最新）的一条为准；只追加触发器 yuzu_forbid_mutation() 禁止 UPDATE / DELETE；
--   · 全部外键与 CHECK 约束先 NOT VALID，在 1075_tech_duration_adjust_validate.sql（-- yuzu:no-transaction）中核验。
-- 回滚：先 docs/rollback/1075_tech_duration_adjust_validate.down.sql，再 docs/rollback/1074_tech_duration_adjust.down.sql。

CREATE TABLE technician_session_duration_adjustments (
  id               bigserial PRIMARY KEY,
  store_id         bigint NOT NULL DEFAULT yuzu_store(),
  session_id       bigint NOT NULL,
  original_minutes integer NOT NULL,
  adjusted_minutes integer NOT NULL,
  reason           text NOT NULL,
  client_key       uuid NOT NULL UNIQUE,
  adjusted_by      bigint NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_store_fk FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_session_fk FOREIGN KEY (session_id) REFERENCES technician_sessions (id) NOT VALID;
ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_adjusted_by_fk FOREIGN KEY (adjusted_by) REFERENCES staff (id) NOT VALID;

ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_original_check CHECK (original_minutes >= 0) NOT VALID;
ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_adjusted_check CHECK (adjusted_minutes BETWEEN 1 AND 1440) NOT VALID;
ALTER TABLE technician_session_duration_adjustments
  ADD CONSTRAINT technician_session_duration_adjustments_reason_check CHECK (char_length(btrim(reason)) BETWEEN 2 AND 100) NOT VALID;

CREATE INDEX technician_session_duration_adjustments_store_id_fk_idx ON technician_session_duration_adjustments (store_id);
CREATE INDEX technician_session_duration_adjustments_session_idx ON technician_session_duration_adjustments (session_id, id DESC);
CREATE INDEX technician_session_duration_adjustments_adjusted_by_fk_idx ON technician_session_duration_adjustments (adjusted_by);

CREATE TRIGGER technician_session_duration_adjustments_append_only
  BEFORE UPDATE OR DELETE ON technician_session_duration_adjustments
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE technician_session_duration_adjustments IS '技师漏起钟钟单后台补录时长记录（只追加，店主 2026-12-22 方案 B，迁移 1074）：同一钟单取最新一条补录分钟用于按分钟提成与反结账冲回';
COMMENT ON COLUMN technician_session_duration_adjustments.id IS '补录记录编号';
COMMENT ON COLUMN technician_session_duration_adjustments.store_id IS '门店编号';
COMMENT ON COLUMN technician_session_duration_adjustments.session_id IS '补录对应的钟单编号（须已下钟且原始实际分钟为 0）';
COMMENT ON COLUMN technician_session_duration_adjustments.original_minutes IS '补录时刻钟单原始实际分钟数（漏起钟结账场景为 0）';
COMMENT ON COLUMN technician_session_duration_adjustments.adjusted_minutes IS '审批补录后的有效服务分钟数（1–1440），按分钟提成与反结账冲回统一以此为准';
COMMENT ON COLUMN technician_session_duration_adjustments.reason IS '补录原因说明（2–100 字，必填留痕）';
COMMENT ON COLUMN technician_session_duration_adjustments.client_key IS '操作编号（防重与结果待确认唯一键）';
COMMENT ON COLUMN technician_session_duration_adjustments.adjusted_by IS '审批补录经办人（需 technician.performance 权限）';
COMMENT ON COLUMN technician_session_duration_adjustments.created_at IS '补录写入时刻';
