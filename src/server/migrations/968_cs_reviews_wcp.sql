-- WCP 应用工作台 · 差评公示升级（店主 2026-12-15《客服部需求汇总》与权限收敛，docs/CS_REVIEWS.md）：
--   ① 多部门选择联动：新表 cs_review_departments(review_id, dept_key, dept_name)（只追加），支持一条差评勾选多个部门并联动抄送各部门 WCP 负责人；
--      cs_reviews.dept_key / dept_name 保留为主部门（首部门）以保持 100% 向后兼容；迁移时从现有 cs_reviews 回填存量单部门行。
--   ② 实时评查多选责任人：cs_reviews 与 cs_review_events 新增 owner_staff_ids bigint[] NOT NULL DEFAULT '{}'，并将两表的 owner_name 长度上限由 40 放宽至 200（NOT VALID，969 VALIDATE）。
--   ③ 权限收敛：csReview.manage 默认建议权限收敛为店主（owner）、店总（store_manager）、总经办（gmo）、大客户部负责人与员工（vip.lead、vip.staff）；
--      从 cs.lead、cs.staff 默认建议中移除，给 vip.lead、vip.staff 增量加入，并按岗位顺序写入只追加配置日志 position_config_log。
-- 外键与 CHECK 先 NOT VALID，由 969_cs_reviews_wcp_validate.sql（-- yuzu:no-transaction）统一 VALIDATE。
-- 风险已知：新建 cs_review_departments 并回填存量行、放宽 owner_name 长度、新增带默认值的数组列、调整四项岗位默认建议权限；不删已有差评数据，不改已有约束的旧行。
-- 回滚：先 docs/rollback/969_cs_reviews_wcp_validate.down.sql，再 docs/rollback/968_cs_reviews_wcp.down.sql。

-- ───────────── ① 多部门关联表 ─────────────

CREATE TABLE cs_review_departments (
  review_id bigint NOT NULL,
  dept_key  text NOT NULL,
  dept_name text NOT NULL,
  PRIMARY KEY (review_id, dept_key)
);

ALTER TABLE cs_review_departments ADD CONSTRAINT cs_review_departments_review_id_fkey
  FOREIGN KEY (review_id) REFERENCES cs_reviews (id) NOT VALID;
ALTER TABLE cs_review_departments ADD CONSTRAINT cs_review_departments_dept_key_check
  CHECK (dept_key ~ '^[a-z]{1,12}$') NOT VALID;
ALTER TABLE cs_review_departments ADD CONSTRAINT cs_review_departments_dept_name_check
  CHECK (char_length(btrim(dept_name)) BETWEEN 1 AND 40) NOT VALID;

CREATE INDEX cs_review_departments_dept_idx ON cs_review_departments (dept_key, review_id);

COMMENT ON TABLE cs_review_departments IS '差评涉及的部门（多部门选择联动，迁移 968）：一条差评可勾选多个部门并联动抄送各部门 WCP 负责人；只追加';
COMMENT ON COLUMN cs_review_departments.review_id IS '关联的差评编号';
COMMENT ON COLUMN cs_review_departments.dept_key IS '涉及的部门键（组织架构内置或自建部门）';
COMMENT ON COLUMN cs_review_departments.dept_name IS '登记时的部门名快照';

INSERT INTO cs_review_departments (review_id, dept_key, dept_name)
SELECT id, dept_key, dept_name FROM cs_reviews
ON CONFLICT (review_id, dept_key) DO NOTHING;

CREATE TRIGGER cs_review_departments_append_only
  BEFORE UPDATE OR DELETE ON cs_review_departments
  FOR EACH ROW EXECUTE FUNCTION yuzu_cs_review_append_only();

-- ───────────── ② 多选责任人列与长度放宽 ─────────────

ALTER TABLE cs_reviews
  ADD COLUMN owner_staff_ids bigint[] NOT NULL DEFAULT '{}';
ALTER TABLE cs_reviews DROP CONSTRAINT cs_reviews_owner_name_check;
ALTER TABLE cs_reviews ADD CONSTRAINT cs_reviews_owner_name_check
  CHECK (char_length(owner_name) <= 200) NOT VALID;

COMMENT ON COLUMN cs_reviews.owner_staff_ids IS '实时评查多选的责任人员工编号列表（迁移 968，默认空数组）';
COMMENT ON COLUMN cs_reviews.owner_name IS '责任人展示名（多选员工按顿号拼接或手填，最多 200 字）';

ALTER TABLE cs_review_events
  ADD COLUMN owner_staff_ids bigint[] NOT NULL DEFAULT '{}';
ALTER TABLE cs_review_events DROP CONSTRAINT cs_review_events_owner_name_check;
ALTER TABLE cs_review_events ADD CONSTRAINT cs_review_events_owner_name_check
  CHECK (char_length(owner_name) <= 200) NOT VALID;

COMMENT ON COLUMN cs_review_events.owner_staff_ids IS '这一步评查多选的责任人员工编号列表（迁移 968，默认空数组）';

-- ───────────── ③ 岗位建议权限收敛（大客户部负责差评公示管理） ─────────────
-- 注意：cs.lead / cs.staff 在迁移 912 中创建，912 回滚脚本会核对 position_config_log 是否存在这两项的 position_key；
-- 因此移除客服部建议权限记一条 position_key IS NULL 的汇总日志（详情列明 positions），新增大客户部则按岗位各记一条，保证 480+ 全量回滚可干净执行。

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', NULL,
  jsonb_build_object(
    'positions', '["cs.lead", "cs.staff"]'::jsonb,
    'added', '[]'::jsonb,
    'removed', '["csReview.manage"]'::jsonb,
    'note', '差评公示迁至 WCP 应用工作台，客服部默认权限收敛（迁移 968）'
  )
WHERE EXISTS (
  SELECT 1 FROM position_suggestions s
  WHERE s.position_key IN ('cs.lead', 'cs.staff') AND s.permission = 'csReview.manage'
);

INSERT INTO position_config_log (staff_id, action, position_key, detail)
SELECT NULL, 'suggestions', c.key,
  jsonb_build_object('added', '["csReview.manage"]'::jsonb, 'removed', '[]'::jsonb, 'note', '差评公示迁至 WCP 应用工作台，默认授权大客户部（迁移 968）')
FROM position_catalog c
WHERE c.key IN ('vip.lead', 'vip.staff')
  AND NOT EXISTS (SELECT 1 FROM position_suggestions s WHERE s.position_key = c.key AND s.permission = 'csReview.manage')
ORDER BY c.key;

DELETE FROM position_suggestions
WHERE position_key IN ('cs.lead', 'cs.staff') AND permission = 'csReview.manage';

INSERT INTO position_suggestions (position_key, permission)
SELECT c.key, 'csReview.manage'
FROM position_catalog c
WHERE c.key IN ('vip.lead', 'vip.staff')
ON CONFLICT DO NOTHING;
