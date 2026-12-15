"""Colour-key the flat chroma-green background out of a generated sprite -> RGBA PNG.
M2.10: uses art/tools/inkcut.key (border flood + colour decontamination) so soft edges carry the art's colour, not key green /
light haze. Usage: python3 art/hero/chroma_key.py in.jpg out.png"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
from PIL import Image
from inkcut import key, save_rgba
src, dst = sys.argv[1], sys.argv[2]
out = key(Image.open(src))
save_rgba(out, dst)
print('opaque px', int((out[..., 3] > 127).sum()))
