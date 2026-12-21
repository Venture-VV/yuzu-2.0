-- docs/APPROVAL_V4.md 付款控制。后补任务有自己的流水号，旧特批、三岗授权仍各用真实来源外键。
-- 风险已知：只改本期 1048 新建的两张表。停写后进行，生成列按操作类型从原回执派生，不改历史编号。
-- 回退先 1057，再 docs/rollback/1056_gf_control_references.down.sql。
ALTER TABLE gf_contract_tasks RENAME COLUMN special_id TO id;
-- 风险已知：原回执对象号原值保留。两列均为本期新增，升级前停写，回退 1056 还原列名后才能启用旧进程。
ALTER TABLE gf_payment_control_ops RENAME COLUMN target_id TO reference_no;
COMMENT ON COLUMN gf_payment_control_ops.reference_no IS '原业务操作对象号，按操作类型分解为合同、付款申请或后补任务外键';
ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_ops_kind_check CHECK (operation IN ('link', 'review', 'cancel', 'attach', 'unlock')) NOT VALID;
ALTER TABLE gf_payment_control_ops ADD COLUMN contract_doc_id bigint GENERATED ALWAYS AS (CASE WHEN operation = 'link' THEN reference_no END) STORED;
CREATE INDEX gf_ops_contract_doc_idx ON gf_payment_control_ops (contract_doc_id);
ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_ops_contract_doc_fk FOREIGN KEY (contract_doc_id) REFERENCES gf_payment_contracts (doc_id) NOT VALID;
ALTER TABLE gf_payment_control_ops ADD COLUMN request_id bigint GENERATED ALWAYS AS (CASE WHEN operation = 'review' THEN reference_no END) STORED;
CREATE INDEX gf_ops_request_idx ON gf_payment_control_ops (request_id);
ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_ops_request_fk FOREIGN KEY (request_id) REFERENCES payment_requests (id) NOT VALID;
ALTER TABLE gf_payment_control_ops ADD COLUMN task_id bigint GENERATED ALWAYS AS (CASE WHEN operation IN ('cancel', 'attach', 'unlock') THEN reference_no END) STORED;
CREATE INDEX gf_ops_task_idx ON gf_payment_control_ops (task_id);
ALTER TABLE gf_payment_control_ops ADD CONSTRAINT gf_ops_task_fk FOREIGN KEY (task_id) REFERENCES gf_contract_tasks (id) NOT VALID;
