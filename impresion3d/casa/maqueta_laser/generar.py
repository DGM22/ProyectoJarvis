"""
Jarvis Home (IOTEAM) – generador de piezas para corte láser.

Todo en milímetros. Cambia los PARÁMETROS de abajo y vuelve a correr:
    python3 generar.py
Salida en ./salida/: piezas sueltas (SVG + DXF), hojas acomodadas para la
cama de la cortadora, y una vista previa con nombres (PNG).

Colores (convención típica de Epilog/Trotec; confirmen con el taller):
    ROJO  línea fina  -> CORTE
    AZUL  línea fina  -> GRABADO DE LÍNEA (vector, poca potencia)
    NEGRO relleno     -> GRABADO RELLENO (raster: textos)
"""
import math
import os

import ezdxf
from matplotlib.font_manager import FontProperties
from matplotlib.textpath import TextPath
from shapely import affinity
from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

# ======================= PARÁMETROS =======================
T = 3.0            # grosor REAL del MDF (mídanlo con vernier: 2.7–3.2 es normal)
KERF = 0.0         # compensación de kerf (0.1–0.2 si quieren uniones a presión)
DEDO = 15.0        # ancho aproximado de cada dedo de las uniones
CAMA = (600.0, 300.0)   # área útil de la cama de corte (ancho, alto)
SEP = 5.0          # separación entre piezas en la hoja

BASE_W, BASE_D, BASE_H = 400.0, 300.0, 50.0   # caja de electrónica
MARGEN_CUARTO = 8.0                           # el cuarto se mete 8 mm del borde
FACHADA_Y = 150.0                             # la fachada queda a 15 cm del frente
FACHADA_H = 250.0                             # alto visible de la fachada

CUARTO_W = BASE_W - 2 * MARGEN_CUARTO               # 384
CUARTO_D = BASE_D - MARGEN_CUARTO - FACHADA_Y       # 142 (incluye grosor de la fachada)

PUERTA = dict(x0=122.0, x1=197.0, alto=175.0)       # hueco de la puerta en la fachada
HOLGURA_PUERTA = 0.5
VENTANA = dict(x0=15.0, x1=95.0, z0=80.0, z1=160.0)

# ======================= GEOMETRÍA BASE =======================
CUT, SCORE, FILL = "corte", "grabado_linea", "grabado_relleno"


def n_dedos(L):
    n = max(3, int(round(L / DEDO)))
    return n if n % 2 == 1 else n + 1


def panel_dedos(W, H, bordes, t=T):
    """Rectángulo W×H (medidas exteriores) con uniones de dedos.
    bordes = [abajo, derecha, arriba, izquierda], cada uno:
      'M' macho (dedo afuera en las puntas), 'F' hembra (hueco en las puntas), 'E' liso.
    Las piezas que se unen tienen bordes del mismo largo y tipos M/F opuestos."""
    P = [(0, 0), (W, 0), (W, H), (0, H)]
    lados = []
    for i in range(4):
        a, b = P[i], P[(i + 1) % 4]
        L = math.dist(a, b)
        d = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
        n = (-d[1], d[0])  # normal hacia adentro (recorrido antihorario)
        tipo = bordes[i]
        k = 1 if tipo == "E" else n_dedos(L)
        if tipo == "E":
            s = [0]
        elif tipo == "M":
            s = [0 if j % 2 == 0 else 1 for j in range(k)]
        else:
            s = [1 if j % 2 == 0 else 0 for j in range(k)]
        lados.append((a, d, n, L, s))

    pts = []
    for i, (a, d, n, L, s) in enumerate(lados):
        _, _, n_prev, _, s_prev = lados[i - 1]
        esquina = (a[0] + n_prev[0] * t * s_prev[-1] + n[0] * t * s[0],
                   a[1] + n_prev[1] * t * s_prev[-1] + n[1] * t * s[0])
        pts.append(esquina)
        k = len(s)
        for j in range(1, k):
            pos = L * j / k
            for st in (s[j - 1], s[j]):
                pts.append((a[0] + d[0] * pos + n[0] * t * st,
                            a[1] + d[1] * pos + n[1] * t * st))
    return Polygon(pts).buffer(0)


def rect(x0, y0, x1, y1):
    return box(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))


def circ(x, y, d):
    return Point(x, y).buffer(d / 2, quad_segs=16)


