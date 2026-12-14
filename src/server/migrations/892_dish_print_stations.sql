-- 菜品「同时出单档口」（店主 2026-12-14，设计见 docs/DINING_BUFFET_ROOM.md 第 5.4 节、docs/PENDING_DECISIONS.md TS1–TS9）：
-- 一道菜除了主档口（service_items.station_id），还能在另外几个档口同时出单（后厨没有屏幕，只出纸，不进厨房屏）。
--   ① dish_print_stations：菜的同时出单档口（全公司一套，与档口时段 dish_station_windows 一样；每道菜最多 3 个，页面与服务端核对）；
--   ② kitchen_item_copies：下单时记下这一份出品单还要在哪几个档口出单（之后改菜的设置、停用档口不影响已下的单），只追加。
-- 不加操作编号类型：①随菜品保存（菜品的操作编号），②在下单的事务里写。
-- 外键、CHECK 先 NOT VALID，893 再 VALIDATE；外键各建索引。
-- 风险已知：只加两张新表，不改现有的表与数据。
-- 回滚：先 docs/rollback/893_dish_print_stations_validate.down.sql，再 docs/rollback/892_dish_print_stations.down.sql。

-- ───────────── ① 菜的同时出单档口 ─────────────
CREATE TABLE dish_print_stations (
  item_id     bigint NOT NULL,
  station_id  bigint NOT NULL,
  task        text NOT NULL DEFAULT '',
  sort_no     integer NOT NULL DEFAULT 0,
  updated_by  bigint,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, station_id)
);
ALTER TABLE dish_print_stations ADD CONSTRAINT dish_print_stations_item_id_fkey FOREIGN KEY (item_id) REFERENCES service_items (id) NOT VALID;
ALTER TABLE dish_print_stations ADD CONSTRAINT dish_print_stations_station_id_fkey FOREIGN KEY (station_id) REFERENCES kitchen_stations (id) NOT VALID;
ALTER TABLE dish_print_stations ADD CONSTRAINT dish_print_stations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE dish_print_stations ADD CONSTRAINT dish_print_stations_task_check CHECK (char_length(task) <= 10 AND task = btrim(task)) NOT VALID;
ALTER TABLE dish_print_stations ADD CONSTRAINT dish_print_stations_sort_no_check CHECK (sort_no BETWEEN 0 AND 9) NOT VALID;
CREATE INDEX dish_print_stations_station_id_fk_idx ON dish_print_stations (station_id);
CREATE INDEX dish_print_stations_updated_by_fk_idx ON dish_print_stations (updated_by) WHERE updated_by IS NOT NULL;

COMMENT ON TABLE dish_print_stations IS '菜品的同时出单档口（店主 2026-12-14，TS1–TS9）：主档口以外，下单时这几个档口也出单（只出纸，不进厨房屏）；全公司一套，每道菜最多 3 个。没有金额列';
COMMENT ON COLUMN dish_print_stations.task IS '这个档口做什么（「饼」「酱料」），印在厨房单这道菜的名字后面；空为不写';
COMMENT ON COLUMN dish_print_stations.sort_no IS '菜品编辑里的先后（从 0 起）';

-- ───────────── ② 下单时记下的同时出单档口 ─────────────
CREATE TABLE kitchen_item_copies (
  id               bigserial PRIMARY KEY,
  store_id         bigint NOT NULL DEFAULT yuzu_store(),
  kitchen_item_id  bigint NOT NULL,
  station_id       bigint NOT NULL,
  task             text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE kitchen_item_copies ADD CONSTRAINT kitchen_item_copies_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE kitchen_item_copies ADD CONSTRAINT kitchen_item_copies_kitchen_item_id_fkey FOREIGN KEY (kitchen_item_id) REFERENCES kitchen_items (id) NOT VALID;
ALTER TABLE kitchen_item_copies ADD CONSTRAINT kitchen_item_copies_station_id_fkey FOREIGN KEY (station_id) REFERENCES kitchen_stations (id) NOT VALID;
ALTER TABLE kitchen_item_copies ADD CONSTRAINT kitchen_item_copies_task_check CHECK (char_length(task) <= 10) NOT VALID;
CREATE UNIQUE INDEX kitchen_item_copies_item_station_uq ON kitchen_item_copies (kitchen_item_id, station_id);
CREATE INDEX kitchen_item_copies_store_id_fk_idx ON kitchen_item_copies (store_id);
CREATE INDEX kitchen_item_copies_station_id_fk_idx ON kitchen_item_copies (station_id);
CREATE TRIGGER kitchen_item_copies_append_only BEFORE UPDATE OR DELETE ON kitchen_item_copies
  FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE kitchen_item_copies IS '出品单下单时记下的同时出单档口（店主 2026-12-14，TS7）：这一份菜还要在哪几个档口出单、写这边做什么；只追加，退菜看出品单的状态。没有金额列';
COMMENT ON COLUMN kitchen_item_copies.task IS '下单那一刻菜品上写的这个档口做什么（之后改菜的设置不影响已下的单）';
