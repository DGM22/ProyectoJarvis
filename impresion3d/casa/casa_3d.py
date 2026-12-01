"""
Jarvis Home: del diseño de corte láser (maqueta_laser/generar.py) a modelos 3D.

Genera en ./salida_3d/:
  casa_armada_1a1.stl      La casa armada a tamaño real con las piezas de MDF
                           (para verla en el slicer o en un visor 3D).
  casa_miniatura.stl       Maqueta SÓLIDA a escala (por defecto 1:2, ~20×15×15 cm)
                           que se imprime de una pieza y sin soportes.
  piezas_1a1/*.stl         Cada pieza de MDF como placa de 3 mm, por si quieren
                           imprimir las piezas en vez de cortarlas.
  vista_*.png              Vistas previas para revisar sin abrir nada.

Uso (una sola vez: pip install shapely ezdxf matplotlib trimesh manifold3d):
    python3 casa_3d.py
Si cambian medidas en maqueta_laser/generar.py, se vuelve a correr y todo se regenera.
"""
import os
import sys

import numpy as np
import trimesh
from shapely.geometry import box

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AQUI, "maqueta_laser"))
import generar as g  # noqa: E402  (las piezas y medidas del corte láser)

# ======================= PARÁMETROS =======================
ESCALA_MINI = 0.5        # 0.5 = 1:2 (20×15×15 cm). 0.4 = 16×12×12 cm. Menos de 0.35 queda frágil.
RELIEVE = 0.8            # mm (a tamaño real) que sobresalen la placa y el camino de piedras
PROFUNDIDAD_HUECOS = 4.0  # mm (a tamaño real) que se hunden puerta y ventana en la maqueta

SALIDA = os.path.join(AQUI, "salida_3d")
T, BASE_W, BASE_D, BASE_H = g.T, g.BASE_W, g.BASE_D, g.BASE_H
M = g.MARGEN_CUARTO
Y_FACHADA = g.FACHADA_Y
Y_ATRAS = BASE_D - M
Z_PISO = BASE_H                     # superficie de la base (donde se para la fachada)
Z_TECHO = BASE_H + g.FACHADA_H      # altura total de la casa

# Ejes del mundo: X = ancho (izq→der), Y = profundidad (0 = frente), Z = altura.
X, Y, Z = np.eye(3)


def extruir(geo, grosor):
    """Polígono (o multipolígono) de shapely → sólido de `grosor` mm."""
    partes = [p for p in getattr(geo, "geoms", [geo]) if p.area > 0]
    return trimesh.util.concatenate([trimesh.creation.extrude_polygon(p, grosor) for p in partes])


def colocar(malla, eu, ev, ew, origen):
    """Lleva una pieza plana (u, v en su dibujo; w = grosor) a su lugar en la casa."""
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = eu, ev, ew, origen
    malla = malla.copy()
    malla.apply_transform(m)  # trimesh corrige solo las caras si la matriz refleja
    return malla


def pieza(nombre):
    return next(p for p in g.piezas if p.nombre == nombre)


def unir(mallas):
    return trimesh.boolean.union(mallas, engine="manifold")


# ======================= CASA ARMADA (piezas reales) =======================
def casa_armada():
    partes = []
    # Caja de la base
    partes.append(colocar(extruir(pieza("base_fondo").corte, T), X, Y, Z, (0, 0, 0)))
    partes.append(colocar(extruir(pieza("base_tapa").corte, T), X, Y, Z, (0, 0, BASE_H - T)))
    partes.append(colocar(extruir(pieza("base_frente").corte, T), X, Z, Y, (0, 0, 0)))
    lado = extruir(pieza("base_lado_A").corte, T)   # u = desde atrás (borde liso)
    partes.append(colocar(lado, -Y, Z, X, (0, BASE_D, 0)))
    partes.append(colocar(lado, -Y, Z, X, (BASE_W - T, BASE_D, 0)))
    # Cuarto
    partes.append(colocar(extruir(pieza("fachada").corte, T), X, Z, Y, (M, Y_FACHADA, Z_PISO)))
    muro = extruir(pieza("cuarto_lado_A").corte, T)  # u = desde atrás
    partes.append(colocar(muro, -Y, Z, X, (M, Y_ATRAS, Z_PISO)))
    partes.append(colocar(muro, -Y, Z, X, (BASE_W - M - T, Y_ATRAS, Z_PISO)))
    partes.append(colocar(extruir(pieza("techo").corte, T), X, -Y, Z, (M, Y_ATRAS, Z_TECHO - T)))
    # Puerta cerrada, 1 mm hacia adentro para que se note el marco
    x_puerta = M + g.PUERTA["x0"] + g.HOLGURA_PUERTA / 2
    partes.append(colocar(extruir(pieza("puerta").corte, T), X, Z, Y, (x_puerta, Y_FACHADA + 1, Z_PISO)))
    # Placa al frente, con el texto en relieve
    placa = pieza("placa_nombre")
    x_placa, z_placa = BASE_W / 2 - 60, BASE_H / 2 - 15
    partes.append(colocar(extruir(placa.corte, T), X, Z, Y, (x_placa, -T, z_placa)))
    partes.append(colocar(extruir(placa.relleno, RELIEVE), X, Z, Y, (x_placa, -T - RELIEVE, z_placa)))
    return unir(partes)


