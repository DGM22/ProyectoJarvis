"""
Cajas imprimibles para la electrónica de Jarvis.

Genera en ./salida_3d/:
  bocina_cuerpo.stl   Caja cerrada para la bocina de 40 mm (la rejilla va contra la cama).
  bocina_tapa.stl     Tapa de abajo a presión, con dos hoyos para los cables (+ y −).
  circuito_caja.stl   Caja para la placa perforada (ESP32, mic, amplificador, botón).
  circuito_tapa.stl   Tapa con huecos para cámara, micrófono y botón; va con 4 tornillos M3.
  vista_*.png         Vistas previas.

TODAS LAS MEDIDAS SON PARÁMETROS (abajo). Mide tu placa y tu bocina con vernier,
cambia los números y vuelve a correr:
    python3 cajas_3d.py
Sin soportes: todo se imprime con la cara grande sobre la cama.
"""
import os

import numpy as np
import trimesh

AQUI = os.path.dirname(os.path.abspath(__file__))
SALIDA = os.path.join(AQUI, "salida_3d")

HOLGURA = 0.4   # juego entre piezas que embonan (0.3–0.5 según la impresora)

# ======================= BOCINA =======================
# Hongzer 3 W 4 Ω de 4 cm (Amazon B0857G818P): "Diámetro máximo 4 cm, diámetro de
# la parte del imán 2.2 cm, espesor 2 cm". Confírmalo con vernier antes de imprimir.
BOCINA_D = 40.0          # diámetro exterior de la bocina (aro)
BOCINA_FONDO = 20.0      # espesor de la bocina con todo e imán
CONO_D = 32.0            # zona de la rejilla (lo que se ve del cono)
BOCINA_PARED = 2.4
BOCINA_FRENTE = 2.0      # grosor de la rejilla
BOCINA_AIRE = 16.0       # espacio extra detrás del imán: más aire = más graves
BOCINA_HOYO_REJILLA = 2.6
CABLE_D = 3.0            # cada uno de los dos hoyos para los cables
CABLE_SEPARACION = 14.0  # distancia entre los dos hoyos
TAPA_LABIO = 4.0         # cuánto entra la tapa en el cuerpo

# ======================= CIRCUITO =======================
# EJEMPLO: mide tu placa perforada y la altura de lo más alto (ESP32 con headers).
PCB_ANCHO = 70.0         # X
PCB_LARGO = 90.0         # Y
PCB_GROSOR = 1.6
DEBAJO_PCB = 5.0         # altura de los pilares (espacio para las soldaduras de abajo)
ALTURA_COMPONENTES = 24.0  # de la cara de arriba de la placa a lo más alto
PARED = 2.0
PISO = 2.0
TAPA = 2.0
JUEGO_PCB = 1.0          # aire alrededor de la placa
# Huecos de la tapa, medidos desde la esquina inferior izquierda de la PLACA (vista de arriba).
CAMARA = (52.0, 70.0, 10.0)    # x, y, diámetro (lente de la cámara)
MICROFONO = (15.0, 75.0, 3.0)  # x, y, diámetro (frente al agujero del INMP441)
BOTON = (15.0, 20.0, 13.0)     # x, y, lado del cuadro (botón verde)
# Huecos en las paredes: (pared, posición a lo largo, altura sobre la placa, ancho, alto)
# pared: "frente" (y=0), "atras", "izq" (x=0), "der".
HUECOS_PARED = [
    ("atras", 52.0, -1.0, 13.0, 8.0),   # USB-C del ESP32 (z negativo: el conector va al ras de la placa)
    ("der", 20.0, 2.0, 10.0, 6.0),      # cables de la bocina y del servo
]
TORNILLO_D = 2.6         # piloto para tornillo M3 autorroscante
TORNILLO_LIBRE = 3.4     # paso del tornillo en la tapa


def cilindro(d, h, z0=0.0, xy=(0.0, 0.0), lados=96):
    c = trimesh.creation.cylinder(radius=d / 2, height=h, sections=lados)
    c.apply_translation((xy[0], xy[1], z0 + h / 2))
    return c


