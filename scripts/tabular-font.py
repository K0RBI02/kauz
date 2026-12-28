"""Builds src/fonts/inter-tabular.woff2 from the Inter font in node_modules.

It holds the tabular digits and signs of Inter as ordinary characters. With `font-variant-numeric: tabular-nums`
they are only swapped in while drawing. On Linux such glyphs are missing from the text of a PDF: numbers in
tables can be seen, but not copied or searched. That is why the print styles use this font.

Needed after updating Inter: pip install fonttools brotli && python3 scripts/tabular-font.py
"""
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parent.parent
font = TTFont(root / "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")

gsub = font["GSUB"].table
tabular = {}
for record in gsub.FeatureList.FeatureRecord:
    if record.FeatureTag == "tnum":
        for index in record.Feature.LookupListIndex:
            for table in gsub.LookupList.Lookup[index].SubTable:
                tabular.update(getattr(table, "ExtSubTable", table).mapping)

chars = [char for char, glyph in font.getBestCmap().items() if glyph in tabular]
for table in font["cmap"].tables:
    table.cmap = {char: tabular.get(glyph, glyph) for char, glyph in table.cmap.items()}
for name in font["name"].names:
    if name.nameID in (1, 4):
        name.string = "Inter Tabular"

subsetter = Subsetter(Options(layout_features=[], name_IDs=["*"], notdef_outline=True))
subsetter.populate(unicodes=chars)
subsetter.subset(font)
font.flavor = "woff2"
font.save(root / "src/fonts/inter-tabular.woff2")
