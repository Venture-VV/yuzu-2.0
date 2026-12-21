-- 前厅手牌万能卡分类、芯片号录入、全锁柜权限与独立实时操作日志（店主 2026-12-21 上传《前厅手牌需求》）：
--   1) master_hand_tags：万能卡手牌主档（按门店隔离，与普通客人手牌 hand_tags 彻底隔离，不参与发牌与计费，
--      不设物理删除；芯片号与 hand_tags / technicians / staff.auth_card_uid / massage_unlock_cards 全局互斥）；
--   2) master_tag_logs：万能卡独立操作使用日志（只追加，触发器禁止改删），实时记录万能卡刷开全部锁柜、
--      发卡器写入同步及卡片建改删与芯片号变更。
-- 所有外键与 CHECK 先 NOT VALID（1043 不开事务 VALIDATE），不改已有表与数据。
-- 回滚：先 docs/rollback/1043_master_hand_tags_validate.down.sql，再 docs/rollback/1042_master_hand_tags.down.sql。

CREATE TABLE master_hand_tags (
  id              bigserial PRIMARY KEY,
  store_id        bigint NOT NULL DEFAULT yuzu_store(),
  code            text NOT NULL,
  name            text NOT NULL DEFAULT '',
  card_uid        text,
  holder_staff_id bigint,
  active          boolean NOT NULL DEFAULT true,
  deleted_at      timestamptz,
  deleted_by      bigint,
  created_by      bigint NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      bigint NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_holder_staff_id_fkey FOREIGN KEY (holder_staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES staff (id) NOT VALID;

ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_code_chk CHECK (code ~ '^[A-Z0-9_-]{1,16}$') NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_name_chk CHECK (char_length(name) <= 40) NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_card_uid_chk CHECK (card_uid IS NULL OR card_uid ~ '^[0-9A-Z]{4,32}$') NOT VALID;
ALTER TABLE master_hand_tags ADD CONSTRAINT master_hand_tags_deleted_chk
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL) AND (deleted_at IS NULL OR (NOT active AND card_uid IS NULL))) NOT VALID;

CREATE UNIQUE INDEX master_hand_tags_store_code_uq ON master_hand_tags (store_id, code) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX master_hand_tags_store_uid_uq ON master_hand_tags (store_id, card_uid) WHERE card_uid IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX master_hand_tags_store_id_idx ON master_hand_tags (store_id, id);

CREATE TRIGGER master_hand_tags_no_delete
  BEFORE DELETE ON master_hand_tags
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_delete();

COMMENT ON TABLE master_hand_tags IS '前厅万能卡手牌分类（2026-12-21）：按门店维护，权限可开启全部锁柜（衣物柜、VIP 柜、手机柜等），与普通客人手牌 hand_tags 隔离、不参与发牌计费；芯片号与手牌、技师工牌、权限卡全局互斥，支持软删除';
COMMENT ON COLUMN master_hand_tags.code IS '万能卡编号（大写字母、数字、下划线或短横线，1–16 位，如 M01），同门店未删除唯一';
COMMENT ON COLUMN master_hand_tags.name IS '万能卡名称或用途备注（最多 40 字，如「值班经理万能卡」）';
COMMENT ON COLUMN master_hand_tags.card_uid IS '录入的 IC/NFC 芯片号（大写字母与数字 4–32 位），同门店未删除唯一，与客人手牌等全局互斥';
COMMENT ON COLUMN master_hand_tags.holder_staff_id IS '当前保管人（员工编号，可空）';
COMMENT ON COLUMN master_hand_tags.active IS '是否启用（停用后拒绝刷卡开锁并记入独立日志）';

