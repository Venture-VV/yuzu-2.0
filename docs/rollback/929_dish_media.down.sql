-- 回滚 929_dish_media.sql：去掉菜品上平板用的几列与搬数据的清单；菜品操作编号的 media 类型收回。
-- 电子菜单（emenu_dishes）那几列升级时没动，回滚后旧代码照旧读它们（升级以后在菜品管理里改的图文回滚后不在平板上）。
-- 升级时搬到 dish_name_en、dish_unit、dish_image_id 上的值不还原（改前的值记在 settings 的 dish_media_moved 里，回滚前先导出看）。
-- 菜品操作编号只追加、不删：已经记过 media 的库，类型约束保持放宽（只发一条提示）。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM dish_ops WHERE op_type = 'media') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint
    WHERE conrelid = 'dish_ops'::regclass AND conname = 'dish_ops_op_type_check';
    ALTER TABLE dish_ops DROP CONSTRAINT dish_ops_op_type_check;
    EXECUTE format('ALTER TABLE dish_ops ADD CONSTRAINT dish_ops_op_type_check CHECK (%s)',
      replace(expression, ' OR (op_type = ''media''::text)', ''));
  ELSE
    RAISE NOTICE '已有「只改图文」的操作编号，dish_ops_op_type_check 保持放行 media';
  END IF;
END $$;
DELETE FROM settings WHERE key = 'dish_media_moved';
DROP INDEX service_items_dish_detail_image_id_fk_idx;
ALTER TABLE service_items DROP CONSTRAINT service_items_dish_detail_image_id_fkey;
ALTER TABLE service_items DROP CONSTRAINT service_items_dish_media_check;
ALTER TABLE service_items
  DROP COLUMN dish_menu_name, DROP COLUMN dish_tagline, DROP COLUMN dish_tagline_en, DROP COLUMN dish_intro, DROP COLUMN dish_intro_en,
  DROP COLUMN dish_attrs, DROP COLUMN dish_attrs_en, DROP COLUMN dish_unit_en, DROP COLUMN dish_detail_image_id;
DELETE FROM schema_migrations WHERE version = '929_dish_media.sql';
