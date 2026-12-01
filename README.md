# Proyecto Jarvis

**Jarvis** es el agente de seguridad de la puerta: atiende el timbre, reconoce a la gente de la casa por su rostro, abre y valida el cierre de la puerta, y llama al dueño cuando hace falta una decisión.

- **Backend:** NestJS + Sequelize (Postgres 17)
- **Frontend:** React + TypeScript (Vite)
- **Voz:** OpenAI Realtime API sobre WebRTC
- **Rostros:** contenedor `faceid` local (OpenCV YuNet + SFace en CPU); AWS Rekognition opcional con `FACE_PROVIDER=rekognition`
- **Skills:** solo de seguridad — reconocimiento facial, puerta, llamadas del timbre, estado e historial (function tools via sideband WebSocket)

El audio viaja directo entre el navegador y OpenAI. El backend negocia el SDP (unified interface), registra las tools/skills en la sesión y abre un **sideband WebSocket** para ejecutar las acciones de seguridad cuando la IA las pide.

## Estructura

```text
ProyectoJarvis/
├── .env.example
├── docker-compose.yml
├── pnpm-workspace.yaml
├── turbo.json
├── firmware/
│   └── esp32-s3-jarvis/   # Thin client voz (ESP-IDF)
└── app/
    ├── backend/
    │   ├── src/devices/         # ESP32 registry + WS /devices
    │   ├── src/door/            # Estado de la puerta y validación del cierre
    │   ├── src/skills/          # Rostro, puerta, timbre, estado e historial
    │   ├── src/realtime/        # WebRTC proxy + WS bridge + sideband
    │   └── sequelize/
    ├── frontend/
    ├── wakeword/                # openWakeWord hey_jarvis
    └── faceid/                  # Reconocimiento facial local (YuNet + SFace)
```

## Requisitos

- Node.js 22+
- pnpm 9+
- Docker / Docker Compose
- API key de OpenAI con acceso a Realtime API

## Setup

1. Copia el entorno:

```bash
cp .env.example .env
```

2. Edita `.env`:
   - `OPENAI_API_KEY`

3. Levanta Postgres y corre migraciones:

```bash
pnpm db:up
pnpm db:migrate
```

4. Instala dependencias:

```bash
pnpm install
```

5. Arranca todo:

```bash
pnpm run dev
```

- Backend: http://localhost:3000
- Frontend: http://localhost:5173
- Health: http://localhost:3000/health

## Flujo de voz + skills

1. Frontend crea `RTCPeerConnection` y genera SDP offer.
2. Frontend manda el SDP a `POST /realtime/calls?voice=marin` (backend).
3. Backend reenvía a OpenAI con session config (modelo, voz, tools, instructions).
4. Backend lee `call_id` del header `Location` y abre sideband WS.
5. Backend devuelve SDP answer al frontend; el audio fluye browser ↔ OpenAI.
6. Cuando pides algo de seguridad (quién vino, abrir o asegurar la puerta, atender el timbre), la IA emite un `function_call` y el sideband ejecuta la skill. Jarvis confirma por voz.

## Skills disponibles

Las tools se publican por lista blanca según quién habla (`src/skills/session-tools.ts`). Toda sesión del ESP32 es "timbre": quien está afuera nunca recibe tools de la casa.

| Skill | Timbre (visitante) | App (gente de la casa) |
|-------|--------------------|------------------------|
| Identidad | `verify_face` — reconoce al dueño, residentes e invitados; dueño y residentes entran solos | — |
| Puerta | — | `open_door`, `secure_door` (cierra y espera la confirmación del ESP32) |
| Timbre | `call_owner` | `instruct_doorbell`, `connect_visitor`, `end_consult` |
| Seguridad | — | `security_status`, `security_recent_events` |

### Reconocimiento facial: reglas de seguridad

`verify_face` graba ~3.5 s de la cámara mientras el visitante gira la cabeza y solo abre si **todo** se cumple:

