/**
 * Detector de puerta (ESP8266). Habla con Jarvis por WebSocket
 * (wss://JARVIS_BACKEND_HOST/devices?token=…) y maneja aquí mismo el servo de
 * la chapa y el sensor magnético.
 *
 *   → telemetry door_contact (1 abierta / 0 cerrada) al cambiar el sensor
 *   → door.state open/closed cuando se mueve el servo
 *   ← door.open (rostro reconocido / app): abre el servo, igual que el botón
 *   ← door.close: regresa el servo a 0
 *
 * Ciclo (todo en loop(), sin delay() largos: el sensor se lee cada 10 ms):
 *
 *   REPOSO ──botón o door.open──► servo abierto, ESPERANDO_PUERTA
 *   ESPERANDO_PUERTA ──sensor ve la puerta abierta──► PUERTA_ABIERTA
 *   ESPERANDO_PUERTA ──2 s sin verla abrir──► servo cerrado, REPOSO
 *   PUERTA_ABIERTA ──5 s (el LED avisa el último)──► servo cerrado, REPOSO
 */
#include <Arduino.h>
#include <Servo.h>
Servo miServo;

#include <ESP8266WiFi.h>
#include <WebSocketsClient.h>

#include "secrets.h"

const char* ssid = WIFI_SSID;
const char* password = WIFI_PASS;

const int PIN_SENSOR = A0;
const int PIN_SERVO = 4;
const int PIN_BOTON = 5;
const int PIN_LED = 14;

// Giro del servo. Con GIRO_INVERTIDO el servo descansa en el extremo contrario
// (180°) y al abrir gira hacia el otro lado (hasta 90°). Pon false para volver al
// giro anterior (descansa en 0° y abre hasta 90°).
const bool GIRO_INVERTIDO = true;
const int GRADOS_DE_GIRO = 90;  // cuánto gira el servo al abrir
const int ANGULO_CERRADO = GIRO_INVERTIDO ? 180 : 0;
const int ANGULO_ABIERTO = GIRO_INVERTIDO ? 180 - GRADOS_DE_GIRO : GRADOS_DE_GIRO;

// Lectura del sensor magnético: dentro de este rango = puerta abierta.
const int RangoINICIO = 300;
const int RangoFIN = 1024;

// --- Tiempos (ms) ---------------------------------------------------------------
/** Con el servo abierto, cuánto se espera a que alguien abra la puerta. */
const unsigned long VENTANA_APERTURA_MS = 2000;
/** Desde que se ve la puerta abierta hasta cerrar el servo. */
const unsigned long CIERRE_TRAS_PUERTA_MS = 5000;
/** El LED parpadea durante el último tramo antes de cerrar. */
const unsigned long AVISO_LED_MS = 1000;
/** Cada cuánto se lee el sensor y cuántas lecturas iguales confirman un cambio. */
const unsigned long MUESTREO_MS = 10;
const uint8_t MUESTRAS_ESTABLES = 3;

enum Fase { REPOSO, ESPERANDO_PUERTA, PUERTA_ABIERTA };
Fase fase = REPOSO;
unsigned long faseDesdeMs = 0;

bool puertaAbierta = false;  // estado del sensor ya confirmado
uint8_t muestrasDistintas = 0;
unsigned long ultimoMuestreoMs = 0;
bool botonPrevio = false;

int ultimoEstado = -1;

// --- Conexión con Jarvis -------------------------------------------------------
WebSocketsClient ws;
bool wsConectado = false;
bool helloAck = false;
unsigned long helloEnviadoMs = 0;
/** El backend mandó door.open: se atiende como si picaran el botón. */
volatile bool abrirRemoto = false;

void enviar(const char* json) {
  if (wsConectado) {
    ws.sendTXT(json);
  }
}

void reportarServo(bool abierto) {
  enviar(abierto ? "{\"type\":\"door.state\",\"state\":\"open\"}"
                 : "{\"type\":\"door.state\",\"state\":\"closed\"}");
}

void enviarHello() {
  enviar("{\"type\":\"hello\",\"firmwareVersion\":\"detector-puerta-1.2\","
         "\"capabilities\":[\"door\",\"door.state\",\"door_contact\"]}");
  helloEnviadoMs = millis();
}

bool esTipo(const char* json, const char* tipo) {
  char needle[48];
  snprintf(needle, sizeof(needle), "\"type\":\"%s\"", tipo);
  return strstr(json, needle) != nullptr;
}

/** Servo a la posición de cerrado y de regreso a REPOSO. */
void cerrarServo(const char* motivo) {
  Serial.println(motivo);
  miServo.write(ANGULO_CERRADO);
  digitalWrite(PIN_LED, LOW);
  reportarServo(false);
  fase = REPOSO;
  // Vuelve a mandar el estado real del sensor: así el backend sabe que la
  // puerta quedó cerrada aunque el sensor no haya cambiado.
  ultimoEstado = -1;
}

void alEventoWs(WStype_t tipo, uint8_t* payload, size_t largo) {
  if (tipo == WStype_CONNECTED) {
    wsConectado = true;
    helloAck = false;
    Serial.println("WS conectado a Jarvis");
    enviarHello();
  } else if (tipo == WStype_DISCONNECTED) {
    if (wsConectado) {
      Serial.println("WS desconectado; reintentando...");
    }
    wsConectado = false;
    helloAck = false;
  } else if (tipo == WStype_TEXT) {
    char buf[256];
    size_t n = largo < sizeof(buf) - 1 ? largo : sizeof(buf) - 1;
    memcpy(buf, payload, n);
    buf[n] = '\0';
    if (esTipo(buf, "hello.ack")) {
      helloAck = true;
      Serial.println("Jarvis: dispositivo registrado");
      ultimoEstado = -1;  // vuelve a mandar el estado del sensor
    } else if (esTipo(buf, "door.open")) {
      Serial.println("Jarvis: abrir puerta");
      abrirRemoto = true;
    } else if (esTipo(buf, "door.close")) {
      cerrarServo("Jarvis: cerrar puerta");
    } else if (esTipo(buf, "error")) {
      Serial.print("Jarvis error: ");
      Serial.println(buf);
    }
  }
}