def caja(dx, dy, dz, x0=0.0, y0=0.0, z0=0.0):
    b = trimesh.creation.box(extents=(dx, dy, dz))
    b.apply_translation((x0 + dx / 2, y0 + dy / 2, z0 + dz / 2))
    return b


def restar(a, *bs):
    return trimesh.boolean.difference([a, *bs], engine="manifold")


def unir(*ms):
    return trimesh.boolean.union(list(ms), engine="manifold")


# ---------------------------------------------------------------------------
def bocina():
    interior_d = BOCINA_D + 2 * HOLGURA
    exterior_d = interior_d + 2 * BOCINA_PARED
    alto = BOCINA_FRENTE + BOCINA_FONDO + BOCINA_AIRE + TAPA_LABIO

    cuerpo = restar(
        cilindro(exterior_d, alto),
        cilindro(interior_d, alto, z0=BOCINA_FRENTE),
    )
    # Rejilla hexagonal dentro del círculo del cono
    paso = BOCINA_HOYO_REJILLA + 1.4
    hoyos = []
    r = CONO_D / 2 - BOCINA_HOYO_REJILLA / 2
    for fila in range(-12, 13):
        y = fila * paso * np.sqrt(3) / 2
        desfase = (fila % 2) * paso / 2
        for col in range(-12, 13):
            x = col * paso + desfase
            if np.hypot(x, y) <= r:
                hoyos.append(cilindro(BOCINA_HOYO_REJILLA, BOCINA_FRENTE + 2, z0=-1, xy=(x, y), lados=20))
    cuerpo = restar(cuerpo, *hoyos)

    # Tapa: disco + labio que entra en el cuerpo, con dos hoyos para los cables
    labio_d = interior_d - HOLGURA
    tapa = unir(
        cilindro(exterior_d, 2.0),
        restar(cilindro(labio_d, TAPA_LABIO + 2.0), cilindro(labio_d - 4.0, TAPA_LABIO + 3.0, z0=1.9)),
    )
    tapa = restar(
        tapa,
        *(cilindro(CABLE_D, 20, z0=-5, xy=(lado * CABLE_SEPARACION / 2, 0), lados=24) for lado in (-1, 1)),
    )
    return cuerpo, tapa


# ---------------------------------------------------------------------------
def circuito():
    in_x = PCB_ANCHO + 2 * JUEGO_PCB
    in_y = PCB_LARGO + 2 * JUEGO_PCB
    in_z = DEBAJO_PCB + PCB_GROSOR + ALTURA_COMPONENTES + 2.0
    ex_x, ex_y = in_x + 2 * PARED, in_y + 2 * PARED
    alto = PISO + in_z
    # Origen de la placa (esquina inferior izquierda) dentro de la caja
    px, py = PARED + JUEGO_PCB, PARED + JUEGO_PCB
    z_placa = PISO + DEBAJO_PCB + PCB_GROSOR   # cara de arriba de la placa

    cuerpo = restar(caja(ex_x, ex_y, alto), caja(in_x, in_y, in_z + 1, PARED, PARED, PISO))

    # Postes de las esquinas para los tornillos de la tapa (con piloto)
    poste = 7.0
    esquinas = [
        (PARED, PARED),
        (ex_x - PARED - poste, PARED),
        (PARED, ex_y - PARED - poste),
        (ex_x - PARED - poste, ex_y - PARED - poste),
    ]
    postes = [caja(poste, poste, in_z, x, y, PISO) for x, y in esquinas]
    # Pilares donde descansa la placa (4 puntos, fuera de las esquinas de los postes)
    pilares = [
        caja(4, 4, DEBAJO_PCB, px + dx, py + dy, PISO)
        for dx, dy in ((6, 6), (PCB_ANCHO - 10, 6), (6, PCB_LARGO - 10), (PCB_ANCHO - 10, PCB_LARGO - 10))
    ]
    cuerpo = unir(cuerpo, *postes, *pilares)
    pilotos = [
        cilindro(TORNILLO_D, 12, z0=alto - 10, xy=(x + poste / 2, y + poste / 2)) for x, y in esquinas
    ]
    cuerpo = restar(cuerpo, *pilotos)

    # Huecos en las paredes
    cortes = []
    for pared, pos, z_sobre_placa, ancho, alto_hueco in HUECOS_PARED:
        z0 = z_placa + z_sobre_placa
        if pared in ("frente", "atras"):
            y0 = -1 if pared == "frente" else ex_y - PARED - 1
            cortes.append(caja(ancho, PARED + 2, alto_hueco, px + pos - ancho / 2, y0, z0))
        else:
            x0 = -1 if pared == "izq" else ex_x - PARED - 1
            cortes.append(caja(PARED + 2, ancho, alto_hueco, x0, py + pos - ancho / 2, z0))
    if cortes:
        cuerpo = restar(cuerpo, *cortes)

    # Tapa plana con huecos (se imprime con la cara de afuera sobre la cama)
    tapa = caja(ex_x, ex_y, TAPA)
    huecos = [cilindro(TORNILLO_LIBRE, TAPA + 2, z0=-1, xy=(x + poste / 2, y + poste / 2)) for x, y in esquinas]
    for x, y, d in (CAMARA, MICROFONO):
        huecos.append(cilindro(d, TAPA + 2, z0=-1, xy=(px + x, py + y)))
    bx, by, lado = BOTON
    huecos.append(caja(lado, lado, TAPA + 2, px + bx - lado / 2, py + by - lado / 2, -1))
    tapa = restar(tapa, *huecos)
    return cuerpo, tapa


