-- 回滚 1041_dish_old_settings_drop.sql：把删掉的两张表、四列建回来（空的）。
-- 删掉的旧数据回不来：「分类在哪能点」「房态点单能点的分类」、菜品「能点的分区」、「单独设档口」、电子菜单分类的供应时段、
-- 餐饮规则里的「餐厅点单必须填桌号」、电子菜单设置里第 E4 批删掉的三项。回退到的旧版本照 dish_locations 点单（升级前就已换算），
-- 不读这些；出单只看菜自己配的档口（分组默认档口升级前已落到菜上，station_pinned 建回来都是 false 也一样）。

CREATE TABLE dining_category_rules (
  id          bigserial PRIMARY KEY,
  store_id    bigint NOT NULL DEFAULT yuzu_store() REFERENCES stores (id),
  zone_id     bigint NOT NULL REFERENCES dining_zones (id) ON DELETE CASCADE,
  slot        text NOT NULL CHECK (char_length(slot) BETWEEN 1 AND 40),
  access      text NOT NULL CHECK (access IN ('on', 'charge', 'off')),
  updated_by  bigint REFERENCES staff (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX dining_category_rules_zone_slot_key ON dining_category_rules (zone_id, slot);
CREATE INDEX dining_category_rules_store_idx ON dining_category_rules (store_id);
CREATE INDEX dining_category_rules_updated_by_idx ON dining_category_rules (updated_by);
COMMENT ON TABLE dining_category_rules IS '菜单配置第 3a 批：点单分类在各分区能不能点（on 能 / 自助分区免费，charge 收钱记手牌，off 不能）；没有行的按默认（收费分区都能点，自助分区餐厅免费、水吧果吧不能点）；不存金额';
COMMENT ON COLUMN dining_category_rules.slot IS '点单分类的编码（slotKey）：restaurant:餐饮、water:糖水、fruit；小分类改名、删掉以后这一行不再用到';
COMMENT ON COLUMN dining_category_rules.access IS 'on = 能（自助分区里是免费）；charge = 收钱，记手牌（只在自助分区有意义，收费分区按「能」算，MC12）；off = 不能点';

CREATE TABLE room_order_outlets (
  store_id   bigint NOT NULL DEFAULT yuzu_store() REFERENCES stores (id),
  outlet     text NOT NULL CHECK (outlet IN ('water', 'fruit')),
  categories text[] CHECK (categories IS NULL OR cardinality(categories) <= 50),
  updated_by bigint REFERENCES staff (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, outlet)
);
COMMENT ON TABLE room_order_outlets IS '8.2.0 P07（回测 3-1，docs/YUZU_REQ_V820.md 第 8 节，RT15 起）：房态中心「在用」的房间直接点水吧、果吧。 下单照旧是挂账（来访 → 账单 → 沽清 → 出品单，frontdesk/bills.ts 的 postChargesTx），出品单上写送到哪间房； （建表：202_room_orders）';
COMMENT ON COLUMN room_order_outlets.categories IS '能点的分类；空值为全部';

ALTER TABLE service_items ADD COLUMN station_pinned boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN service_items.station_pinned IS '8.2.4：单独设了出品档口——true 时不跟菜单分组的默认档口，照自己的 station_id 出；false 时分组设了默认档口就按分组走（餐饮规则 groupStations）';

ALTER TABLE emenu_categories ADD COLUMN start_minute integer CHECK (start_minute BETWEEN 0 AND 1439);
ALTER TABLE emenu_categories ADD COLUMN end_minute integer CHECK (end_minute BETWEEN 0 AND 1439);
ALTER TABLE emenu_categories ADD CONSTRAINT emenu_categories_check CHECK ((start_minute IS NULL) = (end_minute IS NULL));
ALTER TABLE emenu_categories ADD CONSTRAINT emenu_categories_check1 CHECK (start_minute IS NULL OR start_minute <> end_minute);
COMMENT ON COLUMN emenu_categories.start_minute IS '供应时段：一天里的第几分钟（门店时区）。都为空 = 全天；start_minute > end_minute = 跨零点（22:00–02:00）';
ALTER TABLE emenu_categories ADD COLUMN periods text[] NOT NULL DEFAULT '{}';
ALTER TABLE emenu_categories ADD CONSTRAINT emenu_categories_periods_check CHECK (periods <@ ARRAY['breakfast', 'lunch', 'dinner']::text[] AND cardinality(periods) <= 3);

DELETE FROM schema_migrations WHERE version = '1041_dish_old_settings_drop.sql';
