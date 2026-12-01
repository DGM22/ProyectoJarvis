"""
Entrada simple de Jarvis Home para probar el timbre sin armar toda la casa.

Misma puerta que la casa (hueco de 75 × 175 mm), con:
  - panel del timbre a la derecha: cámara, micrófono, botón y rejilla con aro
    para la bocina de 40 mm (por detrás);
  - puerta que gira con el servo SG90 (arriba, eje de la bisagra) y un perno
    impreso en la base (abajo);
  - base con ranuras donde entra el muro (sin pegamento).

Genera en ./salida_3d/ (ya acostados para imprimir, sin soportes):
  entrada_muro.stl     170 × 210 mm, cara de enfrente sobre la cama (cama de 220 mm o más)
  entrada_puerta.stl   cara de enfrente sobre la cama
  entrada_base.stl     tal cual
  entrada_armada.stl   todo armado, solo para verlo
  vista_entrada.png

Uso: python3 entrada_3d.py   (pip install trimesh manifold3d matplotlib)
"""
import os

import numpy as np
import trimesh

AQUI = os.path.dirname(os.path.abspath(__file__))
SALIDA = os.path.join(AQUI, "salida_3d")

# ======================= PARÁMETROS (mm) =======================
HOLGURA = 0.25           # juego de las ranuras y el perno
MURO_T = 5.0
PUERTA_W, PUERTA_H = 75.0, 175.0   # hueco de la puerta (igual que la casa)
MARGEN_IZQ = 25.0        # muro a la izquierda de la puerta
PANEL_W = 70.0           # muro a la derecha: panel del timbre
MURO_H = 205.0
BASE_T = 5.0
PORCHE = 40.0            # base al frente del muro
ATRAS = 65.0             # base detrás del muro (electrónica)

# Panel del timbre: alturas desde el piso, centrado en el panel
CAMARA = (165.0, 10.0)       # altura, diámetro de la lente
MICROFONO = (148.0, 3.0)
BOTON = (128.0, 12.6)        # altura, lado del cuadro
BOCINA = (85.0, 40.0, 32.0)  # altura, diámetro de la bocina, zona de rejilla

# Puerta (va por DETRÁS del muro y lo traslapa para que no se vea luz)
TRASLAPE = 4.0
PUERTA_T = 4.0
SEP_MURO = 4.5           # aire entre el muro y la puerta
JUEGO_PISO = 2.0         # la puerta flota sobre la base (descansa en el perno)

# Servo SG90 (de cabeza: el eje apunta hacia abajo, a la puerta)
SG90_L, SG90_W, SG90_H = 22.5, 12.2, 22.7
SG90_EJE = 5.9           # del eje a la orilla corta del cuerpo
SG90_OREJAS = 27.5       # entre los agujeros de las orejas
SG90_OREJA_Z = 4.0       # de la cara del eje a las orejas
CORNETA_HUECO = 7.5      # diámetro del centro del brazo (corneta)
CORNETA_BRAZO = (20.0, 6.5)  # largo desde el eje, ancho
CORNETA_PROF = 4.5
PERNO_D = 3.0

X, Y, Z = np.eye(3)
MURO_W = MARGEN_IZQ + PUERTA_W + PANEL_W
EJE_X = MARGEN_IZQ                                   # bisagra en la orilla izquierda del hueco
EJE_Y = PORCHE + MURO_T + SEP_MURO + PUERTA_T        # eje del servo (centro del refuerzo)
PANEL_X = MARGEN_IZQ + PUERTA_W + PANEL_W / 2
PUERTA_Z0 = BASE_T + JUEGO_PISO
PUERTA_Z1 = BASE_T + PUERTA_H + TRASLAPE
EJE_CARA_Z = PUERTA_Z1 + 1.5                         # cara del servo donde sale el eje
TABS = [(4.0, 21.0), (110.0, 130.0), (145.0, 165.0)]  # pestañas del muro (x)


