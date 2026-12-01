"""Dibuja cada hoja con el nombre de cada pieza (solo para revisar; NO se manda a cortar)."""
import os
import pickle

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import PathPatch, Rectangle
from matplotlib.path import Path

from generar import CAMA, anillos

base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "salida")
with open(os.path.join(base, "_hojas.pkl"), "rb") as f:
    hojas = pickle.load(f)


def parche(g, **kw):
    verts, codes = [], []
    for r in anillos(g):
        verts += r
        codes += [Path.MOVETO] + [Path.LINETO] * (len(r) - 2) + [Path.CLOSEPOLY]
    return PathPatch(Path(verts, codes), **kw)


n = len(hojas)
fig, axs = plt.subplots(n, 1, figsize=(9, 4.9 * n))
for ax, (nombre, piezas) in zip(axs, hojas):
    acr = nombre.startswith("ACRILICO")
    ax.add_patch(Rectangle((0, 0), *CAMA, fill=False, ec="#999", ls="--", lw=0.8))
    for nom, corte, lineas, relleno in piezas:
        ax.add_patch(parche(corte, fc="#cfe8ff" if acr else "#e9d3b4", ec="#d00", lw=0.8))
        for l in lineas:
            xs, ys = zip(*l)
            ax.plot(xs, ys, color="#0033dd", lw=0.6)
        if relleno is not None:
            ax.add_patch(parche(relleno, fc="black", ec="none"))
        b = corte.bounds
        ax.text((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, nom, ha="center", va="center", fontsize=8,
                fontweight="bold", color="#333",
                bbox=dict(fc="white", ec="none", alpha=0.75, pad=1.5))
    ax.set_xlim(-10, CAMA[0] + 10)
    ax.set_ylim(-10, CAMA[1] + 10)
    ax.set_aspect("equal")
    ax.set_title(f"{nombre}  ·  cama {CAMA[0]:.0f} × {CAMA[1]:.0f} mm", fontsize=11, loc="left")
    ax.set_xticks(range(0, int(CAMA[0]) + 1, 100))
    ax.set_yticks(range(0, int(CAMA[1]) + 1, 100))
    ax.tick_params(labelsize=7)
fig.tight_layout()
fig.savefig(os.path.join(base, "vista_previa_hojas.png"), dpi=130)
print("ok")
