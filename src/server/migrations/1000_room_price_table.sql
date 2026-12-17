-- 房间价格表第 5 批 5d-1「库与服务端」（店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 2、3、6.3、7 节，PENDING_DECISIONS JG1、JG2、JG16、JG21、JG27）：
-- 后台「房间」以后是一张价格表：一组 = 一个房间类型（组头），一行 = 一个房型（room_categories），格子里直接改。这一批只存、只配，
-- 前台开房、计费、结账照旧走原来的路（新收法接计费是 5e 的事；门店开关「新房费计价」不动）。
--   ① room_groups：房间类型（组头）——板块、开房派不派技师、业态、房态上放在哪个页签、商品类目（JG27，存类目编码，空 = 照第 6.3 节的默认）；
--      删照 987 的做法（停用 + 删除标记），同一店在用的不重名；
--   ② room_categories 加 group_id（归哪一组，空 = 还没归组的旧房型）、capacity（几人，价格表「人数」）；名称从 12 字放宽到 24 字
--      （同组重名的按人数补成「· 单人 / 双人」，5b 的上限是 24）；
--   ③ room_category_fee_plans 加 5a RoomPricePlan 的格子：price_mode（6 种收法）、免费分钟、起开价与起开小时、之后每小时、封顶价与封顶小时、
--      过夜价、套餐档、整点后不加收的分钟、房费记哪项营业额（JG21）。按人按小时的「每人价」就是起开价与之后每小时（都按每人），不另加列。
--      旧的收费方式 mode 去掉 NOT NULL：只由价格表建的行 mode 为空，旧计费（loadFeePlans / feePlansByCategory）只读 mode 不为空的行，
--      所以价格表新建的行不会改变现在的收费；已有的行 mode 都不为空，照旧；
--   ④ room_price_changes：价格表的改动记录（谁、什么时候、旧 → 新、哪几格，能改回去），只追加。
-- 外键、CHECK 先 NOT VALID，1001 再 VALIDATE；外键各建索引。
-- 风险已知：只加表、加可空列与带常量默认值的列（不重写表）；名称的 CHECK 只放宽（12 → 24 字），旧行都合；mode 去掉 NOT NULL 只放宽，
--          旧行一行不改，旧计费的读法在同一个提交里加了「mode 不为空」，价格表建的行不进旧计费。不改已有数据，不加操作编号类型、岗位。
-- 回滚：先 docs/rollback/1001_room_price_table_validate.down.sql，再 docs/rollback/1000_room_price_table.down.sql。

-- ───────────── ① 房间类型（组头） ─────────────
CREATE TABLE room_groups (
  id                    bigserial PRIMARY KEY,
  store_id              bigint NOT NULL DEFAULT yuzu_store(),
  name                  text NOT NULL,
  department            text NOT NULL DEFAULT '',
  dispatch_technician   boolean NOT NULL DEFAULT false,
  business_type         text NOT NULL DEFAULT '',
  board_tab             text NOT NULL DEFAULT '',
  product_category_code text NOT NULL DEFAULT '',
  sort_order            integer NOT NULL DEFAULT 0,
  active                boolean NOT NULL DEFAULT true,
  version               integer NOT NULL DEFAULT 1,
  created_by            bigint NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            bigint NOT NULL,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  deleted_by            bigint
);
ALTER TABLE room_groups ADD CONSTRAINT room_groups_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX room_groups_store_id_fk_idx ON room_groups (store_id);
CREATE INDEX room_groups_created_by_fk_idx ON room_groups (created_by);
CREATE INDEX room_groups_updated_by_fk_idx ON room_groups (updated_by);
CREATE INDEX room_groups_deleted_by_fk_idx ON room_groups (deleted_by) WHERE deleted_by IS NOT NULL;
CREATE UNIQUE INDEX room_groups_name_uq ON room_groups (store_id, lower(btrim(name))) WHERE deleted_at IS NULL;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 12 AND name = btrim(name)) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_department_check CHECK (department IN ('', 'kangmei', 'leisure')) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_text_check
  CHECK (char_length(business_type) <= 8 AND char_length(board_tab) <= 12 AND board_tab = btrim(board_tab)) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_product_category_check
  CHECK (product_category_code = '' OR product_category_code ~ '^[A-Z]{2}-[0-9]{2}(-[0-9]{2})?$') NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_numbers_check CHECK (sort_order BETWEEN 0 AND 9999 AND version >= 1) NOT VALID;
ALTER TABLE room_groups ADD CONSTRAINT room_groups_deleted_check
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL) AND (deleted_at IS NULL OR NOT active)) NOT VALID;