/** Atiende el WebSocket; reenvía el hello si el backend no contestó. */
void atenderRed() {
  ws.loop();
  if (wsConectado && !helloAck && millis() - helloEnviadoMs > 5000) {
    enviarHello();
  }
}

void conectarBackend() {
  static char path[160];
  snprintf(path, sizeof(path), "/devices?token=%s", JARVIS_DEVICE_TOKEN);
#if JARVIS_USE_TLS
  ws.beginSSL(JARVIS_BACKEND_HOST, JARVIS_BACKEND_PORT, path);
#else
  ws.begin(JARVIS_BACKEND_HOST, JARVIS_BACKEND_PORT, path);
#endif
  ws.onEvent(alEventoWs);
  ws.setReconnectInterval(5000);
  ws.enableHeartbeat(15000, 3000, 2);
  Serial.printf("Conectando a wss://%s/devices\n", JARVIS_BACKEND_HOST);
}
// -------------------------------------------------------------------------------

void conectarWiFi() {
  WiFi.begin(ssid, password);
  Serial.print("Conectando a WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\n¡Conectado a WiFi!");
  Serial.print("IP asignada: ");
  Serial.println(WiFi.localIP());
  conectarBackend();
}

/** Telemetry por WebSocket, solo cuando cambia (o tras `hello`). */
void enviarEstadoPuerta(int estado) {
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long ultimoIntentoMs = 0;
    if (millis() - ultimoIntentoMs > 5000) {
      ultimoIntentoMs = millis();
      Serial.println("WiFi desconectado. Reconectando...");
      WiFi.reconnect();
    }
    return;
  }
  if (!helloAck || estado == ultimoEstado) {
    return;
  }
  char json[80];
  snprintf(json, sizeof(json),
           "{\"type\":\"telemetry\",\"sensor\":\"door_contact\",\"value\":%d}", estado);
  Serial.print("Enviando: ");
  Serial.println(json);
  enviar(json);
  ultimoEstado = estado;
}

bool sensorDicePuertaAbierta() {
  int valor = analogRead(PIN_SENSOR);
  return valor >= RangoINICIO && valor <= RangoFIN;
}

/** Lee el sensor cada MUESTREO_MS; un cambio cuenta tras MUESTRAS_ESTABLES iguales. */
void leerSensor() {
  unsigned long ahora = millis();
  if (ahora - ultimoMuestreoMs < MUESTREO_MS) {
    return;
  }
  ultimoMuestreoMs = ahora;
  bool abierta = sensorDicePuertaAbierta();
  if (abierta == puertaAbierta) {
    muestrasDistintas = 0;
    return;
  }
  if (++muestrasDistintas >= MUESTRAS_ESTABLES) {
    puertaAbierta = abierta;
    muestrasDistintas = 0;
    Serial.println(abierta ? "Puerta Abierta" : "Puerta Cerrada: :)");
  }
}

void abrirServo() {
  Serial.println("SESAMO");
  miServo.write(ANGULO_ABIERTO);
  reportarServo(true);
  fase = ESPERANDO_PUERTA;
  faseDesdeMs = millis();
}

void setup() {
  Serial.begin(115200);
  miServo.attach(PIN_SERVO, 500, 2400);
  miServo.write(ANGULO_CERRADO);

  pinMode(PIN_BOTON, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  puertaAbierta = sensorDicePuertaAbierta();
  conectarWiFi();
}

void loop() {
  atenderRed();
  leerSensor();
  enviarEstadoPuerta(puertaAbierta ? 1 : 0);

  // Botón (solo al apretarlo, no mientras sigue apretado) o door.open de Jarvis.
  bool botonApretado = digitalRead(PIN_BOTON) == LOW;
  bool pedirApertura = abrirRemoto || (botonApretado && !botonPrevio);
  botonPrevio = botonApretado;
  abrirRemoto = false;

  unsigned long ahora = millis();
  switch (fase) {
    case REPOSO:
      if (pedirApertura) {
        abrirServo();
      }
      break;

    case ESPERANDO_PUERTA:
      if (puertaAbierta) {
        Serial.println("Puerta Abierta: Cerrando en 5s");
        fase = PUERTA_ABIERTA;
        faseDesdeMs = ahora;
      } else if (pedirApertura) {
        faseDesdeMs = ahora;  // otra orden de abrir: se renueva la ventana
      } else if (ahora - faseDesdeMs >= VENTANA_APERTURA_MS) {
        cerrarServo("No se abrió la puerta en 2s: cerrando");
      }
      break;

    case PUERTA_ABIERTA: {
      unsigned long transcurrido = ahora - faseDesdeMs;
      if (transcurrido >= CIERRE_TRAS_PUERTA_MS) {
        cerrarServo("Cerrando puerta");
      } else if (transcurrido >= CIERRE_TRAS_PUERTA_MS - AVISO_LED_MS) {
        // Aviso: LED encendido 500 ms, apagado 250 ms, encendido 250 ms.
        unsigned long fase_ms = transcurrido - (CIERRE_TRAS_PUERTA_MS - AVISO_LED_MS);
        digitalWrite(PIN_LED, (fase_ms < 500 || fase_ms >= 750) ? HIGH : LOW);
      }
      break;
    }
  }

  delay(2);  // cede tiempo al WiFi; el ciclo completo dura ~2 ms
}
