-- 菜品理顺第 2 批（第一步）：平板上的图文跟着菜品走（店主 2026-12-13，设计见 docs/DISH_UNIFY.md 第 4 节，docs/PENDING_DECISIONS.md LS3、LS10）。
--   「电子菜单的这个菜品图文是不是与价目与套餐里导入菜品功能冗余了，是不是应该整合去掉」——菜名、英文、单位、图片、介绍只存一份，在菜品上。
--   · service_items 加平板用的几列：平板菜名（空 = 用菜名）、名称后的小字（卖点）、介绍、属性行（口味标签）与它们的英文、单位的英文、详情大图。
--     英文名、单位、图片沿用 dish_name_en、dish_unit、dish_image_id（迁移 196、922）。平板一道菜（一张卡）的图文读它第一个规格的那道菜。
--   · 升级搬数据（LS10）：电子菜单里没删的每道菜，把图文搬到它第一个规格（sort_no、item_id 最小）的那道菜上；两边都有、又不一样的以电子菜单为准
--     （平板现在显示的就是它，升级后逐道不变），电子菜单空着的（英文名、图片）留菜品原来的。改了哪几道、几个收银项目合成一张卡的，
--     记进 settings 的 dish_media_moved（菜品管理顶上列清单）。电子菜单那几列不删（回滚时旧代码还读它），以后不再写。
--   · 菜品操作编号多一种 media（只改图文，LS3），在当时的约束上追加。
-- 新列都有常量默认值（不重写表）；CHECK、外键先 NOT VALID，同一份迁移里马上 VALIDATE（service_items 几千行、新列都是默认值，核对很快；
--   与 600 的写法一样，迁移号 930 以后都已有人预留）。外键建索引。
-- 风险已知：只加列、在当时的约束上追加；UPDATE service_items 只改电子菜单里有的那几道菜（带 WHERE），改前的值记在 dish_media_moved 里。
-- 回滚见 docs/rollback/929_dish_media.down.sql。

ALTER TABLE service_items
  ADD COLUMN dish_menu_name text NOT NULL DEFAULT '',
  ADD COLUMN dish_tagline text NOT NULL DEFAULT '',
  ADD COLUMN dish_tagline_en text NOT NULL DEFAULT '',
  ADD COLUMN dish_intro text NOT NULL DEFAULT '',
  ADD COLUMN dish_intro_en text NOT NULL DEFAULT '',
  ADD COLUMN dish_attrs text[] NOT NULL DEFAULT '{}',
  ADD COLUMN dish_attrs_en text[] NOT NULL DEFAULT '{}',
  ADD COLUMN dish_unit_en text NOT NULL DEFAULT '',
  ADD COLUMN dish_detail_image_id bigint;

ALTER TABLE service_items ADD CONSTRAINT service_items_dish_media_check CHECK (
  char_length(dish_menu_name) <= 32 AND char_length(dish_tagline) <= 40 AND char_length(dish_tagline_en) <= 80
  AND char_length(dish_intro) <= 200 AND char_length(dish_intro_en) <= 400
  AND cardinality(dish_attrs) <= 3 AND cardinality(dish_attrs_en) <= 3 AND char_length(dish_unit_en) <= 12
) NOT VALID;
ALTER TABLE service_items ADD CONSTRAINT service_items_dish_detail_image_id_fkey FOREIGN KEY (dish_detail_image_id) REFERENCES emenu_images (id) NOT VALID;
ALTER TABLE service_items VALIDATE CONSTRAINT service_items_dish_media_check;
ALTER TABLE service_items VALIDATE CONSTRAINT service_items_dish_detail_image_id_fkey;
CREATE INDEX service_items_dish_detail_image_id_fk_idx ON service_items (dish_detail_image_id) WHERE dish_detail_image_id IS NOT NULL;

COMMENT ON COLUMN service_items.dish_menu_name IS '平板上显示的菜名（菜品理顺 LS10）：空 = 用菜名；升级时电子菜单里的菜名与菜名不一样的写在这里（平板不变）。账单、出品单照旧记菜名';
COMMENT ON COLUMN service_items.dish_tagline IS '平板上菜名后面的小字（卖点）：（煎档）、(2只)；最多 40 个字';
COMMENT ON COLUMN service_items.dish_tagline_en IS '小字的英文；空着时平板英文模式显示中文';
COMMENT ON COLUMN service_items.dish_intro IS '平板上的介绍；最多 200 个字';
COMMENT ON COLUMN service_items.dish_intro_en IS '介绍的英文；最多 400 个字符';
COMMENT ON COLUMN service_items.dish_attrs IS '平板上的属性行（口味标签）：产地：法国 / 年份：NV，最多 3 行';
COMMENT ON COLUMN service_items.dish_attrs_en IS '属性行的英文（一行一条，最多 3 条）';
COMMENT ON COLUMN service_items.dish_unit_en IS '单位的英文（份 → portion）；空 = 用内置的常见单位英文';
COMMENT ON COLUMN service_items.dish_detail_image_id IS '平板上点开一道菜看的详情大图（菜品理顺 LS3）；空 = 用列表那张图';

