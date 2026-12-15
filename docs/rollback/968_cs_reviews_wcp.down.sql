-- 回滚 968_cs_reviews_wcp.sql（差评公示迁至 WCP 应用工作台，多部门联动与多选责任人）。
-- 先执行 docs/rollback/969_cs_reviews_wcp_validate.down.sql；先停服务、先备份；仅在没有多部门差评、多选责任人数据与超长责任人名时允许回滚。
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cs_review_departments GROUP BY review_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION '已有勾选多部门的差评记录，拒绝自动回滚 968_cs_reviews_wcp.sql';
  END IF;
  IF EXISTS (SELECT 1 FROM cs_reviews WHERE cardinality(owner_staff_ids) > 0 OR char_length(owner_name) > 40)
     OR EXISTS (SELECT 1 FROM cs_review_events WHERE cardinality(owner_staff_ids) > 0 OR char_length(owner_name) > 40) THEN
    RAISE EXCEPTION '已有超过 40 字或多选责任人的评查记录，拒绝自动回滚 968_cs_reviews_wcp.sql';
  END IF;
END $$;

DROP TABLE IF EXISTS cs_review_departments;

ALTER TABLE cs_reviews DROP CONSTRAINT IF EXISTS cs_reviews_owner_name_check;
ALTER TABLE cs_reviews ADD CONSTRAINT cs_reviews_owner_name_check CHECK (char_length(owner_name) <= 40);
ALTER TABLE cs_reviews DROP COLUMN IF EXISTS owner_staff_ids;

ALTER TABLE cs_review_events DROP CONSTRAINT IF EXISTS cs_review_events_owner_name_check;
ALTER TABLE cs_review_events ADD CONSTRAINT cs_review_events_owner_name_check CHECK (char_length(owner_name) <= 40);
ALTER TABLE cs_review_events DROP COLUMN IF EXISTS owner_staff_ids;

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key,
  jsonb_build_object('added', '[]'::jsonb, 'removed', '["csReview.manage"]'::jsonb, 'note', '回滚迁移 968（差评公示权限收敛）')
FROM position_catalog c
WHERE c.key IN ('vip.lead', 'vip.staff')
  AND EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'csReview.manage')
ORDER BY c.key;

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', NULL,
  jsonb_build_object(
    'positions', '["cs.lead", "cs.staff"]'::jsonb,
    'added', '["csReview.manage"]'::jsonb,
    'removed', '[]'::jsonb,
    'note', '回滚迁移 968（恢复客服部差评评查建议权限）'
  )
WHERE EXISTS (
  SELECT 1 FROM position_catalog c
  WHERE c.key IN ('cs.lead', 'cs.staff')
    AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'csReview.manage')
);

DELETE FROM position_suggestions WHERE position_key IN ('vip.lead', 'vip.staff') AND permission = 'csReview.manage';
INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'csReview.manage' FROM position_catalog c WHERE c.key IN ('cs.lead', 'cs.staff')
ON CONFLICT DO NOTHING;

DELETE FROM schema_migrations WHERE version = '968_cs_reviews_wcp.sql';
COMMIT;
