"""
Servicio local de reconocimiento facial (OpenCV YuNet + SFace).

Recibe dos imágenes (referencia y foto de la puerta) por HTTP, detecta las
caras con YuNet, saca su vector con SFace y devuelve la similitud coseno
como 0–100, con la misma forma que usaba Rekognition `CompareFaces`.

`POST /analyze` recibe varias referencias y una ráfaga de frames de la
puerta y devuelve, por frame, cuántas caras hay, su tamaño, su giro (yaw,
para la prueba de vida) y su similitud contra cada referencia. Las
decisiones (umbral, vida, bloqueo) las toma el backend.

Los vectores se guardan en memoria por hash de la imagen: cada foto se
procesa una sola vez.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import time
from collections import OrderedDict
from dataclasses import dataclass

import cv2
import numpy as np
from aiohttp import web

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(message)s",
)
logger = logging.getLogger("faceid")

HOST = os.getenv("FACEID_HOST", "0.0.0.0")
PORT = int(os.getenv("FACEID_PORT", "8766"))
TOKEN = os.getenv("FACEID_TOKEN", "")
MODELS_DIR = os.getenv("FACEID_MODELS_DIR", "/models")
DETECT_SCORE = float(os.getenv("FACEID_DETECT_SCORE", "0.8"))
# Las fotos grandes se reducen antes de detectar: YuNet no gana nada con 4000 px.
MAX_SIDE = int(os.getenv("FACEID_MAX_SIDE", "1280"))
# Caras de la foto de la puerta que se comparan (Rekognition compara todas).
MAX_FACES = 5
MAX_UPLOAD_BYTES = 6 * 1024 * 1024
CACHE_SIZE = 128

DETECTOR_PATH = os.path.join(MODELS_DIR, "face_detection_yunet_2023mar.onnx")
RECOGNIZER_PATH = os.path.join(MODELS_DIR, "face_recognition_sface_2021dec.onnx")


@dataclass
class FaceSet:
    """Caras de una imagen, de la más grande a la más chica (vacío si no hay)."""

    features: list[np.ndarray]
    # Ancho de cada cara en pixeles de la imagen original.
    widths: list[float]
    # Giro horizontal: desplazamiento de la nariz respecto al centro de los
    # ojos, en distancias entre ojos. ~0 de frente; crece al voltear la cabeza.
    yaws: list[float]


def estimate_yaw(detection: np.ndarray) -> float:
    """YuNet: [x, y, w, h, ojo_der(x,y), ojo_izq(x,y), nariz(x,y), boca…, score]."""
    eye_a_x, eye_b_x, nose_x = detection[4], detection[6], detection[8]
    eye_distance = abs(eye_b_x - eye_a_x)
    if eye_distance < 1:
        return 0.0
    return float((nose_x - (eye_a_x + eye_b_x) / 2) / eye_distance)


class FaceEngine:
    """YuNet + SFace. OpenCV no es thread-safe con `setInputSize`: un hilo a la vez."""

    def __init__(self) -> None:
        self.detector = cv2.FaceDetectorYN.create(
            DETECTOR_PATH, "", (320, 320), DETECT_SCORE, 0.3, MAX_FACES
        )
        self.recognizer = cv2.FaceRecognizerSF.create(RECOGNIZER_PATH, "")
        self.cache: OrderedDict[str, FaceSet] = OrderedDict()

    def faces(self, data: bytes) -> FaceSet:
        key = hashlib.sha256(data).hexdigest()
        cached = self.cache.get(key)
        if cached is not None:
            self.cache.move_to_end(key)
            return cached

        result = self._extract(data)
        self.cache[key] = result
        if len(self.cache) > CACHE_SIZE:
            self.cache.popitem(last=False)
        return result

    def _extract(self, data: bytes) -> FaceSet:
        image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("invalid image")

        height, width = image.shape[:2]
        scale = min(1.0, MAX_SIDE / max(height, width))
        if scale < 1:
            image = cv2.resize(image, (round(width * scale), round(height * scale)))
            height, width = image.shape[:2]

        self.detector.setInputSize((width, height))
        _, detections = self.detector.detect(image)
        if detections is None or len(detections) == 0:
            return FaceSet(features=[], widths=[], yaws=[])

        # La cara más grande primero: en la referencia es la de la persona.
        ordered = sorted(detections, key=lambda d: d[2] * d[3], reverse=True)
        result = FaceSet(features=[], widths=[], yaws=[])
        for detection in ordered[:MAX_FACES]:
            aligned = self.recognizer.alignCrop(image, detection)
            result.features.append(self.recognizer.feature(aligned).copy())
            result.widths.append(float(detection[2]) / scale)
            result.yaws.append(estimate_yaw(detection))
        return result

    def similarity(self, a: np.ndarray, b: np.ndarray) -> float:
        return round(max(0.0, float(self.recognizer.match(a, b, cv2.FaceRecognizerSF_FR_COSINE))) * 100, 2)

    def analyze(self, references: list[bytes], frames: list[bytes]) -> dict:
        refs = [self.faces(data) for data in references]
        out_frames = []
        for data in frames:
            found = self.faces(data)
            if not found.features:
                out_frames.append({"faces": 0, "width": None, "widths": [], "yaw": None, "similarities": []})
                continue
            # La cara principal (la más grande) contra la cara principal de cada referencia.
            main = found.features[0]
            out_frames.append(
                {
                    "faces": len(found.features),
                    "width": round(found.widths[0], 1),
                    # Todas las caras (mayor a menor): el backend decide cuáles cuentan.
                    "widths": [round(w, 1) for w in found.widths],
                    "yaw": round(found.yaws[0], 3),
                    "similarities": [
                        self.similarity(ref.features[0], main) if ref.features else None
                        for ref in refs
                    ],
                }
            )
        return {
            "references": [{"faceFound": bool(ref.features)} for ref in refs],
            "frames": out_frames,
        }

    def compare(self, reference: bytes, candidate: bytes) -> dict:
        ref = self.faces(reference)
        cand = self.faces(candidate)
        if not ref.features or not cand.features:
            return {
                "faceFound": False,
                "similarity": None,
                "reason": "no_face_in_reference" if not ref.features else "no_face_in_candidate",
            }
        # Solo la cara principal de la referencia contra todas las de la puerta.
        best = max(self.similarity(ref.features[0], feature) for feature in cand.features)
        return {"faceFound": True, "similarity": best, "faces": len(cand.features)}


engine: FaceEngine | None = None
engine_lock = asyncio.Lock()


def authorized(request: web.Request) -> bool:
    if not TOKEN:
        return True
    return request.headers.get("Authorization", "") == f"Bearer {TOKEN}"


async def read_file(form, field: str) -> bytes:
    part = form.get(field)
    if part is None:
        raise web.HTTPBadRequest(text=f"missing {field}")
    data = part.file.read() if hasattr(part, "file") else bytes(part, "utf8")
    if not data:
        raise web.HTTPBadRequest(text=f"empty {field}")
    return data


async def handle_compare(request: web.Request) -> web.Response:
    if not authorized(request):
        raise web.HTTPUnauthorized()
    if engine is None:
        raise web.HTTPServiceUnavailable(text="models not loaded")

    form = await request.post()
    reference = await read_file(form, "reference")
    candidate = await read_file(form, "candidate")

    started = time.perf_counter()
    loop = asyncio.get_running_loop()
    try:
        async with engine_lock:
            result = await loop.run_in_executor(None, engine.compare, reference, candidate)
    except ValueError as error:
        raise web.HTTPBadRequest(text=str(error)) from error
    result["ms"] = round((time.perf_counter() - started) * 1000, 1)
    logger.info(
        "compare faceFound=%s similarity=%s faces=%s %.1f ms",
        result["faceFound"],
        result["similarity"],
        result.get("faces"),
        result["ms"],
    )
    return web.json_response(result)


async def handle_analyze(request: web.Request) -> web.Response:
    if not authorized(request):
        raise web.HTTPUnauthorized()
    if engine is None:
        raise web.HTTPServiceUnavailable(text="models not loaded")

    references: list[bytes] = []
    frames: list[bytes] = []
    reader = await request.multipart()
    while (part := await reader.next()) is not None:
        data = await part.read()
        if part.name == "reference":
            references.append(data)
        elif part.name == "frame":
            frames.append(data)
    if not references or not frames:
        raise web.HTTPBadRequest(text="need at least one reference and one frame")
    if len(references) > 20 or len(frames) > 20:
        raise web.HTTPBadRequest(text="too many images")

    started = time.perf_counter()
    loop = asyncio.get_running_loop()
    try:
        async with engine_lock:
            result = await loop.run_in_executor(None, engine.analyze, references, frames)
    except ValueError as error:
        raise web.HTTPBadRequest(text=str(error)) from error
    result["ms"] = round((time.perf_counter() - started) * 1000, 1)
    logger.info(
        "analyze refs=%d frames=%d faces=%s %.1f ms",
        len(references),
        len(frames),
        [frame["faces"] for frame in result["frames"]],
        result["ms"],
    )
    return web.json_response(result)


async def handle_health(_: web.Request) -> web.Response:
    return web.json_response({"ok": engine is not None, "cached": len(engine.cache) if engine else 0})


def main() -> None:
    global engine
    logger.info("Loading YuNet + SFace from %s …", MODELS_DIR)
    engine = FaceEngine()
    logger.info("Models loaded (detect score %.2f).", DETECT_SCORE)

    app = web.Application(client_max_size=2 * MAX_UPLOAD_BYTES)
    app.router.add_get("/healthz", handle_health)
    app.router.add_post("/compare", handle_compare)
    app.router.add_post("/analyze", handle_analyze)
    web.run_app(app, host=HOST, port=PORT, access_log=None)


if __name__ == "__main__":
    main()
