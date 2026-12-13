-- 菜品理顺第 4a 批（店主 2026-12-13，设计见 docs/DISH_UNIFY.md 第 6 节「做成的样子·第 4a 批」）：菜品管理上架、下架起写回价目表那一项。
-- 这一批以前在菜品管理下架的、对接了价目表的菜，那时下架没写回，生效中的价目表里那一项还在用：下一次切换生效会把它们又上架
-- （员工看到的是「我下架的菜自己又上架了」）。升级时对齐一次：
--   · 本店（编号 1；第二家店的价目表只写本店价、不建菜）生效中的价目表里，对接的菜（挂了档口、不要技师）下架了、没删、
--     那一项还在用、没删的：那一项停用、版本号加一；
--   · 导好还没切换的草稿里同名键、还在用的那一项一起停用（与菜品管理下架写回草稿同一个规矩：草稿跟生效中的一样时一起改）；
--   · 每一项记一条改价留痕（动作 deactivate、不算改价，原因「升级对齐：菜品管理里已下架」，经办人记这份价目表的生效人，没有记导入人）。
-- 风险已知：只改条目的 active 与 version，不改价、不改名、不删；只动上面那几项，平板、点单页现在看到的不变（菜本来就下架）；
--   改价留痕只追加。名称键在库里照代码 priceNameKey 算（去空白、转小写）；个别名字里有库认不出的空白字符时对不上、那一项不动，照旧是升级前的样子。
-- 不建表、不改表结构，数据字典不变。回滚：docs/rollback/949_dish_active_align.down.sql。

CREATE FUNCTION pg_temp.entry_json(e price_catalog_entries) RETURNS jsonb LANGUAGE sql STABLE AS $$
  -- 改价留痕的改前、改后存页面用的字段名（camelCase），与代码里 logChange 写的一样
  SELECT jsonb_object_agg(
    (SELECT string_agg(CASE WHEN o = 1 THEN p ELSE initcap(p) END, '' ORDER BY o) FROM unnest(string_to_array(j.k, '_')) WITH ORDINALITY AS t (p, o)),
    j.v)
  FROM jsonb_each(to_jsonb(e)) AS j (k, v)
$$;

CREATE FUNCTION pg_temp.name_key(e price_catalog_entries) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT e.sheet || '|' || e.section || '|' || e.category || '|' || lower(regexp_replace(e.name, '[[:space:]　 ]+', '', 'g'))
$$;

CREATE TEMP TABLE dish_align ON COMMIT DROP AS
SELECT e.id AS entry_id, coalesce(s.activated_by, s.created_by) AS staff_id, pg_temp.name_key(e) AS k
FROM price_catalog_entries e
JOIN price_catalog_sets s ON s.id = e.set_id AND s.store_id = 1 AND s.status = 'active'
JOIN price_catalog_links l ON l.store_id = 1 AND l.entry_key = pg_temp.name_key(e)
JOIN service_items i ON i.id = l.item_id
WHERE e.sheet = 'dish' AND e.active AND e.deleted_at IS NULL
  AND NOT i.active AND i.dish_deleted_at IS NULL AND i.station_id IS NOT NULL AND NOT i.technician_required;

INSERT INTO dish_align (entry_id, staff_id, k)
SELECT d.id, x.staff_id, x.k
FROM price_catalog_entries d
JOIN price_catalog_sets s ON s.id = d.set_id AND s.store_id = 1 AND s.status = 'draft'
JOIN (SELECT DISTINCT k, staff_id FROM dish_align) x ON x.k = pg_temp.name_key(d)
WHERE d.sheet = 'dish' AND d.active AND d.deleted_at IS NULL;

WITH old AS (
  SELECT x.entry_id, x.staff_id, pg_temp.entry_json(e) AS j FROM price_catalog_entries e JOIN dish_align x ON x.entry_id = e.id
), upd AS (
  UPDATE price_catalog_entries e SET active = false, version = e.version + 1
  FROM dish_align x WHERE x.entry_id = e.id
  RETURNING e.id, e.set_id, e.name, pg_temp.entry_json(e) AS j
)
INSERT INTO price_catalog_changes (set_id, entry_id, action, entry_name, before, after, price_changed, reason, staff_id)
SELECT u.set_id, u.id, 'deactivate', u.name, o.j, u.j, false, '升级对齐：菜品管理里已下架（菜品理顺第 4a 批）', o.staff_id
FROM upd u JOIN old o ON o.entry_id = u.id;

-- 临时函数用完删掉（同一个连接里回滚后再迁移一次不撞名，照 883）
DROP FUNCTION pg_temp.name_key(price_catalog_entries);
DROP FUNCTION pg_temp.entry_json(price_catalog_entries);