def caja(x0, y0, z0, x1, y1, z1):
    b = trimesh.creation.box(extents=(x1 - x0, y1 - y0, z1 - z0))
    b.apply_translation(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    return b


def cil(d, x, y, z0, z1, eje="z", lados=64):
    c = trimesh.creation.cylinder(radius=d / 2, height=z1 - z0, sections=lados)
    c.apply_translation((0, 0, (z0 + z1) / 2))
    if eje == "y":  # cilindro que atraviesa el muro (de frente)
        c.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, X))
        c.apply_translation((x, 0, y))
        return c
    c.apply_translation((x, y, 0))
    return c


def unir(*m):
    return trimesh.boolean.union(list(m), engine="manifold")


def restar(a, *b):
    return trimesh.boolean.difference([a, *b], engine="manifold")


# ---------------------------------------------------------------------------
def muro():
    y0, y1 = PORCHE, PORCHE + MURO_T
    z0 = BASE_T
    pared = caja(0, y0, z0, MURO_W, y1, z0 + MURO_H)
    pestanas = [caja(a, y0, 0, b, y1, z0) for a, b in TABS]
    pared = unir(pared, *pestanas)

    huecos = [caja(MARGEN_IZQ, y0 - 1, -1, MARGEN_IZQ + PUERTA_W, y1 + 1, z0 + PUERTA_H)]
    alto_cam, d_cam = CAMARA
    alto_mic, d_mic = MICROFONO
    alto_bot, lado = BOTON
    huecos.append(cyl_frente(d_cam, PANEL_X, z0 + alto_cam))
    huecos.append(cyl_frente(d_mic, PANEL_X, z0 + alto_mic))
    huecos.append(caja(PANEL_X - lado / 2, y0 - 1, z0 + alto_bot - lado / 2,
                       PANEL_X + lado / 2, y1 + 1, z0 + alto_bot + lado / 2))
    # Rejilla hexagonal de la bocina
    alto_boc, d_boc, d_rejilla = BOCINA
    hoyo, paso = 2.6, 4.0
    for fila in range(-8, 9):
        dz = fila * paso * np.sqrt(3) / 2
        for col in range(-8, 9):
            dx = col * paso + (fila % 2) * paso / 2
            if np.hypot(dx, dz) <= d_rejilla / 2 - hoyo / 2:
                huecos.append(cyl_frente(hoyo, PANEL_X + dx, z0 + alto_boc + dz, lados=16))
    pared = restar(pared, *huecos)

    # Aro por detrás que centra la bocina sobre la rejilla
    aro = restar(
        cyl_atras(d_boc + 2 * HOLGURA + 4, PANEL_X, z0 + alto_boc, y1, y1 + 5),
        cyl_atras(d_boc + 2 * HOLGURA, PANEL_X, z0 + alto_boc, y1 - 1, y1 + 6),
    )

    # Pilares de las orejas del SG90 (atornilla con los tornillos que trae el servo)
    centro = EJE_X + SG90_L / 2 - SG90_EJE
    orejas_z = EJE_CARA_Z + SG90_OREJA_Z
    pilares, pilotos = [], []
    for x in (centro - SG90_OREJAS / 2, centro + SG90_OREJAS / 2):
        pilares.append(caja(x - 2.0, y1 - 0.5, PUERTA_Z1 + 1, x + 2.0, EJE_Y + SG90_W / 2, orejas_z))
        pilotos.append(cil(1.8, x, EJE_Y, orejas_z - 4, orejas_z + 1))
    soporte = restar(unir(*pilares), *pilotos)
    return unir(pared, aro, soporte)


def cyl_frente(d, x, z, lados=48):
    return cil(d, x, z, PORCHE - 1, PORCHE + MURO_T + 1, eje="y", lados=lados)


def cyl_atras(d, x, z, y0, y1):
    return cil(d, x, z, y0, y1, eje="y", lados=96)


