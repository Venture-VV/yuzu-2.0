-- 菜品 SKU 表第 2 批 2c 审查修正（#599 Codex 审查 P1，docs/PENDING_DECISIONS.md SM22）：催菜带操作编号。
--   厨房屏关着时，催菜会在档口补打一张「催单」小单；回包丢了、服务员再点一次，以前会多记一次、多打一张。
--   kitchen_rushes：每一次催菜一行（出品单、操作编号、打了几张、经办人、时间），只追加；同一个编号原样重提返回原来的结果，
--   用在别的出品单上拒绝（src/server/modules/dining.ts 的 rushDish）。
-- 新表的外键随建表一起建（空表，照 900 的先例），不另开 VALIDATE。
-- 风险已知：新建一张表，不改已有的行。
-- 回滚：docs/rollback/916_kitchen_rush_ops.down.sql。

CREATE TABLE kitchen_rushes (
  id               bigserial PRIMARY KEY,
  store_id         bigint NOT NULL DEFAULT yuzu_store() REFERENCES stores (id),
  kitchen_item_id  bigint NOT NULL REFERENCES kitchen_items (id),
  client_key       uuid NOT NULL,
  slips            integer CHECK (slips IS NULL OR slips >= 0),
  staff_id         bigint NOT NULL REFERENCES staff (id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kitchen_rushes_client_key_uq ON kitchen_rushes (client_key);
CREATE INDEX kitchen_rushes_kitchen_item_idx ON kitchen_rushes (kitchen_item_id);
CREATE INDEX kitchen_rushes_staff_idx ON kitchen_rushes (staff_id);
CREATE INDEX kitchen_rushes_store_idx ON kitchen_rushes (store_id, created_at);
CREATE TRIGGER kitchen_rushes_append_only BEFORE UPDATE OR DELETE ON kitchen_rushes FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
COMMENT ON TABLE kitchen_rushes IS '菜品 SKU 表第 2 批 2c：每一次催菜（带操作编号，同一个编号原样重提返回原来的结果、不多打催单小单）；只追加；不存金额';
COMMENT ON COLUMN kitchen_rushes.client_key IS '催菜的操作编号：同一个编号原样重提返回原来的结果，用在别的出品单上拒绝';
COMMENT ON COLUMN kitchen_rushes.slips IS '这次补打了几张催单小单（厨房屏关着、餐厅的菜）；厨房屏开着或水吧果吧的为空';