def texto(s, x, y, alto, peso="bold"):
    """Texto convertido a contornos (para que no dependa de fuentes)."""
    tp = TextPath((0, 0), s, size=alto, prop=FontProperties(family="DejaVu Sans", weight=peso))
    polys = [Polygon(p) for p in tp.to_polygons() if len(p) >= 3]
    # par/impar: los huecos de letras (o, a, e…) se restan
    geo = None
    for p in polys:
        geo = p if geo is None else geo.symmetric_difference(p)
    bx = geo.bounds
    return affinity.translate(geo, x - (bx[0] + bx[2]) / 2, y - (bx[1] + bx[3]) / 2)


class Pieza:
    def __init__(self, nombre, material, contorno, huecos=(), lineas=(), relleno=None, nota=""):
        self.nombre, self.material, self.nota = nombre, material, nota
        g = contorno
        for h in huecos:
            g = g.difference(h)
        if KERF:
            g = g.buffer(KERF / 2, join_style="mitre")
        self.corte = g
        self.lineas = list(lineas)        # listas de puntos (polilíneas) a grabar
        self.relleno = relleno            # geometría rellena a grabar (texto)

    @property
    def caja(self):
        return self.corte.bounds

    def movida(self, dx, dy, rot=False):
        """Copia rotada 90° (opcional) y movida; deja la esquina inferior izq. en (dx, dy)."""
        def tr(g):
            if rot:
                g = affinity.rotate(g, 90, origin=(0, 0))
            return g

        geos = [tr(self.corte)]
        b = geos[0].bounds
        ox, oy = dx - b[0], dy - b[1]
        corte = affinity.translate(geos[0], ox, oy)
        lineas = []
        for l in self.lineas:
            from shapely.geometry import LineString
            ls = tr(LineString(l))
            lineas.append(list(affinity.translate(ls, ox, oy).coords))
        rel = affinity.translate(tr(self.relleno), ox, oy) if self.relleno is not None else None
        p = Pieza.__new__(Pieza)
        p.nombre, p.material, p.nota = self.nombre, self.material, self.nota
        p.corte, p.lineas, p.relleno = corte, lineas, rel
        return p


