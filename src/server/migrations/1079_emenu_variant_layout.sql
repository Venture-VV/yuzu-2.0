-- 工作台「自定义」与「新增的」版式入口统一（店主 2026-12-22 拍板，Issue #951）：
-- 后台排页时一页的版式除了设计稿的 11 种与网格自定义版式（grid_…，迁移 706），还能直接选基于 11 种复制/上传得到的衍生版式：
-- var_<基础版式>_<u编号>（如 var_cover_u1234abcd、var_duo_stagger_u5678efgh），与 src/shared/emenu.ts 的
-- EMENU_VARIANT_KEY_PATTERN 一字不差（tests/studio-grid-layout.test.ts 核对）。
-- 编号自带基础版式名，后台排页、数据库约束与平板无需查版面 JSON 即可得出道数上限（最多 10 道，emenu_page_dishes 位置 0–9 不用改）、
-- 有无竖排小标题与默认各块位置；名字与改过的样子仍存在工作台版面（doc.layouts[u编号]）里，已有草稿与发布版面零数据迁移即生效。
-- emenu_pages_layout_check 读出当时的约束表达式再 OR 上这种写法（不照旧名单重建），先 NOT VALID，1080 再 VALIDATE。
-- 风险已知：只放宽一条约束，不加列、不改已有数据；原来的 11 种与 grid_ 自定义版式照旧都认。
-- 回滚：先执行 docs/rollback/1080_emenu_variant_layout_validate.down.sql，再执行 docs/rollback/1079_emenu_variant_layout.down.sql
-- （回滚前先在后台把使用衍生版式的页换成 11 种或 grid_ 版式）。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'emenu_pages'::regclass AND conname = 'emenu_pages_layout_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原来的版式约束 emenu_pages_layout_check 不存在'; END IF;
  ALTER TABLE emenu_pages DROP CONSTRAINT emenu_pages_layout_check;
  EXECUTE format(
    'ALTER TABLE emenu_pages ADD CONSTRAINT emenu_pages_layout_check CHECK ((%s) OR layout ~ %L) NOT VALID',
    expression,
    '^var_(cover|list_image|single_wide|single_left|single_right|duo_stagger|duo_row|duo_mixed|trio_row|trio_mixed|list_text)_u[a-z0-9]{3,15}$'
  );
END $$;

COMMENT ON COLUMN emenu_pages.layout IS '这一页的版式：设计稿的 11 种（cover、list_image……）、工作台新建的自定义版式 grid_几道_几张_排法_后缀，或基于 11 种复制/上传的衍生版式 var_基础版式_u编号（2026-12-22 统一入口，名字与改过的样子在工作台版面里）';