# ---------------------------------------------------------------------------
def vista(mallas, ruta, titulo):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection

    fig = plt.figure(figsize=(9, 4.5))
    for i, (malla, nombre) in enumerate(mallas, 1):
        ax = fig.add_subplot(1, len(mallas), i, projection="3d")
        v, f = trimesh.remesh.subdivide_to_size(malla.vertices, malla.faces, max_edge=malla.extents.max() / 40)
        dibujo = trimesh.Trimesh(v, f, process=False)
        luz = np.array([0.3, -0.6, 0.75])
        luz /= np.linalg.norm(luz)
        brillo = 0.3 + 0.7 * np.clip(dibujo.face_normals @ luz, 0, 1)
        ax.add_collection3d(
            Poly3DCollection(dibujo.vertices[dibujo.faces], facecolors=np.outer(brillo, [0.35, 0.55, 0.85]))
        )
        lo, hi = malla.bounds
        c, r = (lo + hi) / 2, (hi - lo).max() / 2
        ax.set_xlim(c[0] - r, c[0] + r)
        ax.set_ylim(c[1] - r, c[1] + r)
        ax.set_zlim(c[2] - r, c[2] + r)
        ax.view_init(elev=35, azim=-55)
        ax.set_axis_off()
        w, d, h = malla.extents
        ax.set_title(f"{nombre}\n{w:.0f} × {d:.0f} × {h:.0f} mm", fontsize=10)
    fig.suptitle(titulo)
    fig.savefig(ruta, dpi=110, bbox_inches="tight")
    plt.close(fig)


def guardar(malla, nombre):
    ruta = os.path.join(SALIDA, nombre)
    malla.export(ruta)
    w, d, h = malla.extents
    print(f"  {nombre}: {w:.1f} × {d:.1f} × {h:.1f} mm ({'ok' if malla.is_watertight else 'OJO: abierta'})")


if __name__ == "__main__":
    os.makedirs(SALIDA, exist_ok=True)
    cuerpo, tapa = bocina()
    guardar(cuerpo, "bocina_cuerpo.stl")
    guardar(tapa, "bocina_tapa.stl")
    vista([(cuerpo, "Cuerpo (rejilla abajo)"), (tapa, "Tapa (2 hoyos de cables)")],
          os.path.join(SALIDA, "vista_bocina.png"), "Caja de la bocina")

    caja_c, tapa_c = circuito()
    guardar(caja_c, "circuito_caja.stl")
    guardar(tapa_c, "circuito_tapa.stl")
    vista([(caja_c, "Caja"), (tapa_c, "Tapa")],
          os.path.join(SALIDA, "vista_circuito.png"), "Caja del circuito (medidas de EJEMPLO)")
