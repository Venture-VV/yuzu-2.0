-- 技师板块第 5 批（店主 2026-12-16，设计见 docs/TECH_1216.md 第 5.4、7、9 节；JF14、JF22）：名册加对客资料。
--   ① intro：一句话简介（对客屏的技师详情里显示，最多 40 字，默认空）；
--   ② skill_tags：擅长标签（最多 6 个、每个最多 8 字，默认没有）；
--   ③ customer_visible：对客展示开关（JF22：默认关，本人同意后店长打开；没开的不上对客屏）；
--   ④ photo2_id、photo3_id：第 2、3 张照片（工作照、生活照），与 photo_id 一样指向 technician_photos；
--      原来的单张照片照旧在 photo_id，当第 1 张（封面），不搬数据。三张共用 photo_version（换哪一张都加 1）。
-- 外键、CHECK 先 NOT VALID，709 再 VALIDATE；外键各建部分索引（照 480 的 technicians_photo_id_fk_idx）。
-- 风险已知：只加可空列与带常量默认值的列（不重写表），不改现有数据；已有技师的对客展示一律是关。
-- 回滚：先 docs/rollback/709_technician_profile_validate.down.sql，再 docs/rollback/708_technician_profile.down.sql。

ALTER TABLE technicians
  ADD COLUMN intro            text NOT NULL DEFAULT '',
  ADD COLUMN skill_tags       text[] NOT NULL DEFAULT '{}',
  ADD COLUMN customer_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN photo2_id        bigint,
  ADD COLUMN photo3_id        bigint;

ALTER TABLE technicians ADD CONSTRAINT technicians_photo2_id_fkey FOREIGN KEY (photo2_id) REFERENCES technician_photos (id) NOT VALID;
ALTER TABLE technicians ADD CONSTRAINT technicians_photo3_id_fkey FOREIGN KEY (photo3_id) REFERENCES technician_photos (id) NOT VALID;
ALTER TABLE technicians ADD CONSTRAINT technicians_intro_check CHECK (char_length(intro) <= 40 AND intro = btrim(intro)) NOT VALID;
ALTER TABLE technicians ADD CONSTRAINT technicians_skill_tags_check CHECK (cardinality(skill_tags) <= 6 AND array_position(skill_tags, NULL) IS NULL) NOT VALID;

CREATE INDEX technicians_photo2_id_fk_idx ON technicians (photo2_id) WHERE photo2_id IS NOT NULL;  -- → technician_photos
CREATE INDEX technicians_photo3_id_fk_idx ON technicians (photo3_id) WHERE photo3_id IS NOT NULL;  -- → technician_photos

COMMENT ON COLUMN technicians.intro IS '一句话简介（技师板块第 5 批，对客屏技师详情里显示；最多 40 字，默认空）';
COMMENT ON COLUMN technicians.skill_tags IS '擅长标签（技师板块第 5 批，对客屏技师详情里显示；最多 6 个、每个最多 8 字，长度在服务端核对）';
COMMENT ON COLUMN technicians.customer_visible IS '对客展示（JF22）：本人同意后店长打开；没开、没照片的不上对客屏（技师榜单、座位屏），员工侧照常显示';
COMMENT ON COLUMN technicians.photo2_id IS '第 2 张照片（工作照，技师板块第 5 批）；第 1 张（封面）仍是 photo_id；三张共用 photo_version';
COMMENT ON COLUMN technicians.photo3_id IS '第 3 张照片（生活照，技师板块第 5 批）；第 1 张（封面）仍是 photo_id；三张共用 photo_version';
