"""Colour-key the flat chroma-green background out of a generated sprite -> RGBA PNG (soft edges, green despill)."""
import sys
import numpy as np
from PIL import Image, ImageDraw
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
a = np.array(im).astype(float)
key = np.median(np.concatenate([a[:8].reshape(-1,3), a[-8:].reshape(-1,3), a[:,:8].reshape(-1,3), a[:,-8:].reshape(-1,3)]), axis=0)
d = np.sqrt(((a - key) ** 2).sum(2))
# connected-to-border background only (so greens inside the character survive)
near = d < 70
bg = np.zeros_like(near)
bg[0,:]=near[0,:]; bg[-1,:]=near[-1,:]; bg[:,0]=near[:,0]; bg[:,-1]=near[:,-1]
while True:   # flood from the border through near-key pixels
    n = bg.copy()
    n[1:,:] |= bg[:-1,:]; n[:-1,:] |= bg[1:,:]; n[:,1:] |= bg[:,:-1]; n[:,:-1] |= bg[:,1:]
    n &= near
    if (n == bg).all(): break
    bg = n
# soft alpha from distance in a band around the keyed region
alpha = np.clip((d - 45) / 60, 0, 1)
alpha[bg & (d < 45)] = 0
# interior non-connected near-key pixels stay opaque
alpha[~bg & near] = 1
# only soften near the bg boundary; everything far from key stays 1
alpha[d > 105] = 1
# despill: green above the max of red/blue is spill from the key
r, g, b = a[..., 0], a[..., 1], a[..., 2]
lim = np.maximum(r, b) * 1.02 + 2
g2 = np.where(alpha < 1, np.minimum(g, lim), g)
out = np.dstack([r, g2, b, alpha * 255]).clip(0, 255).astype('uint8')
Image.fromarray(out, 'RGBA').save(dst)
print('key', key, 'opaque px', int((alpha > 0.5).sum()))
