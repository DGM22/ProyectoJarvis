FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Modelos oficiales de OpenCV Zoo (YuNet MIT, SFace Apache 2.0), verificados por hash.
ARG ZOO=https://github.com/opencv/opencv_zoo/raw/main/models
RUN mkdir -p /models && \
    curl -fsSL -o /models/face_detection_yunet_2023mar.onnx \
      $ZOO/face_detection_yunet/face_detection_yunet_2023mar.onnx && \
    curl -fsSL -o /models/face_recognition_sface_2021dec.onnx \
      $ZOO/face_recognition_sface/face_recognition_sface_2021dec.onnx && \
    echo "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4  /models/face_detection_yunet_2023mar.onnx" | sha256sum -c - && \
    echo "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79  /models/face_recognition_sface_2021dec.onnx" | sha256sum -c -

COPY server.py .

EXPOSE 8766

HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD curl -fsS http://localhost:8766/healthz || exit 1

CMD ["python", "server.py"]