def cuadro(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


# ======================= PIEZAS =======================
piezas = []

# --- Tapa de la base (vista desde arriba; y = distancia desde el frente) ---
tapa_huecos = []
FAC_TABS = [(20, 50), (70, 100), (215, 245), (270, 300), (330, 360)]   # en x local de la fachada
LAT_TABS = [(20, 50), (85, 115)]                                      # desde la parte trasera del muro
for a, b in FAC_TABS:
    tapa_huecos.append(rect(a + MARGEN_CUARTO, FACHADA_Y, b + MARGEN_CUARTO, FACHADA_Y + T))
y_atras = BASE_D - MARGEN_CUARTO
for a, b in LAT_TABS:
    for x0 in (MARGEN_CUARTO, BASE_W - MARGEN_CUARTO - T):
        tapa_huecos.append(rect(x0, y_atras - b, x0 + T, y_atras - a))
# camino de piedras grabado frente a la puerta
px0, px1 = PUERTA["x0"] + MARGEN_CUARTO + 7, PUERTA["x1"] + MARGEN_CUARTO - 7
camino = [cuadro(px0, y, px1, y + 20) for y in (12, 40, 68, 96, 124)]
piezas.append(Pieza("base_tapa", "MDF", panel_dedos(BASE_W, BASE_D, "FFEF"),
                    tapa_huecos, camino, nota="Piso del porche; ranuras para fachada y muros"))

# La parte trasera de la caja queda ABIERTA (sin pared): ese borde va liso en tapa, fondo y lados.
piezas.append(Pieza("base_fondo", "MDF", panel_dedos(BASE_W, BASE_D, "FFEF"),
                    nota="Fondo de la caja de electrónica"))
piezas.append(Pieza("base_frente", "MDF", panel_dedos(BASE_W, BASE_H, "MMMM"),
                    nota="Pared frontal de la caja"))
piezas.append(Pieza("base_lado_A", "MDF", panel_dedos(BASE_D, BASE_H, "MFME"),
                    nota="Pared lateral de la caja (borde liso = atrás)"))
piezas.append(Pieza("base_lado_B", "MDF", panel_dedos(BASE_D, BASE_H, "MFME"),
                    nota="Pared lateral de la caja (borde liso = atrás)"))

# --- Fachada (x desde su orilla izq., z = 0 en la superficie de la base) ---
fachada = panel_dedos(CUARTO_W, FACHADA_H, "EMMM")
fachada = unary_union([fachada] + [rect(a, -T, b, 0) for a, b in FAC_TABS])
fach_huecos = [
    rect(PUERTA["x0"], -T - 1, PUERTA["x1"], PUERTA["alto"]),                  # puerta
    rect(VENTANA["x0"], VENTANA["z0"], VENTANA["x1"], VENTANA["z1"]),           # ventana
]
piezas.append(Pieza("fachada", "MDF", fachada, fach_huecos, nota="Puerta y ventana"))

# --- Muros laterales del cuarto (x desde atrás; z = 0 en la superficie) ---
muro = unary_union([panel_dedos(CUARTO_D, FACHADA_H, "EFME")] + [rect(a, -T, b, 0) for a, b in LAT_TABS])
piezas.append(Pieza("cuarto_lado_A", "MDF", muro, nota="Muro lateral del cuarto"))
piezas.append(Pieza("cuarto_lado_B", "MDF", muro, nota="Muro lateral del cuarto"))

# --- Techo (y desde atrás) ---
piezas.append(Pieza("techo", "MDF", panel_dedos(CUARTO_W, CUARTO_D, "EFFF"),
                    nota="Techo del cuarto"))

# --- Puerta ---
pw, ph = PUERTA["x1"] - PUERTA["x0"] - HOLGURA_PUERTA, PUERTA["alto"] - HOLGURA_PUERTA
tableros = [cuadro(9, 14, pw - 9, 74), cuadro(9, 88, pw - 9, ph - 12)]
manija = list(Point(pw - 9, 81).buffer(3, quad_segs=8).exterior.coords)
piezas.append(Pieza("puerta", "MDF", rect(0, 0, pw, ph), lineas=tableros + [manija],
                    nota="Tableros grabados; la mueve el servo (A4)"))

# --- Placa con el nombre ---
placa = rect(0, 0, 120, 30)
letrero = unary_union([texto("JARVIS HOME", 60, 19, 10), texto("IOTEAM", 60, 7.5, 5, "normal")])
piezas.append(Pieza("placa_nombre", "MDF", placa, relleno=letrero,
                    lineas=[cuadro(2.5, 2.5, 117.5, 27.5)], nota="Se pega al frente de la base"))


# ======================= ACOMODO EN HOJAS =======================
def acomodar(lista, ancho, alto):
    """Acomodo sencillo por estantes; rota piezas que no caben."""
    hojas, actual = [], []
    x = y = fila = 0.0
    for p in sorted(lista, key=lambda q: -(q.caja[3] - q.caja[1]) * (q.caja[2] - q.caja[0])):
        w, h = p.caja[2] - p.caja[0], p.caja[3] - p.caja[1]
        rot = False
        if w > ancho or h > alto:
            w, h, rot = h, w, True
        if x + w > ancho:
            x, y, fila = 0.0, y + fila + SEP, 0.0
        if y + h > alto:
            hojas.append(actual)
            actual, x, y, fila = [], 0.0, 0.0, 0.0
        actual.append(p.movida(x, y, rot))
        x += w + SEP
        fila = max(fila, h)
    if actual:
        hojas.append(actual)
    return hojas


def acomodar_mejor(lista, ancho, alto):
    """Acomodo 'abajo-izquierda': cada pieza (de mayor a menor) va en la primera hoja
    y posición libre donde quepa, probando también girada 90°."""
    hojas = []  # cada hoja: lista de (rect ocupado, pieza colocada)
    orden = sorted(lista, key=lambda q: -(q.caja[3] - q.caja[1]) * (q.caja[2] - q.caja[0]))
    for p in orden:
        colocada = False
        for hoja in hojas + [[]]:
            cands = [(0.0, 0.0)]
            for r, _ in hoja:
                cands += [(r.bounds[2] + SEP, r.bounds[1]), (r.bounds[0], r.bounds[3] + SEP),
                          (r.bounds[2] + SEP, 0.0), (0.0, r.bounds[3] + SEP)]
            cands.sort(key=lambda c: (c[1], c[0]))
            for (cx, cy) in cands:
                for rot in (False, True):
                    q = p.movida(cx, cy, rot)
                    b = q.caja
                    if b[2] > ancho + 1e-6 or b[3] > alto + 1e-6:
                        continue
                    caja = box(*b)
                    if any(caja.buffer(SEP / 2 - 0.01).intersects(r) for r, _ in hoja):
                        continue
                    hoja.append((caja, q))
                    if not any(h is hoja for h in hojas):
                        hojas.append(hoja)
                    colocada = True
                    break
                if colocada:
                    break
            if colocada:
                break
        if not colocada:
            raise SystemExit(f"La pieza {p.nombre} no cabe en la cama de {ancho}×{alto} mm")
    return [[q for _, q in h] for h in hojas]


# ======================= EXPORTAR =======================
def anillos(g):
    geoms = getattr(g, "geoms", [g])
    for p in geoms:
        yield list(p.exterior.coords)
        for i in p.interiors:
            yield list(i.coords)


def svg(piezas_, ancho, alto, ruta):
    def d(coords):
        return "M" + " L".join(f"{x:.3f},{alto - y:.3f}" for x, y in coords) + " Z"

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{ancho:.2f}mm" height="{alto:.2f}mm" '
           f'viewBox="0 0 {ancho:.3f} {alto:.3f}">']
    # orden: primero grabados, después cortes (los huecos internos van antes que el contorno)
    for p in piezas_:
        if p.relleno is not None:
            dd = " ".join(d(r) for r in anillos(p.relleno))
            out.append(f'<path d="{dd}" fill="#000000" fill-rule="evenodd" stroke="none"/>')
        for l in p.lineas:
            pts = " ".join(f"{x:.3f},{alto - y:.3f}" for x, y in l)
            out.append(f'<polyline points="{pts}" fill="none" stroke="#0000FF" stroke-width="0.025"/>')
    for p in piezas_:
        rs = list(anillos(p.corte))
        for r in rs[1:] + rs[:1]:
            out.append(f'<path d="{d(r)}" fill="none" stroke="#FF0000" stroke-width="0.025"/>')
    out.append("</svg>")
    with open(ruta, "w") as f:
        f.write("\n".join(out))


