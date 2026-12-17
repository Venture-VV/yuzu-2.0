-- 回滚 708_technician_profile.sql（先回滚 709）：删掉名册的对客资料列。
-- 会丢掉这几列里填过的简介、擅长标签、对客展示开关与第 2、3 张照片的挂法（照片本身在 technician_photos，只追加，不删）；
-- 回滚前先导出这几列备查：COPY (SELECT id, tech_no, intro, skill_tags, customer_visible, photo2_id, photo3_id FROM technicians) TO STDOUT;
-- 应用要先退回 708 之前的版本（新代码读这几列）。
BEGIN;
DROP INDEX IF EXISTS technicians_photo2_id_fk_idx;
DROP INDEX IF EXISTS technicians_photo3_id_fk_idx;
ALTER TABLE technicians
  DROP CONSTRAINT IF EXISTS technicians_photo2_id_fkey,
  DROP CONSTRAINT IF EXISTS technicians_photo3_id_fkey,
  DROP CONSTRAINT IF EXISTS technicians_intro_check,
  DROP CONSTRAINT IF EXISTS technicians_skill_tags_check,
  DROP COLUMN IF EXISTS intro,
  DROP COLUMN IF EXISTS skill_tags,
  DROP COLUMN IF EXISTS customer_visible,
  DROP COLUMN IF EXISTS photo2_id,
  DROP COLUMN IF EXISTS photo3_id;
DELETE FROM schema_migrations WHERE version = '708_technician_profile.sql';
COMMIT;
