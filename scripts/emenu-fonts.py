#!/usr/bin/env python3
# 电子菜单随应用打包的两个字体文件怎么来的（品牌部《工作台字体需求》，docs/EMENU.md 第 26 节，PENDING_DECISIONS.md ZX1–ZX8）。
# 同样的输入、同一版 fonttools 出来的文件逐字节一样；tests/emenu-brand-font.test.ts 核对输出的摘要，换了输入或参数记得一起改。
# 要 fonttools 与 brotli：pip install fonttools brotli
#
# 1. 英文：python3 scripts/emenu-fonts.py en <SourceSerif4-Italic-VariableFont_opsz,wght.ttf> [输出]
#    把品牌部给的 Source Serif 4 Italic 可变字体（Adobe，SIL OFL 1.1）
#      · 定在字重 Light（wght 300）、光学尺寸 20（opsz 的默认值，设计软件里选 Light 时就是它）；
#      · 字宽放到 110%（这款字体没有字宽轴，浏览器也不会自己把字拉宽：字形、字宽、字偶距、附加符号的位置、斜体角度都按 1.1 横向放大）；
#      · 只留拉丁字母一带（基本拉丁、拉丁补充、扩展 A / B、扩展附加、常用标点与货币符号），转 WOFF2。
#    改过的字体照 OFL 第 3 条不能再用保留字体名「Source」，所以改名 Tangqi Serif Wide；版权、许可原样留着，许可原文在
#    src/client/features/emenu/fonts/OFL-SourceSerif.txt。页面上的字体名是 'Em En' / 'Em Latin'（emenu.css）。
#    默认输出 src/client/features/emenu/fonts/TangqiSerifWide-LightItalic.woff2
#
# 2. 中文与数字：python3 scripts/emenu-fonts.py sung <TW-Sung-98-1-2-dev.ttf> [输出]
#    品牌部给的 TW-Sung（全字庫正宋體）竖排表 vhea 的版本号写成了 0x00010001（规范只有 1.0、1.1），Chrome / Firefox 的字体检查
#    （OTS）因此整款拒收，平板上一个字都用不上。只把这 4 个字节改成 1.0（0x00010000），重算这张表的校验和与整份字体的校验值，
#    字形、字名、版权信息一个字节都不动。用的授权是政府資料開放平臺「全字庫」资料集（https://data.gov.tw/dataset/5961）写明可选的
#    《政府資料開放授權條款－第1版》（允许改作、再散布，要标明来源），说明在 src/client/features/emenu/fonts/TW-Sung-LICENSE.txt。
#    默认输出 src/client/features/emenu/fonts/TW-Sung-98-1-2-dev.ttf

import hashlib
import math
import struct
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

WGHT = 300  # Light
OPSZ = 20  # 光学尺寸的默认值（命名样式 Light Italic 就是 wght 300、opsz 20）
SCALE_X = 1.1  # 字宽 110%
# 品牌部给的那份文件（Source Serif 4 v4.004，Google Fonts 的 SourceSerif4-Italic-VariableFont_opsz,wght.ttf）
SERIF_SHA256 = 'b9d01bde7da209e796bf2e66b112d79fdfe74e70315d4b19eca03532dab62673'
FAMILY = 'Tangqi Serif Wide'
STYLE = 'Light Italic'
PS_NAME = 'TangqiSerifWide-LightItalic'
UNICODES = (
    list(range(0x20, 0x7F))  # 基本拉丁（数字也留着：分数、上下标这些排版功能要用，页面上的数字走 TW-Sung）
    + list(range(0xA0, 0x250))  # 拉丁补充、扩展 A、扩展 B
    + list(range(0x2B0, 0x300))  # 间距修饰符（ˆ ˜ 这些）
    + list(range(0x300, 0x370))  # 组合附加符号
    + list(range(0x1E00, 0x1F00))  # 拉丁扩展附加（越南文等）
    + list(range(0x2000, 0x2070))  # 常用标点（“ ” ‘ ’ – — … 这些）
    + list(range(0x20A0, 0x20D0))  # 货币符号（€ 这些）
    + [0x2122, 0x2116, 0x2190, 0x2192, 0x2212, 0x2215, 0xFB01, 0xFB02]  # ™ № ← → − ∕ ﬁ ﬂ
)


def sx(v):
    return int(round(v * SCALE_X))