def dxf(piezas_, ruta):
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.MM
    doc.layers.add("CORTE", color=1)
    doc.layers.add("GRABADO_LINEA", color=5)
    doc.layers.add("GRABADO_RELLENO", color=7)
    msp = doc.modelspace()
    for p in piezas_:
        for r in anillos(p.corte):
            msp.add_lwpolyline(r, close=True, dxfattribs={"layer": "CORTE"})
        for l in p.lineas:
            msp.add_lwpolyline(l, dxfattribs={"layer": "GRABADO_LINEA"})
        if p.relleno is not None:
            for r in anillos(p.relleno):
                msp.add_lwpolyline(r, close=True, dxfattribs={"layer": "GRABADO_RELLENO"})
    doc.saveas(ruta)


if __name__ == "__main__":
    base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "salida")
    os.makedirs(os.path.join(base, "piezas"), exist_ok=True)
    os.makedirs(os.path.join(base, "hojas"), exist_ok=True)

    for p in piezas:
        q = p.movida(0, 0)
        w, h = q.caja[2], q.caja[3]
        svg([q], w, h, os.path.join(base, "piezas", f"{p.nombre}.svg"))
        dxf([q], os.path.join(base, "piezas", f"{p.nombre}.dxf"))

    resumen = []
    for mat in ("MDF",):
        grupo = [p for p in piezas if p.material == mat]
        hojas = acomodar_mejor(grupo, *CAMA)
        for i, hoja in enumerate(hojas, 1):
            nom = f"{mat}_hoja{i}"
            svg(hoja, CAMA[0], CAMA[1], os.path.join(base, "hojas", f"{nom}.svg"))
            dxf(hoja, os.path.join(base, "hojas", f"{nom}.dxf"))
            resumen.append((nom, hoja))

    import pickle
    with open(os.path.join(base, "_hojas.pkl"), "wb") as f:
        pickle.dump([(n, [(p.nombre, p.corte, p.lineas, p.relleno) for p in h]) for n, h in resumen], f)
    for n, h in resumen:
        print(n, "->", ", ".join(p.nombre for p in h))
