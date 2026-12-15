-- 菜品 SKU 表第 3 批 3d：一道菜一个售价（店主 2026-12-15 SM11「只留标准价」，SM28「更新版本就换」；docs/DISH_SKU_MATRIX.md 第 5 节）。
--   · 菜（收银项目有出品档口、不要技师的：与 dish-prices.ts 的 dishIdsAmong 同一个判断，删除了的菜也算）只留一档价：
--     有标准价的留标准价；没有的留最便宜的一档（同价按标准、专业、优选的先后），改记成「标准」那一档（src/shared/dishes.ts 的 keptDishPrice）；
--   · 各店的本店价（service_item_store_prices）只留留下的那一档、同样改记成「标准」，别的档删掉；
--   · 删掉的每一档（全公司价、本店价）先各写一条菜品改价记录（只追加的 dish_price_changes，原因写明是升级，没有经办人）；
--     每道受影响的菜写一条审计（dish_one_price：留下的价、删掉的档），同一份清单存进设置 dish_one_price_notice，菜品管理顶上列一次；
--   · service_items.price（默认价的缓存）改成留下的价；
--   · 前台「买角」代号（frontdesk_rules.buyCodes，全公司与各店）对到菜的，档位改成标准（不然保存规则时报「没有这一档价格」）。
-- 风险已知：改已有数据，只改价目（全公司价、本店价）与一项前台设置，不是账本：删掉的档在删之前都写进了改价记录与审计；
--   账单、流水、消费明细一行不动（已挂的「水煮鱼（优选）」照当时的名字、价钱、档位留着）。只挑菜，按摩、房间这类要技师的项目、
--   没挂档口的项目不碰；只有一档、本来就是标准的菜不写记录也不改。回滚见 docs/rollback/918_dish_one_price.down.sql。

CREATE TEMP TABLE dish_one_price ON COMMIT DROP AS
WITH dish AS (
  SELECT i.id, i.name FROM service_items i WHERE i.station_id IS NOT NULL AND NOT i.technician_required
), ranked AS (
  SELECT d.id, d.name, p.tier, p.price,
         row_number() OVER (
           PARTITION BY d.id
           ORDER BY (p.tier = 'standard') DESC, p.price, array_position(ARRAY['standard', 'professional', 'premium'], p.tier)
         ) AS rk
  FROM dish d JOIN service_item_prices p ON p.item_id = d.id
)
SELECT k.id AS item_id, left(k.name, 32) AS name, k.tier AS kept_tier, k.price AS kept_price,
       (SELECT jsonb_agg(jsonb_build_object('tier', x.tier, 'price', x.price) ORDER BY array_position(ARRAY['standard', 'professional', 'premium'], x.tier))
          FROM ranked x WHERE x.id = k.id AND x.rk > 1) AS dropped
FROM ranked k
WHERE k.rk = 1 AND (k.tier <> 'standard' OR EXISTS (SELECT 1 FROM ranked x WHERE x.id = k.id AND x.rk > 1));

-- ① 改价记录：全公司价删掉的档（留下的那一档不是标准的，「标准」那一档记成新加的价）
INSERT INTO dish_price_changes (item_id, item_name, tier, old_price, new_price, reason, source, staff_id)
SELECT d.item_id, d.name, x.tier, x.price, NULL, '升级：一道菜一个售价，只留标准价（没有标准价的留最便宜的一档）', 'dishes', NULL
FROM dish_one_price d
CROSS JOIN LATERAL (
  SELECT p.tier, p.price FROM service_item_prices p WHERE p.item_id = d.item_id AND p.tier <> 'standard'
) x
ORDER BY d.item_id, array_position(ARRAY['standard', 'professional', 'premium'], x.tier);

INSERT INTO dish_price_changes (item_id, item_name, tier, old_price, new_price, reason, source, staff_id)
SELECT d.item_id, d.name, 'standard', NULL, d.kept_price, '升级：一道菜一个售价，没有标准价，留最便宜的一档记成售价', 'dishes', NULL
FROM dish_one_price d WHERE d.kept_tier <> 'standard'
ORDER BY d.item_id;

-- ② 本店价：留下的那一档的本店价改记成标准，别的档删掉（删之前写改价记录；与全公司价一样，原来不是标准的那一档记「去掉」再记「新加标准」）
INSERT INTO dish_price_changes (item_id, item_name, tier, old_price, new_price, reason, source, staff_id, store_id, base_price)
SELECT d.item_id, d.name, sp.tier, sp.price, NULL, '升级：一道菜一个售价，本店价只留标准价', 'store_price', NULL, sp.store_id, bp.price
FROM dish_one_price d
JOIN service_item_store_prices sp ON sp.item_id = d.item_id AND (sp.tier <> 'standard' OR d.kept_tier <> 'standard')
LEFT JOIN service_item_prices bp ON bp.item_id = sp.item_id AND bp.tier = sp.tier
ORDER BY sp.store_id, d.item_id, array_position(ARRAY['standard', 'professional', 'premium'], sp.tier);