CREATE TABLE master_tag_logs (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL DEFAULT yuzu_store(),
  master_tag_id bigint NOT NULL,
  master_code   text NOT NULL DEFAULT '',
  master_name   text NOT NULL DEFAULT '',
  card_uid      text,
  event_type    text NOT NULL,
  locker_kind   text,
  locker_code   text,
  locker_zone   text,
  locker_tag_id bigint,
  visit_id      bigint,
  visit_no      text,
  source        text NOT NULL DEFAULT 'web',
  result        text NOT NULL DEFAULT 'ok',
  reason        text NOT NULL DEFAULT '',
  operator_id   bigint,
  holder_name   text NOT NULL DEFAULT '',
  event_key     uuid,
  happened_at   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  business_date date NOT NULL,
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_master_tag_id_fkey FOREIGN KEY (master_tag_id) REFERENCES master_hand_tags (id) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_locker_tag_id_fkey FOREIGN KEY (locker_tag_id) REFERENCES hand_tags (id) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES visits (id) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES staff (id) NOT VALID;

ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_event_type_chk
  CHECK (event_type IN ('locker_swipe_open', 'locker_remote_open', 'card_sync', 'card_created', 'card_updated', 'card_uid_changed', 'card_deleted')) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_locker_kind_chk
  CHECK (locker_kind IS NULL OR locker_kind IN ('clothes', 'phone', 'other')) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_locker_code_chk
  CHECK (locker_code IS NULL OR char_length(locker_code) BETWEEN 1 AND 32) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_locker_zone_chk
  CHECK (locker_zone IS NULL OR locker_zone IN ('male', 'female', 'child')) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_source_chk
  CHECK (source IN ('bridge', 'reader', 'web', 'mock')) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_result_chk
  CHECK (result IN ('ok', 'failed', 'uncertain')) NOT VALID;
ALTER TABLE master_tag_logs ADD CONSTRAINT master_tag_logs_reason_chk
  CHECK (char_length(reason) <= 200) NOT VALID;

CREATE UNIQUE INDEX master_tag_logs_store_event_key_uq ON master_tag_logs (store_id, event_key) WHERE event_key IS NOT NULL;
CREATE INDEX master_tag_logs_store_recent_idx ON master_tag_logs (store_id, id DESC);
CREATE INDEX master_tag_logs_store_date_idx ON master_tag_logs (store_id, business_date, id DESC);
CREATE INDEX master_tag_logs_master_tag_id_idx ON master_tag_logs (master_tag_id, id DESC);
CREATE INDEX master_tag_logs_locker_tag_id_idx ON master_tag_logs (locker_tag_id) WHERE locker_tag_id IS NOT NULL;
CREATE INDEX master_tag_logs_visit_id_idx ON master_tag_logs (visit_id) WHERE visit_id IS NOT NULL;

CREATE TRIGGER master_tag_logs_append_only
  BEFORE UPDATE OR DELETE ON master_tag_logs
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE master_tag_logs IS '万能卡手牌独立操作使用日志（2026-12-21，只追加）：单独记录万能卡刷开全部锁柜、远程开柜、发卡器写卡同步与卡片维护操作，支持硬件柜锁桥与前台刷卡实时入库与长轮询推送';
COMMENT ON COLUMN master_tag_logs.master_code IS '操作时万能卡编号快照';
COMMENT ON COLUMN master_tag_logs.master_name IS '操作时万能卡名称快照';
COMMENT ON COLUMN master_tag_logs.card_uid IS '涉及的芯片号快照';
COMMENT ON COLUMN master_tag_logs.event_type IS '事件类型：locker_swipe_open（刷开锁柜）/ locker_remote_open（远程开柜）/ card_sync（写卡同步）/ card_created（新增）/ card_updated（修改）/ card_uid_changed（芯片号变更）/ card_deleted（删除）';
COMMENT ON COLUMN master_tag_logs.locker_kind IS '锁柜类型：clothes（衣物柜/VIP柜）/ phone（手机柜）/ other（其他柜）';
COMMENT ON COLUMN master_tag_logs.locker_code IS '开启的锁柜号（如 A001、P003）';
COMMENT ON COLUMN master_tag_logs.locker_zone IS '衣物柜分区快照（male / female / child）';
COMMENT ON COLUMN master_tag_logs.source IS '来源：bridge（柜锁桥实时上报）/ reader（前台刷卡器）/ web（后台或前台页面）/ mock（模拟硬件）';
COMMENT ON COLUMN master_tag_logs.result IS '结果：ok（成功）/ failed（失败或被拒）/ uncertain（结果待确认）';
COMMENT ON COLUMN master_tag_logs.reason IS '操作原因或说明（最多 200 字）';
COMMENT ON COLUMN master_tag_logs.holder_name IS '操作时万能卡保管人姓名快照';
COMMENT ON COLUMN master_tag_logs.event_key IS '幂等事件编号（柜锁桥实时回调与前台开锁防重复记录）';
COMMENT ON COLUMN master_tag_logs.happened_at IS '实际刷卡或操作发生时间';
COMMENT ON COLUMN master_tag_logs.business_date IS '所属营业日';
