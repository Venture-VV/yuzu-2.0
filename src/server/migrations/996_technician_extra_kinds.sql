-- 技师板块第 4 批：多工种与总排位（店主 2026-12-16，设计见 docs/TECH_1216.md 第 3.1、3.3、4、9、10 节；决定 JF1，待确认（默认做法））。
--   名册加「兼做工种」extra_kinds：一位技师除了主工种（technicians.kind，不变，提成照主工种）还会做的工种，可以多个，不含主工种。
--   排位改成一条总队：technician_status.queue_key 本来就是每位技师一个值、全店按它排（越早越靠前，同一刻按技师编号），
--   以前只是按主工种分开数；现在总排位按 queue_key 数，某工种的排位是总队里会这个工种（主或兼）的人依次数。所以排位不用迁数据：
--   升级前后每位技师的 queue_key 不变，各工种里的先后与升级前一样，几个工种交错的先后就是各自的回队时刻。
-- CHECK 先 NOT VALID，997 再 VALIDATE：不含空串和空值、不含主工种、最多 8 个、合起来不超过 8 × 12 个字（工种名最多 12 个字由程序核对）。
-- 不加操作编号类型、不动「确认作废」约束（名册保存照旧不带操作编号）。
-- 风险已知：只加一列带常量默认值（空数组，不重写表、不改现有数据），旧行都是空数组，约束必然成立。
-- 回滚：先 docs/rollback/997_technician_extra_kinds_validate.down.sql，再 docs/rollback/996_technician_extra_kinds.down.sql。

ALTER TABLE technicians ADD COLUMN extra_kinds text[] NOT NULL DEFAULT '{}';

ALTER TABLE technicians ADD CONSTRAINT technicians_extra_kinds_check CHECK (
  cardinality(extra_kinds) <= 8
  AND array_position(extra_kinds, NULL) IS NULL
  AND array_position(extra_kinds, '') IS NULL
  AND NOT (kind = ANY (extra_kinds))
  AND char_length(array_to_string(extra_kinds, '')) <= 96
) NOT VALID;

COMMENT ON COLUMN technicians.extra_kinds IS '兼做工种（技师板块第 4 批，JF1）：主工种 kind 之外还会做的工种，可多个、不含主工种；钟房排位里这位技师在这几个工种的队里都出现（一条总队按 technician_status.queue_key 排），提成照主工种';
