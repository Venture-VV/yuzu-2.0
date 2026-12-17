-- yuzu:no-transaction
-- 708_technician_profile.sql 的外键与 CHECK 校验（新列都是默认值或空，校验很快）。
-- 风险已知：新列没有旧数据（默认空串、空数组、NULL），VALIDATE 不会失败。
-- 回滚：docs/rollback/709_technician_profile_validate.down.sql。

ALTER TABLE technicians VALIDATE CONSTRAINT technicians_photo2_id_fkey;
ALTER TABLE technicians VALIDATE CONSTRAINT technicians_photo3_id_fkey;
ALTER TABLE technicians VALIDATE CONSTRAINT technicians_intro_check;
ALTER TABLE technicians VALIDATE CONSTRAINT technicians_skill_tags_check;
