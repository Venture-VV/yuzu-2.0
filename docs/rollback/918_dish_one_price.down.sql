-- 回滚 918_dish_one_price.sql（菜品 SKU 表第 3 批 3d：一道菜一个售价）。先停服务、先备份；只在回到这一版以前的版本时执行。
-- 按升级时写的改价记录（原因以「升级：一道菜一个售价」开头）把删掉的档放回去：
--   · 全公司价：升级时「新加」的标准价（原来没有标准价、留最便宜那一档的菜）先删掉，再把「去掉」的几档按原价放回；
--   · 本店价：同样按记录放回；本店价表要记经办人，升级时没留，放回的几档记成这道菜现在本店价的经办人（没有的记第一个员工）；
--   · 默认价的缓存（service_items.price）按旧版的默认档（标准 → 专业 → 优选第一个有的）重算。
-- 升级以后又改过价的菜：改价记录里的新价不会被覆盖（放回的是升级时删掉的那几档；同一档后来又加过的照现在的留着）。
-- 改价记录与审计只追加，留着不删（记的是确实发生过的升级）；「买角」代号的档位改成标准的不改回（旧版也认标准）。
BEGIN;

DELETE FROM service_item_prices p USING dish_price_changes c
WHERE c.source = 'dishes' AND c.reason LIKE '升级：一道菜一个售价%' AND c.store_id IS NULL
  AND c.tier = 'standard' AND c.old_price IS NULL AND c.new_price IS NOT NULL
  AND p.item_id = c.item_id AND p.tier = 'standard' AND p.price = c.new_price;

INSERT INTO service_item_prices (item_id, tier, price)
SELECT c.item_id, c.tier, c.old_price FROM dish_price_changes c
WHERE c.source = 'dishes' AND c.reason LIKE '升级：一道菜一个售价%' AND c.store_id IS NULL AND c.new_price IS NULL
ON CONFLICT (item_id, tier) DO NOTHING;

DELETE FROM service_item_store_prices sp USING dish_price_changes c
WHERE c.source = 'store_price' AND c.reason LIKE '升级：一道菜一个售价%'
  AND c.tier = 'standard' AND c.old_price IS NULL AND c.new_price IS NOT NULL
  AND sp.store_id = c.store_id AND sp.item_id = c.item_id AND sp.tier = 'standard' AND sp.price = c.new_price;

INSERT INTO service_item_store_prices (store_id, item_id, tier, price, updated_by)
SELECT c.store_id, c.item_id, c.tier, c.old_price,
       coalesce((SELECT x.updated_by FROM service_item_store_prices x WHERE x.store_id = c.store_id AND x.item_id = c.item_id LIMIT 1),
                (SELECT s.id FROM staff s ORDER BY s.id LIMIT 1))
FROM dish_price_changes c
WHERE c.source = 'store_price' AND c.reason LIKE '升级：一道菜一个售价%' AND c.new_price IS NULL
  AND EXISTS (SELECT 1 FROM service_item_prices p WHERE p.item_id = c.item_id AND p.tier = c.tier)
ON CONFLICT (store_id, item_id, tier) DO NOTHING;

UPDATE service_items i SET price = d.price
FROM (
  SELECT DISTINCT ON (p.item_id) p.item_id, p.price FROM service_item_prices p
  WHERE p.item_id IN (SELECT c.item_id FROM dish_price_changes c WHERE c.reason LIKE '升级：一道菜一个售价%')
  ORDER BY p.item_id, array_position(ARRAY['standard', 'professional', 'premium'], p.tier)
) d
WHERE i.id = d.item_id AND i.price IS DISTINCT FROM d.price;

DELETE FROM settings WHERE key = 'dish_one_price_notice';
DELETE FROM schema_migrations WHERE version = '918_dish_one_price.sql';
COMMIT;
