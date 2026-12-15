// 电子菜单这个领域对别的领域公开的部分（docs/CONVENTIONS.md 第 3 节：别的领域只引用 <领域>/index.ts）。
// 图片按内容存、只追加：价目表零点菜品的图（docs/PRICE_CATALOG.md 第 11 节）与电子菜单、菜品管理用同一张图片表。
export { emenuImage, saveEmenuImage } from './core';
// 电子菜单第 E2 批：平板现在用哪一份菜单（Studio 的画布按它看，docs/EMENU_MENUS.md 第 10 节）
export { loadMenus, tabletMenuId } from './tablet-menu';
