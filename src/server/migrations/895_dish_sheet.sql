-- 菜品 SKU 表第 1 批「表与换算」（店主 2026-12-14《菜品SKU-模版》，设计见 docs/DISH_SKU_MATRIX.md 第 3、4.4、10 节，
-- docs/PENDING_DECISIONS.md SM1–SM26）：菜品管理里导出、上传一张《菜品SKU》表（一行一个 SKU），整份核对、一次生效、能整份退回上一份。
--   ① kitchen_stations.outlet：出品档口属于哪一处（餐厅 / 水吧 / 果吧）。空 = 照以前按名字推断（名字带「水吧」「果吧」的算那一处，
--      别的算餐厅）；表里一道菜挂在哪个档口，就算哪一处的菜（几个档口要属于同一处）。
--   ② dish_sheet_uploads：每次上传菜品表留一份——上传前、上传后的整张表（行的内容，不是文件）、经办人、退回的时刻与经办人；
--      「退回上一份」照上传前那一张重新生效。按店分（出餐位置是按店的）。
--   ③ 菜品操作编号 dish_ops 的类型多两种 sheet（上传菜品表）、sheet_rollback（退回上一份），在当时的约束上追加（写法同 955）。
-- 外键、CHECK 先 NOT VALID，896 再 VALIDATE；外键各建索引。
-- 风险已知：只加一列（可空、没有默认值，不改已有的行）、一张新表与操作编号的类型；dish_ops 每次菜品操作一行，
-- 行数很少：类型约束删了马上加回、当场核对（同 955）。
-- 回滚：先 docs/rollback/896_dish_sheet_validate.down.sql，再 docs/rollback/895_dish_sheet.down.sql。

-- ───────────── ① 档口属于哪一处 ─────────────
ALTER TABLE kitchen_stations ADD COLUMN outlet text;
ALTER TABLE kitchen_stations ADD CONSTRAINT kitchen_stations_outlet_check CHECK (outlet IS NULL OR outlet IN ('restaurant', 'water', 'fruit')) NOT VALID;
COMMENT ON COLUMN kitchen_stations.outlet IS '属于哪一处：restaurant 餐厅 / water 水吧 / fruit 果吧（菜品 SKU 表 SM1）；空 = 照名字推断（带「水吧」「果吧」的算那一处，别的算餐厅）';

-- ───────────── ② 每次上传菜品表留一份 ─────────────
CREATE TABLE dish_sheet_uploads (
  id              bigserial PRIMARY KEY,
  store_id        bigint NOT NULL DEFAULT yuzu_store(),
  kind            text NOT NULL DEFAULT 'upload',
  file_name       text NOT NULL DEFAULT '',
  before_rows     jsonb NOT NULL,
  after_rows      jsonb NOT NULL,
  summary         text NOT NULL DEFAULT '',
  staff_id        bigint NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  rolled_back_at  timestamptz,
  rolled_back_by  bigint
);
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES staff (id) NOT VALID;
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_rolled_back_by_fkey FOREIGN KEY (rolled_back_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_kind_check CHECK (kind IN ('upload', 'rollback')) NOT VALID;
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_rows_check CHECK (jsonb_typeof(before_rows) = 'array' AND jsonb_typeof(after_rows) = 'array') NOT VALID;
ALTER TABLE dish_sheet_uploads ADD CONSTRAINT dish_sheet_uploads_rolled_back_check CHECK ((rolled_back_at IS NULL) = (rolled_back_by IS NULL)) NOT VALID;
CREATE INDEX dish_sheet_uploads_store_id_fk_idx ON dish_sheet_uploads (store_id, id);
CREATE INDEX dish_sheet_uploads_staff_id_fk_idx ON dish_sheet_uploads (staff_id);
CREATE INDEX dish_sheet_uploads_rolled_back_by_fk_idx ON dish_sheet_uploads (rolled_back_by) WHERE rolled_back_by IS NOT NULL;

COMMENT ON TABLE dish_sheet_uploads IS '菜品 SKU 表每次上传（或退回上一份）留一份（店主 2026-12-14，SM7、docs/DISH_SKU_MATRIX.md 第 3 节）：上传前后的整张表（每行 SKU 编码、菜名、分类、出餐时间、出餐位置、档口、售价；售价单位分），退回时照上传前那一张重新生效';
COMMENT ON COLUMN dish_sheet_uploads.kind IS 'upload 上传菜品表 / rollback 退回上一份（退回也留一份，能看到谁退的）';
COMMENT ON COLUMN dish_sheet_uploads.before_rows IS '生效以前的整张表（同导出的样子，售价单位分）';
COMMENT ON COLUMN dish_sheet_uploads.after_rows IS '这一次生效的整张表（售价单位分）';
COMMENT ON COLUMN dish_sheet_uploads.rolled_back_at IS '被「退回上一份」退掉的时刻；空 = 没退';

-- ───────────── ③ 菜品操作编号的类型 ─────────────
DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''sheet'' OR op_type = ''sheet_rollback'')', expression);
END $$;