| Regla | Valor | Por qué |
|---|---|---|
| Al menos 2 frames sobre el umbral | `FACE_LOCAL_THRESHOLD=50` | 5,749 desconocidos de LFW llegaron a 36.9 contra la foto del dueño; el dueño con fotos tipo cámara, ≥ 65.8 |
| Prueba de vida: la cabeza gira | `FACE_MIN_YAW_RANGE=0.3` | Una foto o pantalla inclinada ±45° solo mueve 0.18; una cabeza real, ±0.25–0.67 |
| El giro es de la misma persona | `FACE_SAME_PERSON_FLOOR=35` | Una cara girada de otra persona nunca pasó de 30.2: no sirve enseñar la foto y girar la cabeza propia |
| Una sola persona en cuadro | otra cara ≥ 40% del tamaño | Nadie se cuela detrás; un peatón lejano no cuenta |
| Cara cerca de la cámara | ≥ 60 px de ancho | Más lejos no hay detalle para decidir |
| Rol | dueño o residente | Los invitados reconocidos pasan por el dueño |
| Intentos | sin límite (se quitó el tope por sesión y el bloqueo global) | Se puede volver a escanear las veces que haga falta; las demás reglas siguen aplicando |

Al modelo (y al visitante) solo le llega el resultado y una guía, nunca la similitud ni el umbral: con esa pista se podría ir afinando una foto falsa. El puerto de `faceid` solo escucha en `127.0.0.1` y exige `FACEID_TOKEN`.

Límites conocidos: un video del dueño girando la cabeza en una pantalla de buena calidad no está descartado (no hay sensor de profundidad), y la calibración usó fotos simuladas de la cámara, no la cámara física.

Después de cada apertura el backend valida que la puerta haya quedado cerrada: si el ESP32 no reporta `door.state: closed`, reintenta con `door.close` y, si sigue sin confirmar, deja un error `door_not_closed` en el historial. Con firmware que no reporta estado el cierre nunca se da por verificado. Si se instala el sensor magnético, su telemetría `door_contact` manda sobre la posición del servo.

## Endpoints backend

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del servicio y Postgres |
| `POST` | `/realtime/calls?voice=` | Proxy SDP + inicia sideband con tools |
| `GET` | `/devices` | Lista dispositivos ESP32 |
| `POST` | `/devices` | Crea dispositivo (devuelve token una vez) |
| `POST` | `/devices/:id/call` | Llamada inbound: Jarvis habla en el ESP32 |
| `POST` | `/devices/:id/rotate-token` | Rota el token WS |
| `DELETE` | `/devices/:id` | Elimina dispositivo |

**WebSockets:** `/wake-word` (PCM → openWakeWord), `/devices` (ESP32 JSON+PCM)

## Dispositivo ESP32-S3

El asistente de voz también corre en un thin client ESP32-S3 (mic + speaker + e-ink).
Ver [`firmware/esp32-s3-jarvis/README.md`](firmware/esp32-s3-jarvis/README.md).

1. `pnpm db:migrate` (tabla `devices`)
2. En Config → **Dispositivos**, crea uno y copia el token
3. Configura WiFi + `BACKEND_HOST` (IP LAN, no localhost) + token en el firmware
4. Flashea; di **Hey Jarvis** o pulsa **Llamar** desde la app

El browser sigue usando WebRTC; el ESP32 usa un puente Realtime WebSocket en NestJS
(mismo prompt y skills).

## Variables de entorno

Ver [`.env.example`](.env.example). Las importantes:

- `OPENAI_API_KEY`, `OPENAI_REALTIME_MODEL`, `OPENAI_REALTIME_VOICE`
- `APP_TIMEZONE`
- `POSTGRES_*`, `BACKEND_PORT`, `FRONTEND_ORIGIN`, `VITE_API_BASE_URL`
- `WAKEWORD_SERVICE_URL` (default `ws://localhost:8765`)
