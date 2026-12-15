-- yuzu:no-transaction
-- 校验 968_cs_reviews_wcp.sql 新增的外键与 CHECK 约束（不放进事务里，SHARE UPDATE EXCLUSIVE 锁不挡读写）。

ALTER TABLE cs_review_departments VALIDATE CONSTRAINT cs_review_departments_review_id_fkey;
ALTER TABLE cs_review_departments VALIDATE CONSTRAINT cs_review_departments_dept_key_check;
ALTER TABLE cs_review_departments VALIDATE CONSTRAINT cs_review_departments_dept_name_check;
ALTER TABLE cs_reviews VALIDATE CONSTRAINT cs_reviews_owner_name_check;
ALTER TABLE cs_review_events VALIDATE CONSTRAINT cs_review_events_owner_name_check;
