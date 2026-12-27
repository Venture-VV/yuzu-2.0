-- 技师项目信息以「全品类价目表」的「按摩及助浴」为准自动同步（店主 2026-12-26「补上并开始开发」，docs/PRICE_CATALOG.md 第 19 节，PC38–PC46）。
--   · service_item_spec_history：项目按价目表改时长、分类以前是什么样（只追加）。技师提成按项目现在的时长、分类算（bill_lines 不留快照），
--     改之前先记一行，改之前挂的单照旧按原来的算；从来没改过的项目没有行；
--   · service_items.catalog_stop_at：价目表里没有了、但还有人在做、在排队、约好了，或者次卡、兑换券没用完——先记下，每分钟的任务等空下来再停用；
--   · service_items.catalog_category_kept：价目表新建的项目，分类照同板块的老项目（如板块 SPA → 分类「SPA身体」），以后同步、启动时的对齐不改回板块名。
-- 外键、CHECK 先 NOT VALID，1156 再 VALIDATE；外键建索引。
-- 风险已知：一张新表、两列（可空、常量默认值，加列不重写表），不改任何已有数据。
-- 回滚：先 docs/rollback/1156_massage_item_sync_validate.down.sql，再 docs/rollback/1155_massage_item_sync.down.sql。

CREATE TABLE service_item_spec_history (
  id               bigserial PRIMARY KEY,
  item_id          bigint NOT NULL,
  category         text NOT NULL,
  duration_minutes integer,
  until_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE service_item_spec_history ADD CONSTRAINT service_item_spec_history_item_id_fkey FOREIGN KEY (item_id) REFERENCES service_items (id) NOT VALID;
ALTER TABLE service_item_spec_history ADD CONSTRAINT service_item_spec_history_duration_check CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 1440) NOT VALID;
CREATE INDEX service_item_spec_history_item_idx ON service_item_spec_history (item_id, until_at);
CREATE TRIGGER service_item_spec_history_append_only BEFORE UPDATE OR DELETE ON service_item_spec_history
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE service_item_spec_history IS '项目按价目表改时长、分类以前是什么样（店主 2026-12-26，docs/PRICE_CATALOG.md 第 19 节）：改之前挂的单，技师提成照旧按这里的算；只追加，没改过的项目没有行。没有金额列';
COMMENT ON COLUMN service_item_spec_history.category IS '改之前的分类（提成的板块按它认）';
COMMENT ON COLUMN service_item_spec_history.duration_minutes IS '改之前的时长（分钟），没设过的为空';
COMMENT ON COLUMN service_item_spec_history.until_at IS '用到什么时候为止：这个时刻以前挂的单（bill_lines.posted_at）按这一行算';

ALTER TABLE service_items
  ADD COLUMN catalog_stop_at timestamptz,
  ADD COLUMN catalog_category_kept boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN service_items.catalog_stop_at IS '价目表里没有这个技师项目了、等着自动停用：从什么时候起等（有人在做、在排队、有预约，或次卡、兑换券没用完时先不停，每分钟再看一次）；空 = 不用停';
COMMENT ON COLUMN service_items.catalog_category_kept IS '价目表新建的项目，分类照同板块的老项目、不跟板块名走（店主 2026-12-26）';