-- 搬数据：先记下改了什么（改前的值），再改。几个收银项目合成一张卡的，平板上照旧显示卡名，卡名不写到第一个规格的菜上
WITH firsts AS (
  SELECT DISTINCT ON (sp.dish_id) sp.dish_id, sp.item_id, count(*) OVER (PARTITION BY sp.dish_id) AS specs
  FROM emenu_dish_specs sp JOIN emenu_dishes d ON d.id = sp.dish_id
  WHERE d.deleted_at IS NULL
  ORDER BY sp.dish_id, sp.sort_no, sp.item_id
), diffs AS (
  SELECT i.id AS item_id, i.name, d.name AS emenu_name,
         array_remove(ARRAY[
           CASE WHEN f.specs = 1 AND d.name <> i.name THEN '平板菜名' END,
           CASE WHEN d.name_en <> '' AND i.dish_name_en <> '' AND d.name_en <> i.dish_name_en THEN '英文名' END,
           CASE WHEN i.dish_unit <> '' AND d.unit <> i.dish_unit THEN '单位' END,
           CASE WHEN d.image_id IS NOT NULL AND i.dish_image_id IS NOT NULL AND d.image_id <> i.dish_image_id THEN '图片' END
         ], NULL) AS fields
  FROM firsts f JOIN emenu_dishes d ON d.id = f.dish_id JOIN service_items i ON i.id = f.item_id
), combined AS (
  SELECT d.name AS emenu_name, array_agg(i.name ORDER BY sp.sort_no, sp.item_id) AS items
  FROM emenu_dishes d JOIN emenu_dish_specs sp ON sp.dish_id = d.id JOIN service_items i ON i.id = sp.item_id
  WHERE d.deleted_at IS NULL GROUP BY d.id, d.name HAVING count(*) > 1
)
INSERT INTO settings (key, value)
SELECT 'dish_media_moved', jsonb_build_object(
  'at', now(),
  'moved', coalesce((SELECT jsonb_agg(jsonb_build_object('itemId', item_id, 'name', name, 'emenuName', emenu_name, 'fields', to_jsonb(fields)) ORDER BY item_id)
                     FROM diffs WHERE cardinality(fields) > 0), '[]'::jsonb),
  'combined', coalesce((SELECT jsonb_agg(jsonb_build_object('emenuName', emenu_name, 'items', to_jsonb(items)) ORDER BY emenu_name) FROM combined), '[]'::jsonb)
)
ON CONFLICT (key) DO NOTHING;

WITH firsts AS (
  SELECT DISTINCT ON (sp.dish_id) sp.dish_id, sp.item_id, count(*) OVER (PARTITION BY sp.dish_id) AS specs
  FROM emenu_dish_specs sp JOIN emenu_dishes d ON d.id = sp.dish_id
  WHERE d.deleted_at IS NULL
  ORDER BY sp.dish_id, sp.sort_no, sp.item_id
)
UPDATE service_items i SET
  dish_menu_name = CASE WHEN f.specs = 1 AND d.name <> i.name THEN d.name ELSE '' END,
  dish_name_en = CASE WHEN d.name_en <> '' THEN d.name_en ELSE i.dish_name_en END,
  dish_unit = CASE WHEN d.unit <> '' THEN d.unit ELSE i.dish_unit END,
  dish_image_id = coalesce(d.image_id, i.dish_image_id),
  dish_tagline = d.tagline, dish_tagline_en = d.tagline_en,
  dish_intro = d.description, dish_intro_en = d.description_en,
  dish_attrs = d.attrs, dish_attrs_en = d.attrs_en,
  dish_unit_en = d.unit_en, dish_detail_image_id = d.detail_image_id
FROM firsts f JOIN emenu_dishes d ON d.id = f.dish_id
WHERE i.id = f.item_id;

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
  WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
  IF expression IS NULL THEN RAISE EXCEPTION '菜品操作编号的类型约束 dish_ops_op_type_check 不存在'; END IF;
  ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
  EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK ((%s) OR op_type = ''media'')', expression);
END $$;