INSERT INTO dish_price_changes (item_id, item_name, tier, old_price, new_price, reason, source, staff_id, store_id, base_price)
SELECT d.item_id, d.name, 'standard', NULL, sp.price, '升级：一道菜一个售价，本店价留最便宜那一档的价', 'store_price', NULL, sp.store_id, d.kept_price
FROM dish_one_price d
JOIN service_item_store_prices sp ON sp.item_id = d.item_id AND sp.tier = d.kept_tier
WHERE d.kept_tier <> 'standard'
ORDER BY sp.store_id, d.item_id;

DELETE FROM service_item_store_prices sp USING dish_one_price d WHERE sp.item_id = d.item_id AND sp.tier <> d.kept_tier;
UPDATE service_item_store_prices sp SET tier = 'standard'
FROM dish_one_price d WHERE sp.item_id = d.item_id AND sp.tier = d.kept_tier AND d.kept_tier <> 'standard';

-- ③ 全公司价：只留一档、记成标准；默认价的缓存跟着改
DELETE FROM service_item_prices p USING dish_one_price d WHERE p.item_id = d.item_id AND p.tier <> d.kept_tier;
UPDATE service_item_prices p SET tier = 'standard'
FROM dish_one_price d WHERE p.item_id = d.item_id AND p.tier = d.kept_tier AND d.kept_tier <> 'standard';
UPDATE service_items i SET price = d.kept_price FROM dish_one_price d WHERE i.id = d.item_id AND i.price IS DISTINCT FROM d.kept_price;

-- ④ 审计：每道受影响的菜一条
INSERT INTO audit_logs (staff_id, action, target_type, target_id, detail, store_id)
SELECT NULL, 'dish_one_price', 'item', d.item_id::text,
       jsonb_build_object('name', d.name, 'keptTier', d.kept_tier, 'keptPrice', d.kept_price, 'dropped', coalesce(d.dropped, '[]'::jsonb), 'migration', '918_dish_one_price.sql'),
       1
FROM dish_one_price d
ORDER BY d.item_id;

-- ⑤ 菜品管理顶上列一次的清单（全公司一份；有人点了「知道了」就清空，src/server/modules/dishes.ts 的 onePriceNotice）
INSERT INTO settings (key, value)
SELECT 'dish_one_price_notice',
       jsonb_build_object('items', jsonb_agg(
         jsonb_build_object('id', d.item_id, 'name', d.name, 'keptTier', d.kept_tier, 'keptPrice', d.kept_price, 'dropped', coalesce(d.dropped, '[]'::jsonb))
         ORDER BY d.item_id))
FROM dish_one_price d
HAVING count(*) > 0
ON CONFLICT (key) DO NOTHING;

-- ⑥ 前台「买角」代号：对到菜的档位改成标准（全公司的 settings 与各店的 store_settings）
CREATE OR REPLACE FUNCTION pg_temp.buy_codes_one_price(rules jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE
    -- 没设过买角代号（没有这一项）的原样不动：jsonb_typeof 对没有的键是 NULL，用 IS DISTINCT FROM，不补出一个空的 buyCodes
    WHEN jsonb_typeof(rules -> 'buyCodes') IS DISTINCT FROM 'array' THEN rules
    ELSE jsonb_set(rules, '{buyCodes}', coalesce((
      SELECT jsonb_agg(
               CASE WHEN c ->> 'tier' IS DISTINCT FROM 'standard' AND jsonb_typeof(c -> 'itemId') = 'number'
                         AND EXISTS (SELECT 1 FROM service_items i WHERE i.id = (c ->> 'itemId')::bigint AND i.station_id IS NOT NULL AND NOT i.technician_required)
                    THEN jsonb_set(c, '{tier}', '"standard"') ELSE c END
               ORDER BY n)
      FROM jsonb_array_elements(rules -> 'buyCodes') WITH ORDINALITY AS e(c, n)), '[]'::jsonb))
  END
$$;
UPDATE settings SET value = pg_temp.buy_codes_one_price(value)
WHERE key = 'frontdesk_rules' AND value IS DISTINCT FROM pg_temp.buy_codes_one_price(value);
UPDATE store_settings SET value = pg_temp.buy_codes_one_price(value)
WHERE key = 'frontdesk_rules' AND value IS DISTINCT FROM pg_temp.buy_codes_one_price(value);

-- 临时函数用完即删（同一个连接里回滚后再升级一次时不撞名；临时表在事务提交时自己删掉）
DROP FUNCTION pg_temp.buy_codes_one_price(jsonb);
