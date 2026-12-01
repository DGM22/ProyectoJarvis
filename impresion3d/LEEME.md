# Impresión 3D de Jarvis

| Carpeta | Qué hay | Archivo para imprimir |
|---|---|---|
| `casa/` | La casa del corte láser pasada a 3D | `salida_3d/casa_miniatura.stl` (200 × 151 × 150 mm, una pieza, sin soportes) |
| `entrada/` | Solo la entrada (puerta de la casa + panel del timbre + servo SG90) para probar el timbre | `salida_3d/entrada_muro.stl`, `entrada_puerta.stl`, `entrada_base.stl` (cama de 220 mm o más), o las 3 ya acomodadas en `entrada_cama_k2plus.stl` (263 × 330 mm). No imprimas `entrada_armada.stl`: es una sola pieza con la puerta pegada |
| `cajas/` | Caja de la bocina de 40 mm y caja del circuito | `salida_3d/bocina_cuerpo.stl`, `bocina_tapa.stl`, `circuito_caja.stl`, `circuito_tapa.stl` |

`casa/salida_3d/casa_armada_1a1.stl` es la casa armada a tamaño real con las piezas de MDF: sirve para verla, no para imprimirla (mide 40 cm).

## Programas

- **Slicer** (convierte el STL en instrucciones para tu impresora): usa el de tu marca. Bambu Lab → Bambu Studio; Prusa → PrusaSlicer; Creality → Creality Print o Cura; cualquier otra → OrcaSlicer o Cura.
- **Diseño**: Tinkercad (gratis, en el navegador) para empezar o retocar un STL; Fusion (licencia personal gratis) para cajas a medida con medidas exactas.
- Estos modelos se generan con Python: cambias un número arriba del script y lo vuelves a correr.

```bash
pip install shapely ezdxf matplotlib trimesh manifold3d
python3 casa/casa_3d.py
python3 cajas/cajas_3d.py
```

## Abrirlos en Tinkercad (para verlos o retocarlos)

1. Entra a tinkercad.com con tu cuenta gratis → **Crear** → **Diseño 3D**.
2. Arriba a la derecha, **Importar** → elige el `.stl` (pesan menos de 1 MB; el límite es 25 MB). Deja las unidades en **milímetros**.
3. Cada archivo entra como una sola pieza. Para agregar un hueco, arrastra una forma de **Agujero** encima, colócala y agrupa con **Ctrl+G**.
4. **Exportar** → `.STL` para llevarlo al slicer.

## Pasos para imprimir

1. Abre el `.stl` en el slicer y elige tu impresora y PLA.
2. Acomódalo con la cara grande sobre la cama: la casa parada sobre su base; la bocina con la rejilla abajo; las tapas planas.
3. Ajustes de inicio: capa 0.2 mm, 3 paredes, relleno 15 %, sin soportes. Para la casa, "brim" de 5 mm si se despega de las esquinas.
4. Rebana (Slice), revisa el tiempo y manda a imprimir (USB, microSD o WiFi según tu impresora).

## En la Creality K2 Plus (la impresora del equipo)

Cama de 350 × 350 × 350 mm: caben las 3 piezas de la entrada juntas, la casa en miniatura y las cajas. La casa armada a tamaño real (400 mm) no cabe.

1. Instala **Creality Print** (gratis, creality.com → Download). Al abrirlo elige la impresora **K2 Plus** con boquilla **0.4**.
2. Conecta la impresora al WiFi (en su pantalla: Ajustes → Red). En Creality Print, pestaña **Dispositivo** → **+**, y agrégala: aparece sola si la Mac está en la misma red, o por la IP que sale en la pantalla.
3. Pestaña **Preparar** → arrastra los `.stl` (puedes meter `entrada_muro`, `entrada_puerta` y `entrada_base` a la vez) → **Acomodar** (tecla A).
4. Filamento: si usas el CFS, toca **Sincronizar** para que lea el material cargado; si no, elige PLA (Hyper PLA o genérico).
5. Perfil: **0.20 mm Standard**, 3 paredes, relleno 15 %, **soportes apagados**.
6. **Laminar** → revisa la vista previa → **Imprimir** → elige tu K2 Plus, deja la nivelación automática prendida → **Enviar**.
7. Con PLA, entreabre la tapa de vidrio de arriba para que el interior no se caliente de más.

Sin WiFi: en el paso 6 usa **Exportar G-code**, cópialo a una USB y en la impresora elige Imprimir → USB.

## Antes de imprimir las cajas: mide

- **Bocina**: diámetro del aro (`BOCINA_D`) y profundidad con imán (`BOCINA_FONDO`). Pégala por dentro contra la rejilla con silicón caliente; la tapa entra a presión.
- **Circuito**: las medidas de `cajas_3d.py` son de EJEMPLO. Mide el ancho y el largo de la placa perforada, la altura de lo más alto y dónde quedan la cámara, el micrófono, el botón y el USB-C. Después vuelve a correr el script.
- Si las piezas que embonan quedan muy justas o muy flojas, cambia `HOLGURA` (0.3–0.5).
