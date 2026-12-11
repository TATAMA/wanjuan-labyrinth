#!/usr/bin/env python3
"""Rebuild public/fonts/wanjuan-ui.ttf: a subset of Noto Sans CJK TC (OFL) with every non-ASCII character
used in src/ (TS + JSON), public/tuning.json and index.html. Needs fontTools (pyftsubset) and the system Noto Sans CJK font."""
import glob, subprocess, sys
from fontTools.ttLib import TTCollection

SRC = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
chars = set()
for f in glob.glob('src/**/*.ts', recursive=True) + glob.glob('src/**/*.json', recursive=True) + ['index.html', 'public/tuning.json']:
    chars |= {c for c in open(f, encoding='utf-8').read() if ord(c) > 126}
chars |= set('０１２３４５６７８９？！（）：，。、「」●○×▶◀')
idx = next(i for i, f in enumerate(TTCollection(SRC).fonts) if 'Noto Sans CJK TC' in str(f['name'].getDebugName(1)))
text = ''.join(sorted(chars))
subprocess.run(['pyftsubset', SRC, f'--font-number={idx}', f'--text={text}', '--unicodes=U+0020-007E',
                '--output-file=public/fonts/wanjuan-ui.ttf', '--no-hinting'], check=True)
print(f'{len(chars)} non-ASCII glyphs -> public/fonts/wanjuan-ui.ttf (font #{idx})')
