-- 技师板块第 6 批：座位屏照片墙与刷手牌下单（店主 2026-12-16，设计见 docs/TECH_1216.md 第 5、9、10 节；决定 JF15–JF17、JF21、JF23–JF25）。
-- 座位屏照包房终端的绑法（JF17）：同一个终端号（岗位 room_terminal）登录，在设备上选休息大厅的床位绑定，记在 room_terminals（space_id 是床位）——
-- 绑的是床位就是座位屏，不另加列；这里只加座位屏下的单。
--   seat_orders：客人在座位屏上选技师、选项目、刷手牌确认的一单。下单在同一个事务里：挂账（明细的 post_key 就是这一单的 client_key，
--   操作编号类型照旧是 bill_post）+ 给这位技师派一个点钟、钟单写床位（技师在忙就是排这位技师的下一钟，JF15，不收订金）+ 记这一行。
--   不用员工确认；钟房 2 分钟内能撤（JF16）：撤销作废那条明细、取消那张钟单，这一行只把状态改成 cancelled 并记原因、经办人、时刻。
--   一张手牌同时只能有一张还没开始的座位屏单（JF23）：下单时锁住来访再查，不靠索引（「没开始」看的是钟单的状态）。
-- 金额：amount_cents 是下单时的标价（分，按技师等级的专业价 / 资深价，JF24）；账以账单明细为准，这里只留底给钟房和屏上看。
-- 外键、CHECK 先 NOT VALID，995 再 VALIDATE；外键各建索引。不加操作编号类型、不加岗位、不改现有数据。
-- 风险已知：只加一张新表（没有旧数据），不碰已有表的结构与数据；旧版本代码不读这张表。
-- 回滚：先 docs/rollback/995_seat_screen_validate.down.sql，再 docs/rollback/994_seat_screen.down.sql（已有座位屏单时中止）。

CREATE TABLE seat_orders (
  id             bigserial PRIMARY KEY,
  store_id       bigint NOT NULL DEFAULT yuzu_store(),
  terminal_id    bigint NOT NULL,
  space_id       bigint NOT NULL,
  visit_id       bigint NOT NULL,
  tag_id         bigint NOT NULL,
  technician_id  bigint NOT NULL,
  item_id        bigint NOT NULL,
  session_id     bigint NOT NULL,
  amount_cents   integer NOT NULL,
  queued         boolean NOT NULL DEFAULT false,
  status         text NOT NULL DEFAULT 'placed',
  client_key     uuid NOT NULL,
  created_by     bigint NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_by   bigint,
  cancelled_at   timestamptz,
  cancel_reason  text NOT NULL DEFAULT ''
);
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_terminal_id_fkey FOREIGN KEY (terminal_id) REFERENCES room_terminals (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_space_id_fkey FOREIGN KEY (space_id) REFERENCES spaces (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES visits (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES hand_tags (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_technician_id_fkey FOREIGN KEY (technician_id) REFERENCES technicians (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_item_id_fkey FOREIGN KEY (item_id) REFERENCES service_items (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_session_id_fkey FOREIGN KEY (session_id) REFERENCES technician_sessions (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_amount_check CHECK (amount_cents > 0) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_status_check CHECK (status IN ('placed', 'cancelled')) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_cancel_check
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL) = (cancelled_by IS NULL)) NOT VALID;
ALTER TABLE seat_orders ADD CONSTRAINT seat_orders_cancel_reason_check
  CHECK (CASE WHEN status = 'cancelled' THEN char_length(btrim(cancel_reason)) BETWEEN 2 AND 60 ELSE cancel_reason = '' END) NOT VALID;
CREATE UNIQUE INDEX seat_orders_client_key_uq ON seat_orders (client_key);
CREATE UNIQUE INDEX seat_orders_session_uq ON seat_orders (session_id);
CREATE INDEX seat_orders_store_recent_idx ON seat_orders (store_id, created_at DESC);
CREATE INDEX seat_orders_store_id_fk_idx ON seat_orders (store_id);
CREATE INDEX seat_orders_terminal_id_fk_idx ON seat_orders (terminal_id, id);
CREATE INDEX seat_orders_space_id_fk_idx ON seat_orders (space_id);
CREATE INDEX seat_orders_visit_id_fk_idx ON seat_orders (visit_id, id);
CREATE INDEX seat_orders_tag_id_fk_idx ON seat_orders (tag_id);
CREATE INDEX seat_orders_technician_id_fk_idx ON seat_orders (technician_id);
CREATE INDEX seat_orders_item_id_fk_idx ON seat_orders (item_id);
CREATE INDEX seat_orders_created_by_fk_idx ON seat_orders (created_by);
CREATE INDEX seat_orders_cancelled_by_fk_idx ON seat_orders (cancelled_by) WHERE cancelled_by IS NOT NULL;

COMMENT ON TABLE seat_orders IS '座位屏刷手牌下的单（技师板块第 6 批，JF15–JF17、JF21、JF23–JF25）：挂账 + 点钟派钟同一个事务；钟房 2 分钟内撤销只改状态并记原因、经办人';
COMMENT ON COLUMN seat_orders.space_id IS '下单的座位屏绑的床位（休息大厅），也是派出的钟单记的服务地点';
COMMENT ON COLUMN seat_orders.session_id IS '派出的钟单（点钟）；技师下单时在忙就是这位技师的下一钟（待上钟，手上这钟做完再上）';
COMMENT ON COLUMN seat_orders.amount_cents IS '下单时屏上写的标价（分）：按技师等级取的专业价 / 资深价，会员折扣、券在离店结账时算（JF24）；账以账单明细为准';
COMMENT ON COLUMN seat_orders.queued IS '下单时这位技师在忙：排这位技师的下一钟（JF15）';
COMMENT ON COLUMN seat_orders.client_key IS '操作编号：与这一单挂账明细的 post_key、idempotency_keys 里那一行（类型 bill_post）相同；原样重提认出这一单';
COMMENT ON COLUMN seat_orders.cancel_reason IS '钟房撤销的原因（2～60 字）；没撤销为空';