# ---------------------------------------------------------------------------
def puerta():
    x0 = EJE_X - TRASLAPE
    x1 = MARGEN_IZQ + PUERTA_W + TRASLAPE
    frente = EJE_Y - PUERTA_T
    hoja = caja(x0, frente, PUERTA_Z0, x1, EJE_Y, PUERTA_Z1)
    # Refuerzos de la bisagra (arriba: corneta del servo; abajo: perno)
    largo, ancho = CORNETA_BRAZO
    arriba = caja(x0, frente, PUERTA_Z1 - 10, EJE_X + largo + 3, EJE_Y + PUERTA_T, PUERTA_Z1)
    abajo = caja(x0, frente, PUERTA_Z0, EJE_X + 8, EJE_Y + PUERTA_T, PUERTA_Z0 + 12)
    p = unir(hoja, arriba, abajo)
    corneta = unir(
        cil(CORNETA_HUECO, EJE_X, EJE_Y, PUERTA_Z1 - CORNETA_PROF, PUERTA_Z1 + 1),
        caja(EJE_X, EJE_Y - ancho / 2, PUERTA_Z1 - CORNETA_PROF, EJE_X + largo, EJE_Y + ancho / 2, PUERTA_Z1 + 1),
    )
    perno = cil(PERNO_D + 2 * HOLGURA + 0.2, EJE_X, EJE_Y, PUERTA_Z0 - 1, PUERTA_Z0 + 6)
    return restar(p, corneta, perno)


# ---------------------------------------------------------------------------
def base():
    plato = caja(0, 0, 0, MURO_W, PORCHE + MURO_T + ATRAS, BASE_T)
    ranuras = [
        caja(a - HOLGURA, PORCHE - HOLGURA, -1, b + HOLGURA, PORCHE + MURO_T + HOLGURA, BASE_T + 1)
        for a, b in TABS
    ]
    perno = cil(PERNO_D, EJE_X, EJE_Y, BASE_T - 0.5, PUERTA_Z0 + 6)
    # Paso de cables por debajo, detrás del panel
    cables = cil(10, PANEL_X, PORCHE + MURO_T + 25, -1, BASE_T + 1)
    return unir(restar(plato, *ranuras, cables), perno)


# ---------------------------------------------------------------------------
def acostar(m):
    """Cara de enfrente (y mínima) sobre la cama: lo de atrás crece hacia arriba."""
    m = m.copy()
    m.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, X))
    lo = m.bounds[0]
    m.apply_translation(-lo)
    return m


def vista(m, ruta):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    fig = plt.figure(figsize=(10, 5))
    for i, azim in enumerate((-60, 125), 1):
        ax = fig.add_subplot(1, 2, i, projection="3d")
        v, f = trimesh.remesh.subdivide_to_size(m.vertices, m.faces, max_edge=m.extents.max() / 50)
        d = trimesh.Trimesh(v, f, process=False)
        luz = np.array([0.3, -0.5, 0.8]) if i == 1 else np.array([-0.3, 0.6, 0.75])
        luz /= np.linalg.norm(luz)
        brillo = 0.3 + 0.7 * np.clip(d.face_normals @ luz, 0, 1)
        ax.add_collection3d(Poly3DCollection(d.vertices[d.faces], facecolors=np.outer(brillo, [0.82, 0.64, 0.45])))
        lo, hi = m.bounds
        c, r = (lo + hi) / 2, (hi - lo).max() / 2
        ax.set_xlim(c[0] - r, c[0] + r)
        ax.set_ylim(c[1] - r, c[1] + r)
        ax.set_zlim(c[2] - r, c[2] + r)
        ax.view_init(elev=15, azim=azim)
        ax.set_axis_off()
        ax.set_title("Frente" if i == 1 else "Atrás (servo, aro de bocina)")
    w, dd, h = m.extents
    fig.suptitle(f"Entrada simple · {w:.0f} × {dd:.0f} × {h:.0f} mm")
    fig.savefig(ruta, dpi=110, bbox_inches="tight")
    plt.close(fig)


def guardar(m, nombre):
    m.export(os.path.join(SALIDA, nombre))
    w, d, h = m.extents
    print(f"  {nombre}: {w:.1f} × {d:.1f} × {h:.1f} mm ({'ok' if m.is_watertight else 'OJO: abierta'})")


if __name__ == "__main__":
    os.makedirs(SALIDA, exist_ok=True)
    m, p, b = muro(), puerta(), base()
    guardar(acostar(m), "entrada_muro.stl")
    guardar(acostar(p), "entrada_puerta.stl")
    guardar(b, "entrada_base.stl")
    armada = unir(m, p, b)
    guardar(armada, "entrada_armada.stl")
    vista(armada, os.path.join(SALIDA, "vista_entrada.png"))
