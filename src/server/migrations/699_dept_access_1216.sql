-- 部门看自己的小仓、男宾女宾看泡池不看房态、财务部的库管与外联部只做采购（店主 2026-12-16；设计见 docs/POSITIONS_V8118.md 第 6 节，
-- docs/PENDING_DECISIONS.md BF1 起）。接 697、698（岗位约束放过 finance.keeper）。
--   · 新岗位「库管」（finance.keeper，部门是财务部，管理员一级）：建议权限只有店主点名的那几项（总仓的库存与收货领料盘点、发起退供应商、
--     需求单核库、布草、资产、所有部门的小仓），不带财务部员工的账务。新岗位的初始建议权限照 777、912 的先例不记配置日志；
--   · 外联部只做采购：负责人去「初始库存、收货……（总仓）」「发起退供应商」「布草」两项「资产」两项「部门小仓（所有部门）」「冲销库存单据」，
--     员工去「初始库存、收货……（总仓）」「发起退供应商」「布草」两项；
--   · 「本部门小仓」（deptStock.operate）给表 3 的 13 个部门的负责人与员工，和已经建了的自建部门的负责人与员工
--     （保安部、客服部照成本卡每日用品的先例不加；技术支持部本来全有；总经办与库管有「部门小仓（所有部门）」）；
--   · 餐饮部、出品部、工程部负责人收回总仓与别的部门的小仓：餐饮部负责人去「查看库存与物资单据」「看成本」，
--     出品部负责人去「查看库存与物资单据」「看成本」「需求单核库」，工程部负责人去「查看库存与物资单据」；
--   · 男宾部、女宾部负责人与员工去「客房打扫、维修（房态）」，加新权限「泡池」（technician.pool，只在泡池派、上、下助浴的钟）；
--     总经办的默认是除账号与基础数据外各列全部（positions.ts 的 gmoDefaults），「泡池」在「业务录入」一列，一并加上。
-- 已有岗位每个记一条配置日志（只追加）。不加表、不加列、不改员工档案与业务数据、不加操作编号类型。
-- 风险已知：只改岗位表与建议权限。加的已经有了（超级管理员在「岗位权限」里先加过）不重复加，去的本来就没有不记；
-- 一个岗位加去都没有就不记日志。先写日志、再按日志里 added / removed 改，回滚照同一条日志的 note 撤回，不碰别的。
-- 后台「岗位权限」按岗位另加的（settings.position_permissions）与个人微调不在这里改，升级后在后台核对；谁当库管在后台「员工账号」里改岗位。
-- 回滚：docs/rollback/699_dept_access_1216.down.sql（再回滚 698、697）。

INSERT INTO position_catalog (key, department, title, level, sort, all_permissions)
VALUES ('finance.keeper', 'finance', '库管', 'admin', 245, false)
ON CONFLICT (key) DO NOTHING;

INSERT INTO position_suggestions (position_key, permission)
SELECT 'finance.keeper', p.permission
FROM unnest(ARRAY['guide.view', 'device.view', 'print.network', 'inventory.read', 'inventory.operate', 'supplierReturn.create', 'request.stock',
  'linen.read', 'linen.manage', 'asset.read', 'asset.manage', 'deptStock.audit']) AS p (permission)
WHERE NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = 'finance.keeper')
ON CONFLICT DO NOTHING;

WITH plan (position_key, permission, op) AS (
  SELECT c.key, 'deptStock.operate', 'add'
  FROM position_catalog c
  WHERE c.key ~ '^(hr|front|male|female|ent|dining|kangmei|kitchen|wellness|eng|finance|outreach|vip)\.(lead|staff)$'
     OR c.key ~ '^x[a-z]{9}\.(lead|staff)$'
  UNION ALL
  SELECT v.position_key, v.permission, v.op
  FROM (VALUES
    ('male.lead', 'technician.pool', 'add'),
    ('male.staff', 'technician.pool', 'add'),
    ('female.lead', 'technician.pool', 'add'),
    ('female.staff', 'technician.pool', 'add'),
    ('gmo', 'technician.pool', 'add'),
    ('male.lead', 'room.housekeep', 'remove'),
    ('male.staff', 'room.housekeep', 'remove'),
    ('female.lead', 'room.housekeep', 'remove'),
    ('female.staff', 'room.housekeep', 'remove'),
    ('dining.lead', 'inventory.read', 'remove'),
    ('dining.lead', 'inventory.cost', 'remove'),
    ('kitchen.lead', 'inventory.read', 'remove'),
    ('kitchen.lead', 'inventory.cost', 'remove'),
    ('kitchen.lead', 'request.stock', 'remove'),
    ('eng.lead', 'inventory.read', 'remove'),
    ('outreach.lead', 'inventory.operate', 'remove'),
    ('outreach.lead', 'supplierReturn.create', 'remove'),
    ('outreach.lead', 'linen.read', 'remove'),
    ('outreach.lead', 'linen.manage', 'remove'),
    ('outreach.lead', 'asset.read', 'remove'),
    ('outreach.lead', 'asset.manage', 'remove'),
    ('outreach.lead', 'deptStock.audit', 'remove'),
    ('outreach.lead', 'inventory.void', 'remove'),
    ('outreach.staff', 'inventory.operate', 'remove'),
    ('outreach.staff', 'supplierReturn.create', 'remove'),
    ('outreach.staff', 'linen.read', 'remove'),
    ('outreach.staff', 'linen.manage', 'remove')
  ) AS v (position_key, permission, op)
  JOIN position_catalog c ON c.key = v.position_key
),
effective AS (
  SELECT p.position_key, p.permission, p.op
  FROM plan p
  WHERE (p.op = 'add') <> EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = p.position_key AND s.permission = p.permission)
)
INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', e.position_key,
  jsonb_build_object(
    'added', coalesce(jsonb_agg(e.permission ORDER BY e.permission) FILTER (WHERE e.op = 'add'), '[]'::jsonb),
    'removed', coalesce(jsonb_agg(e.permission ORDER BY e.permission) FILTER (WHERE e.op = 'remove'), '[]'::jsonb),
    'note', '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）')
FROM effective e
GROUP BY e.position_key
ORDER BY e.position_key COLLATE "C";

INSERT INTO position_suggestions (position_key, permission)
SELECT l.position_key, a.permission
FROM position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'added') AS a (permission)
WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
ON CONFLICT DO NOTHING;

DELETE FROM position_suggestions s
USING position_config_log l CROSS JOIN LATERAL jsonb_array_elements_text(l.detail->'removed') AS r (permission)
WHERE l.action = 'suggestions' AND l.detail->>'note' = '本部门小仓、泡池、库管归财务部、外联部只做采购（店主 2026-12-16，迁移 699）'
  AND s.position_key = l.position_key AND s.permission = r.permission;
