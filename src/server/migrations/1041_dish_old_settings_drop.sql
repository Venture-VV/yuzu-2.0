-- 删掉菜品与电子菜单已不再读的旧设置（店主 2026-12-21「现在就删旧表」，docs/DISH_SKU_MATRIX.md 第 5 节、docs/EMENU_MENUS.md）。
-- 菜品 SKU 表第 2、3 批起，点单只看每道菜自己的出餐位置（设置 dish_locations）、出单只看菜自己配的档口；应用启动时把下面这些
-- 老设置换算了一次（dish-sheet.ts 的 ensureDishLocations、dining-v8224.ts 的 materializeGroupStations），之后不再读：
--   · 表 dining_category_rules（「分类在哪能点」）；
--   · 表 room_order_outlets（「房态点单能点的分类」，水吧、果吧各一行）；
--   · 按店的设置 dish_zone_limits（菜品「能点的分区」）、dish_room_orders（表里「其他包房」一列，换算前存的）；
--   · service_items.station_pinned（「单独设档口」，配「分组默认档口」用，分组默认档口已落到菜上）；
--   · 餐饮规则里的 requireTable（「餐厅点单必须填桌号」，按表点单起常开，SM17）；
--   · emenu_categories.periods / start_minute / end_minute（电子菜单分类的供应时段，MU 起按菜单的出餐时间，保存时一直清空）；
--   · 电子菜单设置 emenu_rules 里的 periods、offHours、tableDesk（第 E4 批删掉的项，读的时候一直丢掉）。
-- 代码同一版起不再有「还没换算的门店照老规则」这一支：没有 dish_locations 的门店按每道菜的默认位置算。
-- 所以先核对换算都做过了，没做过的拦住升级（照 163 的先例），不悄悄改掉哪些菜能在哪点、出到哪个档口：
--   ① 在用的门店里，存着上面任一样老设置、却还没有 dish_locations 的（这家店没换算过：先用 v8.4.192 起、不含本迁移的版本启动一次应用）；
--   ② 餐饮规则里还存着分组默认档口 groupStations 的（分组默认档口没落到菜上：同样先用那样的版本启动一次）。
-- 停用的门店不换算（与启动时的 forEachStore 一样），它们的老设置一起删；以后再启用，菜按默认位置算。
-- 回滚：docs/rollback/1041_dish_old_settings_drop.down.sql（建回空表、空列；删掉的旧数据回不来。旧代码看 dish_locations 点单，不读它们）。

DO $$
DECLARE
  pending text;
BEGIN
  SELECT string_agg(s.id::text, '、' ORDER BY s.id) INTO pending
  FROM (
    SELECT id FROM stores WHERE active
    UNION
    SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM stores WHERE active)
  ) s
  WHERE NOT (
      CASE WHEN s.id = 1
        THEN EXISTS (SELECT 1 FROM settings WHERE key = 'dish_locations')
        ELSE EXISTS (SELECT 1 FROM store_settings WHERE store_id = s.id AND key = 'dish_locations')
      END)
    AND (
      EXISTS (SELECT 1 FROM dining_category_rules r WHERE r.store_id = s.id)
      OR EXISTS (SELECT 1 FROM room_order_outlets o WHERE o.store_id = s.id)
      OR CASE WHEN s.id = 1
        THEN EXISTS (SELECT 1 FROM settings WHERE key IN ('dish_zone_limits', 'dish_room_orders'))
        ELSE EXISTS (SELECT 1 FROM store_settings WHERE store_id = s.id AND key IN ('dish_zone_limits', 'dish_room_orders'))
      END);
  IF pending IS NOT NULL THEN
    RAISE EXCEPTION '门店 % 还没换成按菜品表点单（存着「分类在哪能点」「能点的分区」或「房态点单能点的分类」，没有每道菜的出餐位置）：请先用 v8.4.192 起、不含迁移 1041 的版本启动一次应用完成换算，再升级', pending;
  END IF;
  IF EXISTS (SELECT 1 FROM settings WHERE key = 'dining_rules' AND value ? 'groupStations')
     OR EXISTS (SELECT 1 FROM store_settings WHERE key = 'dining_rules' AND value ? 'groupStations') THEN
    RAISE EXCEPTION '餐饮规则里还存着「分组默认档口」，还没落到每道菜上：请先用 v8.4.192 起、不含迁移 1041 的版本启动一次应用完成换算，再升级';
  END IF;
END
$$;

-- 风险已知：上面已核对在用门店都换算过（点单只看 dish_locations），「分类在哪能点」不再有人读；删表不碰单据、流水与菜品
DROP TABLE dining_category_rules;
-- 风险已知：同上，「房态点单能点的分类」换算进了每道菜的「其他包房」，不再有人读；房态点单的单据 room_orders 不动
DROP TABLE room_order_outlets;

-- 风险已知：只删两项不再读的设置（换算进 dish_locations 了）；settings / store_settings 不是账本，没有只追加的约束
DELETE FROM settings WHERE key IN ('dish_zone_limits', 'dish_room_orders');
DELETE FROM store_settings WHERE key IN ('dish_zone_limits', 'dish_room_orders');

-- 风险已知：只去掉餐饮规则里一个不再读的键（按表点单起餐厅的菜一律要选桌，这个开关不起作用），别的键不动
UPDATE settings SET value = value - 'requireTable' WHERE key = 'dining_rules' AND jsonb_typeof(value) = 'object' AND value ? 'requireTable';
UPDATE store_settings SET value = value - 'requireTable' WHERE key = 'dining_rules' AND jsonb_typeof(value) = 'object' AND value ? 'requireTable';

-- 风险已知：只去掉电子菜单设置里第 E4 批删掉、读的时候一直丢掉的三项（自己的早中晚、不在供应时段的分类、平板开台开关），别的键不动
UPDATE settings SET value = value - 'periods' - 'offHours' - 'tableDesk'
WHERE key = 'emenu_rules' AND jsonb_typeof(value) = 'object' AND value ?| ARRAY['periods', 'offHours', 'tableDesk'];
UPDATE store_settings SET value = value - 'periods' - 'offHours' - 'tableDesk'
WHERE key = 'emenu_rules' AND jsonb_typeof(value) = 'object' AND value ?| ARRAY['periods', 'offHours', 'tableDesk'];

-- 风险已知：分组默认档口已落到菜上（上面核对过没有 groupStations），出单只看 station_id，这一列不再读
ALTER TABLE service_items DROP COLUMN station_pinned;

-- 风险已知：电子菜单分类按所属菜单的出餐时间供应，「在哪几段供应」保存时一直清空、不再读；删列不碰菜单、页与菜
ALTER TABLE emenu_categories DROP COLUMN periods;
-- 风险已知：「另外限定时间」的起点，同上保存时一直清空、不再读（与 end_minute 成对的约束随列一起删）
ALTER TABLE emenu_categories DROP COLUMN start_minute;
-- 风险已知：「另外限定时间」的终点，同上
ALTER TABLE emenu_categories DROP COLUMN end_minute;