def scale_glyf(font):
    glyf = font['glyf']
    hmtx = font['hmtx']
    for name in font.getGlyphOrder():
        g = glyf[name]
        if g.isComposite():
            for c in g.components:
                if hasattr(c, 'firstPt'):
                    raise SystemExit(f'{name} 的部件按点对齐，这个脚本没处理')
                c.x = sx(c.x)
                # 部件自己已经横向放大过：变换矩阵换成 S·T·S⁻¹（x' = x·xx + y·yx，y' = x·xy + y·yy）
                if hasattr(c, 'transform'):
                    (xx, xy), (yx, yy) = c.transform
                    c.transform = [[xx, xy / SCALE_X], [yx * SCALE_X, yy]]
        elif g.numberOfContours > 0:
            g.coordinates.scale((SCALE_X, 1))
            g.coordinates.toInt()
    for name in font.getGlyphOrder():
        g = glyf[name]
        g.recalcBounds(glyf)
        adv, _ = hmtx[name]
        lsb = g.xMin if getattr(g, 'numberOfContours', 0) != 0 else 0
        hmtx[name] = (sx(adv), lsb)


def scale_value_record(vr):
    if vr is None:
        return
    for attr in ('XPlacement', 'XAdvance'):
        if getattr(vr, attr, None):
            setattr(vr, attr, sx(getattr(vr, attr)))


def scale_anchor(a):
    if a is not None:
        a.XCoordinate = sx(a.XCoordinate)


def scale_gpos(font):
    if 'GPOS' not in font:
        return
    for lookup in font['GPOS'].table.LookupList.Lookup:
        for st in lookup.SubTable:
            t = st.ExtSubTable if lookup.LookupType == 9 else st
            kind = t.LookupType if lookup.LookupType == 9 else lookup.LookupType
            if kind == 1:
                if t.Format == 1:
                    scale_value_record(t.Value)
                else:
                    for v in t.Value:
                        scale_value_record(v)
            elif kind == 2:
                if t.Format == 1:
                    for ps in t.PairSet:
                        for pvr in ps.PairValueRecord:
                            scale_value_record(getattr(pvr, 'Value1', None))
                            scale_value_record(getattr(pvr, 'Value2', None))
                else:
                    for c1 in t.Class1Record:
                        for c2 in c1.Class2Record:
                            scale_value_record(getattr(c2, 'Value1', None))
                            scale_value_record(getattr(c2, 'Value2', None))
            elif kind == 3:
                for r in t.EntryExitRecord:
                    scale_anchor(r.EntryAnchor)
                    scale_anchor(r.ExitAnchor)
            elif kind == 4:
                for r in t.MarkArray.MarkRecord:
                    scale_anchor(r.MarkAnchor)
                for r in t.BaseArray.BaseRecord:
                    for a in r.BaseAnchor:
                        scale_anchor(a)
            elif kind == 5:
                for r in t.MarkArray.MarkRecord:
                    scale_anchor(r.MarkAnchor)
                for lig in t.LigatureArray.LigatureAttach:
                    for comp in lig.ComponentRecord:
                        for a in comp.LigatureAnchor:
                            scale_anchor(a)
            elif kind == 6:
                for r in t.Mark1Array.MarkRecord:
                    scale_anchor(r.MarkAnchor)
                for r in t.Mark2Array.Mark2Record:
                    for a in r.Mark2Anchor:
                        scale_anchor(a)
            # 7、8（上下文）只引用别的查找，没有坐标


def scale_gdef(font):
    gdef = font.get('GDEF')
    lig = getattr(gdef.table, 'LigCaretList', None) if gdef else None
    if not lig:
        return
    for glyph in lig.LigGlyph:
        for cv in glyph.CaretValue:
            if cv.Format in (1, 3):
                cv.Coordinate = sx(cv.Coordinate)


def scale_slant(font):
    post = font['post']
    angle = post.italicAngle
    post.italicAngle = round(math.degrees(math.atan(math.tan(math.radians(angle)) * SCALE_X)), 2)
    font['hhea'].caretSlopeRun = sx(font['hhea'].caretSlopeRun)
    font['hhea'].caretOffset = sx(font['hhea'].caretOffset)