COMMENT ON TABLE room_groups IS '房间类型（价格表的组头，店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 3 节）：一组房型共用的板块、派不派技师、业态、房态页签、商品类目；删 = 停用 + 删除标记';
COMMENT ON COLUMN room_groups.name IS '房间类型名（按摩房、足浴包房、客房、娱乐区……），同店在用的不重名';
COMMENT ON COLUMN room_groups.department IS '板块：kangmei 康美养生 / leisure 休闲娱乐；空 = 照业态分';
COMMENT ON COLUMN room_groups.dispatch_technician IS '开房派不派技师（按摩类房派）';
COMMENT ON COLUMN room_groups.business_type IS '业态（spaces.business_type 的写法，JG16）：这一组的房一样，组头设一次；空 = 没设';
COMMENT ON COLUMN room_groups.board_tab IS '房态上放在哪个页签；空 = 一个房间类型一个页签（用组名），几组写同一个名字就放进同一个页签';
COMMENT ON COLUMN room_groups.product_category_code IS '商品类目编码（JG27，如 FX-01、YL-02）：组里的房型在商品库都归这一类；空 = 照第 6.3 节的默认';
COMMENT ON COLUMN room_groups.version IS '版本号：保存时带看到的版本，别人先改过就拒绝';
COMMENT ON COLUMN room_groups.deleted_at IS '删除标记（照迁移 987）：后台看不到，历史照旧';

-- ───────────── ② 房型归组、人数、名称放宽 ─────────────
ALTER TABLE room_categories ADD COLUMN group_id bigint;
ALTER TABLE room_categories ADD COLUMN capacity smallint;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_group_id_fkey FOREIGN KEY (group_id) REFERENCES room_groups (id) NOT VALID;
CREATE INDEX room_categories_group_id_fk_idx ON room_categories (group_id) WHERE group_id IS NOT NULL;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_capacity_check CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 999) NOT VALID;
ALTER TABLE room_categories DROP CONSTRAINT room_categories_name_check;
ALTER TABLE room_categories ADD CONSTRAINT room_categories_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 24) NOT VALID;
COMMENT ON COLUMN room_categories.group_id IS '归哪个房间类型（room_groups，价格表的组）；空 = 还没归组的旧房型';
COMMENT ON COLUMN room_categories.capacity IS '几人（价格表「人数」）；空 = 没写';
COMMENT ON COLUMN room_categories.fee_note IS '费用备注（房型台账导入，保留换行）；价格表的「备注」也写在这里';

-- ───────────── ③ 收费方案的 6 种收法 ─────────────
ALTER TABLE room_category_fee_plans ALTER COLUMN mode DROP NOT NULL;
ALTER TABLE room_category_fee_plans
  ADD COLUMN price_mode         text,
  ADD COLUMN free_minutes       smallint,
  ADD COLUMN start_price        integer,
  ADD COLUMN start_hours        smallint,
  ADD COLUMN plan_hour_price    integer,
  ADD COLUMN cap_price          integer,
  ADD COLUMN cap_hours          smallint,
  ADD COLUMN overnight_price    integer,
  ADD COLUMN tiers              jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN plan_grace_minutes smallint,
  ADD COLUMN revenue_item       text NOT NULL DEFAULT '';
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_price_mode_check
  CHECK (price_mode IS NULL OR price_mode IN ('massage', 'hourly', 'package', 'hotel', 'person', 'free')) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_has_mode_check CHECK (mode IS NOT NULL OR price_mode IS NOT NULL) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_plan_price_check
  CHECK (
    (start_price IS NULL OR start_price BETWEEN 1 AND 10000000) AND (plan_hour_price IS NULL OR plan_hour_price BETWEEN 1 AND 10000000)
    AND (cap_price IS NULL OR cap_price BETWEEN 1 AND 10000000) AND (overnight_price IS NULL OR overnight_price BETWEEN 1 AND 10000000)
  ) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_plan_time_check
  CHECK (
    (free_minutes IS NULL OR free_minutes BETWEEN 0 AND 180) AND (start_hours IS NULL OR start_hours BETWEEN 1 AND 72)
    AND (cap_hours IS NULL OR cap_hours BETWEEN 1 AND 72) AND (plan_grace_minutes IS NULL OR plan_grace_minutes BETWEEN 0 AND 59)
  ) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_tiers_check
  CHECK (jsonb_typeof(tiers) = 'array' AND jsonb_array_length(tiers) <= 6) NOT VALID;
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_revenue_item_check
  CHECK (char_length(revenue_item) <= 12 AND revenue_item = btrim(revenue_item)) NOT VALID;
-- 没选新收法的行新格子都空着（各收法该填什么由应用按 @shared/room-price-plan 核对）
ALTER TABLE room_category_fee_plans ADD CONSTRAINT room_category_fee_plans_plan_shape_check
  CHECK (
    price_mode IS NOT NULL OR (
      free_minutes IS NULL AND start_price IS NULL AND start_hours IS NULL AND plan_hour_price IS NULL AND cap_price IS NULL
      AND cap_hours IS NULL AND overnight_price IS NULL AND jsonb_array_length(tiers) = 0 AND plan_grace_minutes IS NULL
    )
  ) NOT VALID;

