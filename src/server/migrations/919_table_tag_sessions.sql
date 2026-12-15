-- 电子菜单第 E3 批第三步「平板手牌开台」（店主 2026-12-14 MU6「就是系统里的开台」、MU18、MU20、MU21，docs/EMENU_MENUS.md 第 7 节）：
--   table_sessions.kind 多一种 tag（手牌开台）：服务员在平板上点空桌交给客人，客人输手牌、人数，门店系统核对通过的这一刻开台；
--     桌台的账单不记菜（菜照旧记在客人手牌上、离店一起结），收银桌台看板显示「用餐中 · 手牌 · 人数」，任何平板都能接着点；
--   table_sessions.visit_id：手牌开台连上的那位客人的来访（下第一单前能换手牌，MU20），别的开台为空。
-- 号：904 以上只剩 919（910–919 房型台账那一组的末号，914–918 已有先例借用）。店主 2026-12-15 定只用这一个号：
--   新约束先 NOT VALID，在本迁移末尾就 VALIDATE（不另开校验迁移）。table_sessions 行数不多，旧行的 visit_id 都是新加的空列、
--   kind 是原有的两种，校验一扫就过；校验只拿 SHARE UPDATE EXCLUSIVE，不挡读写。
-- 风险已知：已有表加可空列（不改已有行）；开台类型的 CHECK 换成多一种的（同名，先删后加，只有本迁移动它）。
-- 回滚：docs/rollback/919_table_tag_sessions.down.sql。

ALTER TABLE table_sessions DROP CONSTRAINT table_sessions_kind_check;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_kind_check CHECK (kind IN ('regular', 'buffet', 'tag')) NOT VALID;
COMMENT ON COLUMN table_sessions.kind IS '收费台 regular / 自助桌 buffet / 手牌开台 tag：开台时定、之后不变。自助桌的菜同一笔里自动折成 0，清台时结束、不进收银；手牌开台（平板）的菜记在 visit_id 那张手牌上，桌台账单不记菜，清台时撤台';

ALTER TABLE table_sessions ADD COLUMN visit_id bigint;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES visits (id) NOT VALID;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_tag_visit_check CHECK ((kind = 'tag') = (visit_id IS NOT NULL)) NOT VALID;
CREATE INDEX table_sessions_visit_idx ON table_sessions (visit_id) WHERE visit_id IS NOT NULL;
-- 一张手牌同时只在一张桌手牌开台（两台平板同时给同一张牌开两张桌，后到的被这里拦住：TAG_SEATED）
CREATE UNIQUE INDEX table_sessions_open_tag_uq ON table_sessions (visit_id) WHERE status = 'open' AND kind = 'tag';
COMMENT ON COLUMN table_sessions.visit_id IS '手牌开台（kind = tag）：这张桌记菜的那位客人的来访（平板上下第一单前能换手牌）；别的开台为空';

-- 本迁移里就校验（店主定只用一个号，不另开校验迁移）
ALTER TABLE table_sessions VALIDATE CONSTRAINT table_sessions_kind_check;
ALTER TABLE table_sessions VALIDATE CONSTRAINT table_sessions_visit_id_fkey;
ALTER TABLE table_sessions VALIDATE CONSTRAINT table_sessions_tag_visit_check;