# ======================= MAQUETA SÓLIDA (para imprimir) =======================
def casa_miniatura():
    """Volúmenes llenos: sin huecos internos ni puentes largos, así no lleva soportes."""
    base = trimesh.creation.box(extents=(BASE_W, BASE_D, BASE_H))
    base.apply_translation((BASE_W / 2, BASE_D / 2, BASE_H / 2))

    cuarto_w, cuarto_d, cuarto_h = BASE_W - 2 * M, Y_ATRAS - Y_FACHADA, g.FACHADA_H
    cuarto = trimesh.creation.box(extents=(cuarto_w, cuarto_d, cuarto_h))
    cuarto.apply_translation((M + cuarto_w / 2, Y_FACHADA + cuarto_d / 2, Z_PISO + cuarto_h / 2))

    # Puerta y ventana hundidas en la fachada
    huecos = []
    for x0, x1, z0, z1 in (
        (g.PUERTA["x0"], g.PUERTA["x1"], 0.0, g.PUERTA["alto"]),
        (g.VENTANA["x0"], g.VENTANA["x1"], g.VENTANA["z0"], g.VENTANA["z1"]),
    ):
        hueco = trimesh.creation.box(extents=(x1 - x0, 2 * PROFUNDIDAD_HUECOS, z1 - z0))
        hueco.apply_translation((M + (x0 + x1) / 2, Y_FACHADA, Z_PISO + (z0 + z1) / 2 + 0.01))
        huecos.append(hueco)

    # Placa y camino de piedras en relieve
    placa = pieza("placa_nombre")
    x_placa, z_placa = BASE_W / 2 - 60, BASE_H / 2 - 15
    relieves = [
        colocar(extruir(placa.corte, RELIEVE), X, Z, Y, (x_placa, -RELIEVE, z_placa)),
        colocar(extruir(placa.relleno, RELIEVE), X, Z, Y, (x_placa, -2 * RELIEVE, z_placa)),
    ]
    for linea in pieza("base_tapa").lineas:  # cuadros del camino (coordenadas de la tapa)
        xs, ys = zip(*linea)
        piedra = box(min(xs), min(ys), max(xs), max(ys))
        relieves.append(colocar(extruir(piedra, RELIEVE), X, Y, Z, (0, 0, BASE_H)))

    casa = unir([base, cuarto] + relieves)
    casa = trimesh.boolean.difference([casa] + huecos, engine="manifold")
    casa.apply_scale(ESCALA_MINI)
    return casa


# ======================= VISTAS PREVIAS =======================
def vista(malla, ruta, titulo):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    fig = plt.figure(figsize=(7, 6))
    ax = fig.add_subplot(111, projection="3d")
    # Triángulos chicos: matplotlib ordena por cara y los grandes se dibujan mal.
    v, f = trimesh.remesh.subdivide_to_size(
        malla.vertices, malla.faces, max_edge=malla.extents.max() / 45
    )
    dibujo = trimesh.Trimesh(v, f, process=False)
    tri = dibujo.vertices[dibujo.faces]
    luz = np.array([0.4, -0.7, 0.6])
    luz /= np.linalg.norm(luz)
    brillo = 0.35 + 0.65 * np.clip(dibujo.face_normals @ luz, 0, 1)
    colores = np.outer(brillo, [0.80, 0.62, 0.42])  # tono MDF
    ax.add_collection3d(Poly3DCollection(tri, facecolors=colores, edgecolor="none"))
    lo, hi = malla.bounds
    centro, r = (lo + hi) / 2, (hi - lo).max() / 2
    ax.set_xlim(centro[0] - r, centro[0] + r)
    ax.set_ylim(centro[1] - r, centro[1] + r)
    ax.set_zlim(centro[2] - r, centro[2] + r)
    ax.view_init(elev=18, azim=-72)
    ax.set_axis_off()
    w, d, h = hi - lo
    ax.set_title(f"{titulo}\n{w:.0f} × {d:.0f} × {h:.0f} mm")
    fig.savefig(ruta, dpi=110, bbox_inches="tight")
    plt.close(fig)


def guardar(malla, ruta):
    malla.export(ruta)
    w, d, h = malla.extents
    estado = "ok" if malla.is_watertight else "OJO: no es cerrada"
    print(f"  {os.path.relpath(ruta, AQUI)}: {w:.0f} × {d:.0f} × {h:.0f} mm ({estado})")


if __name__ == "__main__":
    os.makedirs(os.path.join(SALIDA, "piezas_1a1"), exist_ok=True)

    print("Piezas sueltas (placas de 3 mm, tamaño real):")
    for p in g.piezas:
        q = p.movida(0, 0)
        guardar(extruir(q.corte, T), os.path.join(SALIDA, "piezas_1a1", f"{p.nombre}.stl"))

    print("Casa armada (tamaño real):")
    armada = casa_armada()
    guardar(armada, os.path.join(SALIDA, "casa_armada_1a1.stl"))
    vista(armada, os.path.join(SALIDA, "vista_casa_armada.png"), "Casa armada (MDF 3 mm, tamaño real)")

    print(f"Maqueta para imprimir (escala {ESCALA_MINI:g}):")
    mini = casa_miniatura()
    guardar(mini, os.path.join(SALIDA, "casa_miniatura.stl"))
    vista(mini, os.path.join(SALIDA, "vista_casa_miniatura.png"), f"Maqueta sólida escala {ESCALA_MINI:g}")