def rename(font):
    name = font['name']
    copyright_ = name.getDebugName(0)
    version = name.getDebugName(5).split(';')[0]
    license_ = name.getDebugName(13)
    license_url = name.getDebugName(14)
    designer = name.getDebugName(9)
    vendor_url = name.getDebugName(11)
    name.names = []
    note = (
        f'Modified from Source Serif 4 Italic {version.replace("Version ", "")} for the Tangqi e-menu: '
        f'instanced at wght {WGHT} / opsz {OPSZ}, horizontally scaled to {round(SCALE_X * 100)}%, subset to Latin. '
        'Renamed as required by the SIL OFL (Reserved Font Name "Source").'
    )
    for nid, value in (
        (0, copyright_),
        (1, FAMILY),
        (2, STYLE),
        (3, f'{version.replace("Version ", "")};TQ;{PS_NAME}'),
        (4, f'{FAMILY} {STYLE}'),
        (5, version),
        (6, PS_NAME),
        (8, 'Adobe (original); modified by Tangqi'),
        (9, designer),
        (10, note),
        (11, vendor_url),
        (13, license_),
        (14, license_url),
        (16, FAMILY),
        (17, STYLE),
    ):
        if value:
            name.setName(value, nid, 3, 1, 0x409)
    os2 = font['OS/2']
    os2.usWeightClass = WGHT
    os2.usWidthClass = 6  # 半扩展（SemiExpanded）
    os2.fsSelection = (os2.fsSelection | 0x01) & ~0x40  # ITALIC，不是 REGULAR
    os2.achVendID = 'TQ  '
    os2.recalcAvgCharWidth(font)
    font['head'].macStyle |= 0x02


def build_en(src, out):
    with open(src, 'rb') as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    if digest != SERIF_SHA256:
        print(f'注意：输入文件的摘要是 {digest}，不是品牌部给的那份（{SERIF_SHA256}）', file=sys.stderr)
    font = TTFont(src)
    font = instancer.instantiateVariableFont(font, {'wght': WGHT, 'opsz': OPSZ})
    for tag in ('STAT', 'BASE'):
        if tag in font:
            del font[tag]
    opts = subset.Options()
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.glyph_names = False
    opts.hinting = False
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=UNICODES)
    sub.subset(font)
    scale_glyf(font)
    scale_gpos(font)
    scale_gdef(font)
    scale_slant(font)
    rename(font)
    font['head'].modified = font['head'].created  # 固定时间：同样的输入出同样的文件
    font.recalcTimestamp = False
    font.flavor = 'woff2'
    font.save(out)


# 品牌部给的 TW-Sung-98-1-2-dev.ttf（TW-Sung Version 103.1）
SUNG_SHA256 = '668c97e7fa4a4b86242fd7bf5c8be207c100e598b06d57d9a87267211410e0c1'


def table_checksum(data):
    data = data + b'\0' * (-len(data) % 4)
    return sum(struct.unpack(f'>{len(data) // 4}I', data)) & 0xFFFFFFFF


def build_sung(src, out):
    with open(src, 'rb') as f:
        b = bytearray(f.read())
    digest = hashlib.sha256(b).hexdigest()
    if digest != SUNG_SHA256:
        print(f'注意：输入文件的摘要是 {digest}，不是品牌部给的那份（{SUNG_SHA256}）', file=sys.stderr)
    tables = {}
    for i in range(struct.unpack('>H', b[4:6])[0]):
        rec = 12 + 16 * i
        tag, _, off, length = struct.unpack('>4sIII', b[rec : rec + 16])
        tables[tag] = (rec, off, length)
    rec, off, length = tables[b'vhea']
    version = bytes(b[off : off + 4])
    if version != b'\x00\x01\x00\x01':
        raise SystemExit(f'vhea 的版本号是 {version.hex()}，不是要修的 00010001：换了文件，先看看还要不要修')
    b[off : off + 4] = b'\x00\x01\x00\x00'
    struct.pack_into('>I', b, rec + 4, table_checksum(bytes(b[off : off + length])))
    # 整份字体的校验值（head.checkSumAdjustment）：先清零，全文件按 4 字节加起来，0xB1B0AFBA 减去它
    _, head_off, _ = tables[b'head']
    struct.pack_into('>I', b, head_off + 8, 0)
    struct.pack_into('>I', b, head_off + 8, (0xB1B0AFBA - table_checksum(bytes(b))) & 0xFFFFFFFF)
    with open(out, 'wb') as f:
        f.write(b)


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ('en', 'sung'):
        raise SystemExit('用法：python3 scripts/emenu-fonts.py en|sung <品牌部给的字体文件> [输出]（见文件开头）')
    kind, src = sys.argv[1], sys.argv[2]
    default = 'TangqiSerifWide-LightItalic.woff2' if kind == 'en' else 'TW-Sung-98-1-2-dev.ttf'
    out = sys.argv[3] if len(sys.argv) > 3 else f'src/client/features/emenu/fonts/{default}'
    (build_en if kind == 'en' else build_sung)(src, out)
    with open(out, 'rb') as f:
        data = f.read()
    print(f'{out}：{len(data)} 字节，sha256 {hashlib.sha256(data).hexdigest()}')


if __name__ == '__main__':
    main()
