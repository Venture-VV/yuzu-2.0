// 每份菜单的氛围大图（店主 2026-12-16「氛围大图可以跟不同菜单在工作台里修改」，docs/EMENU_STUDIO_1216.md 第 3 节）：
// 起始页选中「氛围大图」那一块时右边的一段——画布顶上「菜单」下拉看的是哪份菜单，就换哪份的图；
// 没换的用后台「电子菜单 → 设置」里传的那张（默认）。裁切（焦点、放大）跟着用的那张走：这份菜单自己的图记在它自己身上。

import { menuCoverOf, setMenuCover, type StudioBlockNode, type StudioDoc, type StudioNode } from '@shared/studio';
import { Button } from '../../components/ui';
import { CanvasImageFocus } from './focusField';

export interface MenuCoverOps {
  /** 画布上看的这份菜单（下拉没选时是平板现在用的那份）；一份菜单都还没建时为 null */
  menu: { id: number; name: string } | null;
  /** 后台「电子菜单 → 设置」里传的那张（默认）有没有 */
  hasDefault: boolean;
  /** 打开「导入图片」给这份菜单选一张 */
  pick: () => void;
}

const PanelLabel = ({ children }: { children: React.ReactNode }) => <div className="text-[12px] font-medium tracking-wide text-ink-3">{children}</div>;

export function MenuCoverSection({
  node,
  doc,
  ops,
  onChange,
  set,
}: {
  node: StudioBlockNode;
  doc: StudioDoc;
  ops: MenuCoverOps;
  onChange: (fn: (d: StudioDoc) => StudioDoc, coalesce?: string) => void;
  /** 改这一块（默认那张的裁切记在这一块上） */
  set: (patch: Partial<StudioNode>, key: string) => void;
}) {
  const menu = ops.menu;
  const own = menu ? menuCoverOf(doc, menu.id) : null;
  const ownCount = Object.keys(doc.menuCovers ?? {}).length;
  const crop = (patch: { focus?: { x: number; y: number } | undefined; zoom?: number | undefined }, key: string) => {
    if (own && menu) {
      const next = { ...own, ...patch };
      if (next.focus === undefined) delete next.focus;
      if (next.zoom === undefined) delete next.zoom;
      onChange((d) => setMenuCover(d, menu.id, next), `cover.${menu.id}.${key}`);
    } else set(patch as Partial<StudioNode>, key);
  };
  return (
    <div className="space-y-1.5" data-testid="studio-menu-cover">
      <PanelLabel>这份菜单的氛围大图</PanelLabel>
      <div className="rounded-md bg-paper-2 px-2 py-1.5 text-[12px] leading-snug text-ink-2" data-testid="studio-menu-cover-state" data-own={own ? '1' : '0'} data-asset={own?.asset ?? ''}>
        {menu ? (
          own ? (
            <>「{menu.name}」用自己的图（只换这份菜单，别的菜单不变）。</>
          ) : (
            <>
              「{menu.name}」用{ops.hasDefault ? '默认的那张（后台「电子菜单 → 设置」里传的）' : '底色（后台「电子菜单 → 设置」里还没传默认的图）'}。
            </>
          )
        ) : (
          '还没有菜单：先在后台「电子菜单 → 菜单」建一份。'
        )}
        {ownCount > 0 && <span className="text-ink-3">（{ownCount} 份菜单设了自己的图；画布顶上「菜单」下拉切换看）</span>}
      </div>
      {menu && (
        <div className="flex gap-1">
          <Button size="sm" variant="secondary" className="flex-1" onClick={ops.pick} data-testid="studio-menu-cover-pick">
            {own ? '换一张…' : '给这份菜单换一张…'}
          </Button>
          {own && (
            <Button size="sm" variant="ghost" onClick={() => onChange((d) => setMenuCover(d, menu.id, null), `cover.${menu.id}`)} data-testid="studio-menu-cover-clear">
              用回默认
            </Button>
          )}
        </div>
      )}
      <PanelLabel>{own ? '这份菜单的图的裁切' : '默认那张的裁切'}</PanelLabel>
      <CanvasImageFocus
        key={own ? `own-${own.asset}` : 'default'}
        selector={`[data-studio-node="${node.id}"] img`}
        focus={own ? own.focus : node.focus}
        zoom={own ? own.zoom : node.zoom}
        onFocus={(v) => crop({ focus: v }, 'focus')}
        onZoom={(v) => crop({ zoom: v }, 'zoom')}
        onReset={() => crop({ focus: undefined, zoom: undefined }, 'crop')}
        testId="studio-cover-focus"
      />
    </div>
  );
}
