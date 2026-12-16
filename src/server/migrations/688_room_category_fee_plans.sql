-- 房间开房计费与后台归一第 2 批「房型收费方案」（店主 2026-12-15 FJ7–FJ11、FJ14、FJ42，设计见 docs/ROOM_BILLING_1215.md 第 3.2 节）：
-- 每个房型一行收费方案，房间归到房型就有了。这一批只配、只看（价格总览），计费仍走旧的；第 3 批「新房费计价」打开以后才按它收。
--   mode：none 不收房费 / hourly 按小时（起开几小时、每个整点后几分钟内不加收、可满额转套餐）/ package 只卖套餐（开房选一档、超时往上升）/
--         hotel 过夜加钟点（过夜价、钟点套餐、钟点宽限）；
--   packages：套餐几档，[{"hours": 12, "price": 69900}]（价格整数分，几档与每档的范围在应用里核对，库里只拦不是数组、太多档）；
--   open_ask：开房时默认怎么问（ask 每次问 / start 直接开始计费 / defer 默认暂不计费）；free_for_service：为做按摩开的房不计费（FJ4）；
--   corkage：能挂开瓶费（FJ26）；capacity_block：超人数拦住（FJ34）。改价留痕记在操作记录里（改前、改后），带版本号防止两人同时改。
-- 外键、CHECK 先 NOT VALID，689 再 VALIDATE；外键各建索引（category_id 是主键）。
-- 风险已知：只加一张新表，不改已有的表与数据，不加操作编号类型。
-- 回滚：先 docs/rollback/689_room_category_fee_plans_validate.down.sql，再 docs/rollback/688_room_category_fee_plans.down.sql。

CREATE TABLE room_category_fee_plans (
  category_id       bigint PRIMARY KEY,
  store_id          bigint NOT NULL DEFAULT yuzu_store(),
  mode              text NOT NULL,
  hour_price        integer,
  min_hours         smallint NOT NULL DEFAULT 0,
  grace_minutes     smallint NOT NULL DEFAULT 10,
  auto_package      boolean NOT NULL DEFAULT false,
  night_price       integer,
  packages          jsonb NOT NULL DEFAULT '[]'::jsonb,
  open_ask          text NOT NULL DEFAULT 'ask',
  free_for_service  boolean NOT NULL DEFAULT true,
  corkage           boolean NOT NULL DEFAULT false,
  capacity_block    boolean NOT NULL DEFAULT false,
  version           integer NOT NULL DEFAULT 1,
  updated_by        bigint NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_category_id_fkey FOREIGN KEY (category_id) REFERENCES room_categories (id) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX room_category_fee_plans_store_id_fk_idx ON room_category_fee_plans (store_id);
CREATE INDEX room_category_fee_plans_updated_by_fk_idx ON room_category_fee_plans (updated_by);

ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_mode_check CHECK (mode IN ('none', 'hourly', 'package', 'hotel')) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_price_check
  CHECK ((hour_price IS NULL OR hour_price BETWEEN 1 AND 10000000) AND (night_price IS NULL OR night_price BETWEEN 1 AND 10000000)) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_minutes_check
  CHECK (min_hours BETWEEN 0 AND 24 AND grace_minutes BETWEEN 0 AND 59 AND version >= 1) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_open_ask_check CHECK (open_ask IN ('ask', 'start', 'defer')) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_packages_check
  CHECK (jsonb_typeof(packages) = 'array' AND jsonb_array_length(packages) <= 6) NOT VALID;
-- 每种方式要填的、不该有的：按小时要每小时价；过夜加钟点要过夜价；只卖套餐至少一档；不收房费什么都不带
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_shape_check
  CHECK (
    (mode = 'hourly') = (hour_price IS NOT NULL)
    AND (mode = 'hotel') = (night_price IS NOT NULL)
    AND (mode <> 'package' OR jsonb_array_length(packages) >= 1)
    AND (mode <> 'none' OR jsonb_array_length(packages) = 0)
  ) NOT VALID;

COMMENT ON TABLE room_category_fee_plans IS '房型收费方案（店主 2026-12-15 第 2 批，docs/ROOM_BILLING_1215.md 第 3.2 节）：每个房型一行；第 3 批「新房费计价」打开以后按它收房费';
COMMENT ON COLUMN room_category_fee_plans.mode IS 'none 不收房费 / hourly 按小时 / package 只卖套餐 / hotel 过夜加钟点';
COMMENT ON COLUMN room_category_fee_plans.hour_price IS '按小时：每小时价（分）';
COMMENT ON COLUMN room_category_fee_plans.min_hours IS '按小时：起开几小时（0 = 不设）';
COMMENT ON COLUMN room_category_fee_plans.grace_minutes IS '按小时：每个整点后几分钟内不加收；过夜加钟点：钟点超出几分钟内不转过夜';
COMMENT ON COLUMN room_category_fee_plans.auto_package IS '按小时：累计满套餐价自动改按套餐收（FJ9）';
COMMENT ON COLUMN room_category_fee_plans.night_price IS '过夜加钟点：过夜价（分）';
COMMENT ON COLUMN room_category_fee_plans.packages IS '套餐几档 [{"hours": 时长, "price": 分}]：按小时的满额转套餐、只卖套餐的档、客房的钟点套餐';
COMMENT ON COLUMN room_category_fee_plans.open_ask IS '开房时默认怎么问：ask 每次问 / start 直接开始计费 / defer 默认暂不计费';
COMMENT ON COLUMN room_category_fee_plans.free_for_service IS '为做按摩开的房不计费（FJ4，默认开）';
COMMENT ON COLUMN room_category_fee_plans.corkage IS '能挂开瓶费（FJ26）';
COMMENT ON COLUMN room_category_fee_plans.capacity_block IS '开房计时房超人数拦住（FJ34，默认只提醒）';
COMMENT ON COLUMN room_category_fee_plans.version IS '版本号：保存时带看到的版本，别人先改过就拒绝';