COMMENT ON COLUMN room_category_fee_plans.mode IS '旧的收费方式 none / hourly / package / hotel（第 2 批）；空 = 只由价格表设过（旧计费不读这一行）';
COMMENT ON COLUMN room_category_fee_plans.price_mode IS '价格表的收法（5a RoomPricePlan）：massage 按摩后计时 / hourly 按小时 / package 只卖套餐 / hotel 客房 / person 按人按小时 / free 不收；空 = 没设。5e 接计费前只存不收';
COMMENT ON COLUMN room_category_fee_plans.free_minutes IS '按摩后计时：最后一位技师下钟后免费几分钟（默认 30）';
COMMENT ON COLUMN room_category_fee_plans.start_price IS '起开价（分）：按小时起开、客房钟点价、按人按小时每人起开';
COMMENT ON COLUMN room_category_fee_plans.start_hours IS '起开管几小时：按小时起开、客房钟点、按人按小时';
COMMENT ON COLUMN room_category_fee_plans.plan_hour_price IS '之后每小时（分）：按摩后计时、按小时、客房超时、按人按小时（每人）';
COMMENT ON COLUMN room_category_fee_plans.cap_price IS '按小时：封顶价（分）';
COMMENT ON COLUMN room_category_fee_plans.cap_hours IS '按小时：封顶管几小时';
COMMENT ON COLUMN room_category_fee_plans.overnight_price IS '过夜价（分）：按摩后计时 0 点后封顶、客房过夜、按小时写纯数字的过夜价';
COMMENT ON COLUMN room_category_fee_plans.tiers IS '只卖套餐的几档 [{"hours": 时长, "price": 分}]，按小时数从少到多';
COMMENT ON COLUMN room_category_fee_plans.plan_grace_minutes IS '整点后几分钟不加收（客房是钟点超时宽限）；空 = 默认（10，客房 15）';
COMMENT ON COLUMN room_category_fee_plans.revenue_item IS '房费记哪项营业额（JG21）；空 = 记在房间类型（组名）下';

-- ───────────── ④ 改动记录 ─────────────
CREATE TABLE room_price_changes (
  id                 bigserial PRIMARY KEY,
  store_id           bigint NOT NULL DEFAULT yuzu_store(),
  group_id           bigint,
  category_id        bigint,
  action             text NOT NULL,
  fields             text[] NOT NULL DEFAULT '{}',
  before             jsonb,
  after              jsonb NOT NULL,
  note               text NOT NULL DEFAULT '',
  reverted_change_id bigint,
  created_by         bigint NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_group_id_fkey FOREIGN KEY (group_id) REFERENCES room_groups (id) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_category_id_fkey FOREIGN KEY (category_id) REFERENCES room_categories (id) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_reverted_change_id_fkey FOREIGN KEY (reverted_change_id) REFERENCES room_price_changes (id) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
CREATE INDEX room_price_changes_store_idx ON room_price_changes (store_id, id DESC);
CREATE INDEX room_price_changes_group_id_fk_idx ON room_price_changes (group_id, id DESC) WHERE group_id IS NOT NULL;
CREATE INDEX room_price_changes_category_id_fk_idx ON room_price_changes (category_id, id DESC) WHERE category_id IS NOT NULL;
CREATE INDEX room_price_changes_reverted_change_id_fk_idx ON room_price_changes (reverted_change_id) WHERE reverted_change_id IS NOT NULL;
CREATE INDEX room_price_changes_created_by_fk_idx ON room_price_changes (created_by);
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_target_check CHECK (group_id IS NOT NULL OR category_id IS NOT NULL) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_action_check CHECK (action IN ('create', 'edit', 'batch', 'import', 'revert', 'delete')) NOT VALID;
ALTER TABLE room_price_changes ADD CONSTRAINT room_price_changes_shape_check
  CHECK (cardinality(fields) <= 40 AND char_length(note) <= 200 AND jsonb_typeof(after) = 'object' AND (before IS NULL OR jsonb_typeof(before) = 'object')) NOT VALID;
CREATE TRIGGER room_price_changes_immutable BEFORE UPDATE OR DELETE ON room_price_changes FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();

COMMENT ON TABLE room_price_changes IS '价格表的改动记录（店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 3 节）：每行记谁、什么时候、哪几格、旧 → 新，能改回去；只追加';
COMMENT ON COLUMN room_price_changes.action IS 'create 新建 / edit 改一行 / batch 一起改 / import 导入 / revert 改回去 / delete 删';
COMMENT ON COLUMN room_price_changes.fields IS '改了哪几格（价格表的列名）';
COMMENT ON COLUMN room_price_changes.before IS '改前这几格的值（金额是分）；新建为空';
COMMENT ON COLUMN room_price_changes.after IS '改后这几格的值（金额是分）';
COMMENT ON COLUMN room_price_changes.note IS '一句话说明（一起改、导入《文件名》、改回第几条）';
COMMENT ON COLUMN room_price_changes.reverted_change_id IS '改回去的是哪一条改动记录';
