-- 防并发每周冲突统计（店主 2026-12-23「按方案开工」，docs/PENDING_DECISIONS.md BK31）：提前问了、接手了、自动避开了、到提交才被退回，各多少次。
-- 一店一天一类一种结果一行，每分钟把应用内存里攒的次数加上去。只有次数，不记是谁、哪位客人、哪间房；不进账、不参与任何核对。
-- 地方与结果的词在 src/shared/desk-conflict.ts，加一类要另写迁移放宽 CHECK。
-- 风险已知：只加一张空表，旧版本不读；丢了只影响这张统计。
-- 回滚：docs/rollback/1089_desk_conflict_daily.down.sql。

CREATE TABLE desk_conflict_daily (
  store_id bigint NOT NULL DEFAULT yuzu_store() REFERENCES stores (id),
  day      date NOT NULL,
  place    text NOT NULL CONSTRAINT desk_conflict_daily_place_check CHECK (place IN ('pay', 'bill', 'repeat', 'guest', 'room', 'tag', 'table', 'tech', 'booking', 'wait', 'complaint', 'member')),
  outcome  text NOT NULL CONSTRAINT desk_conflict_daily_outcome_check CHECK (outcome IN ('asked', 'taken', 'dodged', 'late')),
  n        integer NOT NULL CONSTRAINT desk_conflict_daily_n_check CHECK (n > 0),
  PRIMARY KEY (store_id, day, place, outcome)
);
COMMENT ON TABLE desk_conflict_daily IS '防并发冲突统计（1089）：按店按天累加的次数，看提前拦下多少、到提交才被退回多少。只有次数，可以清空';
COMMENT ON COLUMN desk_conflict_daily.day IS '发生在哪天（门店时区的自然日）';
COMMENT ON COLUMN desk_conflict_daily.place IS '哪一类地方：pay 收款、bill 账单、repeat 重复点同样的、guest 同一位客人、room 房间、tag 发手牌、table 桌台台位、tech 技师、booking 预约、wait 排队等房、complaint 客诉、member 会员充值';
COMMENT ON COLUMN desk_conflict_daily.outcome IS '结果：asked 动手前问了一句、taken 选了我来接手、dodged 自动排房或自动分牌换开了、late 到提交才被退回';
COMMENT ON COLUMN desk_conflict_daily.n IS '次数';
