-- 电子菜单第 E2 批「菜单」（店主 2026-12-14 确认，设计见 docs/EMENU_MENUS.md 第 6、12 节，docs/PENDING_DECISIONS.md MU1、MU2、MU5、MU25、MU35）：
-- 一份菜单 = 用在哪几个出餐位置、哪几个出餐时间的一套分类与页。设计师建好位置与时间，一键把那里、那时能卖的 SKU 导进来。
--   ① emenu_menus：菜单（中英文名、出餐位置、出餐时间、排序、启用、版本），按店分（store_id：出餐位置是按店的分区；
--      #603 安全审查 P1：一家店的人只看、只改自己店的菜单）。出餐位置存分区编号（按店的 dining_zones，不建外键：
--      删分区以后照名单读时跳过）与「其他包房」一个勾；all_zones = 位置全勾（以后新建的分区也算，升级出来的「现在的菜单」用它）。
--      出餐时间是餐饮设置的四个餐段（早 breakfast / 中 lunch / 晚 dinner / 宵夜 supper），至少一个。
--   ② emenu_categories.menu_id：分类属于哪一份菜单。升级时现有的分类原样挂到一份「现在的菜单」上（位置、时间全勾），
--      平板看到的菜与升级前一样（MU35）；分类名从「全部不能重名」改成「同一份菜单里不能重名」（几份菜单都可以有「面食」）。
-- 外键、CHECK 先 NOT VALID，899 再 VALIDATE 并把 menu_id 设成必填；外键各建索引。
-- 风险已知：emenu_categories 只有几十行，加一列、换一条唯一索引、回填一列都很快；新表没有旧数据。
-- 回滚：先 docs/rollback/899_emenu_menus_validate.down.sql，再 docs/rollback/897_emenu_menus.down.sql。

-- ───────────── ① 菜单 ─────────────
CREATE TABLE emenu_menus (
  id          bigserial PRIMARY KEY,
  store_id    bigint NOT NULL DEFAULT yuzu_store(),
  name        text NOT NULL,
  name_en     text NOT NULL DEFAULT '',
  zone_ids    bigint[] NOT NULL DEFAULT '{}',
  rooms       boolean NOT NULL DEFAULT false,
  all_zones   boolean NOT NULL DEFAULT false,
  periods     text[] NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  version     integer NOT NULL DEFAULT 1,
  created_by  bigint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  bigint,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 16) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_name_en_check CHECK (char_length(name_en) <= 32) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_periods_check
  CHECK (cardinality(periods) BETWEEN 1 AND 4 AND periods <@ ARRAY['breakfast', 'lunch', 'dinner', 'supper']::text[]) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_sort_order_check CHECK (sort_order BETWEEN -9999 AND 9999) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_version_check CHECK (version >= 1) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_store_id_fkey FOREIGN KEY (store_id) REFERENCES stores (id) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_created_by_fkey FOREIGN KEY (created_by) REFERENCES staff (id) NOT VALID;
ALTER TABLE emenu_menus ADD CONSTRAINT emenu_menus_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES staff (id) NOT VALID;
CREATE UNIQUE INDEX emenu_menus_name_uq ON emenu_menus (store_id, lower(btrim(name)));
CREATE INDEX emenu_menus_store_id_fk_idx ON emenu_menus (store_id, sort_order);
CREATE INDEX emenu_menus_created_by_fk_idx ON emenu_menus (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX emenu_menus_updated_by_fk_idx ON emenu_menus (updated_by) WHERE updated_by IS NOT NULL;
CREATE TRIGGER emenu_menus_no_delete BEFORE DELETE ON emenu_menus FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_delete();

COMMENT ON TABLE emenu_menus IS '电子菜单的菜单（店主 2026-12-14 MU1，docs/EMENU_MENUS.md 第 6 节）：用在哪几个出餐位置、哪几个出餐时间的一套分类与页；按店分，停用不删';
COMMENT ON COLUMN emenu_menus.store_id IS '哪家店的菜单（出餐位置是这家店的分区）；分类跟着菜单走';
COMMENT ON COLUMN emenu_menus.zone_ids IS '用在哪几个出餐位置：分区编号（按店的 dining_zones，不建外键；删了的分区读时跳过）';
COMMENT ON COLUMN emenu_menus.rooms IS '用在「其他包房」（房态点单、叫「其他包房」的分区的桌）';
COMMENT ON COLUMN emenu_menus.all_zones IS '位置全勾：以后新建的分区也算（升级时建的「现在的菜单」）';
COMMENT ON COLUMN emenu_menus.periods IS '用在哪几个出餐时间：breakfast 早 / lunch 中 / dinner 晚 / supper 宵夜（餐饮设置的四个餐段），至少一个';
COMMENT ON COLUMN emenu_menus.created_by IS '谁建的；空 = 升级时系统建的';

-- ───────────── ② 分类属于哪一份菜单 ─────────────
ALTER TABLE emenu_categories ADD COLUMN menu_id bigint;
ALTER TABLE emenu_categories ADD CONSTRAINT emenu_categories_menu_id_fkey FOREIGN KEY (menu_id) REFERENCES emenu_menus (id) NOT VALID;
CREATE INDEX emenu_categories_menu_id_fk_idx ON emenu_categories (menu_id);
COMMENT ON COLUMN emenu_categories.menu_id IS '属于哪一份菜单（迁移 897；升级时原有的分类都挂在「现在的菜单」上）';

-- 已有分类的库：在本店（编号 1）建一份「现在的菜单」（位置、时间全勾），把分类全挂上去（MU35：升级后平板看到的菜和升级前一样）。
-- 还没建菜单的别家店，平板照旧显示本店这一份（只读，与升级前一样；emenu/tablet-menu.ts）
INSERT INTO emenu_menus (store_id, name, name_en, rooms, all_zones, periods, sort_order)
SELECT 1, '现在的菜单', 'Menu', true, true, ARRAY['breakfast', 'lunch', 'dinner', 'supper']::text[], 0
WHERE EXISTS (SELECT 1 FROM emenu_categories);
UPDATE emenu_categories SET menu_id = (SELECT min(id) FROM emenu_menus) WHERE menu_id IS NULL;

-- 分类名：同一份菜单里不重名（几份菜单可以各有一个「面食」）
DROP INDEX emenu_categories_name_uq;
CREATE UNIQUE INDEX emenu_categories_menu_name_uq ON emenu_categories (menu_id, lower(btrim(name)));
