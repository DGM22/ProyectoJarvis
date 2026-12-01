//COdigo de fotoresistor para iluminnar la camara
//
// Misma lógica y pines del código original. Cambia solo la conexión: en vez
// del POST HTTP a la API, manda la lectura a Jarvis por WebSocket
// (wss://JARVIS_BACKEND_HOST/devices?token=…) y los focos solo prenden
// mientras hay una llamada con Jarvis (el backend manda light.set on/off),
// para no gastar luz todo el día.
//
//   → telemetry light_level (0 = oscuro, 1023 = mucha luz) cada 10 s
//   ← light.set {"on":true|false}

#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <WebSocketsClient.h>

#include "secrets.h"

const char* ssid = WIFI_SSID;
const char* password = WIFI_PASS;

// Declaro las funciones que voy a usar
float leeSensor();
void logData(float t);
void controlFocos(float data);

/** Lo manda el backend: true solo durante una llamada con Jarvis. */
bool luzPermitida = false;

WebSocketsClient ws;
bool wsConectado = false;
bool helloAck = false;
unsigned long helloEnviadoMs = 0;

void enviarHello()
{
  ws.sendTXT("{\"type\":\"hello\",\"firmwareVersion\":\"detector-luz-1.0\","
             "\"capabilities\":[\"light\",\"light_level\"]}");
  helloEnviadoMs = millis();
}

void alEventoWs(WStype_t tipo, uint8_t* payload, size_t largo)
{
  if (tipo == WStype_CONNECTED)
  {
    wsConectado = true;
    helloAck = false;
    Serial.println("WS conectado a Jarvis");
    enviarHello();
  }
  else if (tipo == WStype_DISCONNECTED)
  {
    if (wsConectado)
    {
      Serial.println("WS desconectado; reintentando...");
    }
    wsConectado = false;
    helloAck = false;
    // Sin backend no hay forma de saber si sigue la llamada: se apaga.
    luzPermitida = false;
    controlFocos(leeSensor());
  }
  else if (tipo == WStype_TEXT)
  {
    char buf[256];
    size_t n = largo < sizeof(buf) - 1 ? largo : sizeof(buf) - 1;
    memcpy(buf, payload, n);
    buf[n] = '\0';
    if (strstr(buf, "\"type\":\"hello.ack\""))
    {
      helloAck = true;
      Serial.println("Jarvis: dispositivo registrado");
    }
    else if (strstr(buf, "\"type\":\"light.set\""))
    {
      luzPermitida = strstr(buf, "\"on\":true") != nullptr;
      Serial.println(luzPermitida ? "Jarvis: llamada en curso, luz permitida"
                                  : "Jarvis: sin llamada, luz apagada");
      // Se aplica ya, sin esperar los 10 s de la siguiente lectura.
      controlFocos(leeSensor());
    }
  }
}

/** Atiende el WebSocket; reenvía el hello si el backend no contestó. */
void atenderRed()
{
  ws.loop();
  if (wsConectado && !helloAck && millis() - helloEnviadoMs > 5000)
  {
    enviarHello();
  }
}

/** Como delay(), pero sin dejar caer la conexión. */
void esperar(unsigned long ms)
{
  unsigned long inicio = millis();
  while (millis() - inicio < ms)
  {
    atenderRed();
    delay(5);
  }
}

void setup()
{
  /**************************************************/
  /*             INICIALIZACION SERIAL              */
  /**************************************************/
  Serial.begin(115200);

  /**************************************************/
  /*         INICIALIZACION SENSOR Y FOCOS          */
  /**************************************************/
  pinMode(A0, INPUT);    // LDR
  pinMode(D1, OUTPUT);   // LED1 (rojo)
  pinMode(D2, OUTPUT);   // LED2 (amarillo)
  pinMode(D5, OUTPUT);   // LED3 (verde)

  /**************************************************/
  /*         INICIALIZACION WIFI (CONEXION)         */
  /**************************************************/
  WiFi.begin(ssid, password);
  Serial.print("Conectando a WiFi");
  while (WiFi.status() != WL_CONNECTED)
  {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("Conectado. IP: ");
  Serial.println(WiFi.localIP());

  /**************************************************/
  /*        CONEXION CON JARVIS (WEBSOCKET)         */
  /**************************************************/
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

  esperar(500);
}

void loop()
{
  /**************************************************/
  /*                 LECTURA SENSOR                 */
  /**************************************************/
  float data = leeSensor();

  /**************************************************/
  /*            VALIDACION DE LA LECTURA            */
  /**************************************************/
  if (data < 0 || data > 1023)
  {
    Serial.println("Lectura invalida, no se envia");
    esperar(1000);
    return;
  }

  /**************************************************/
  /*                CONTROL DE FOCOS                */
  /**************************************************/
  controlFocos(data);

  /**************************************************/
  /*               ENVIO DATO SENSOR                */
  /**************************************************/
  logData(data);

  esperar(10000);
}

float leeSensor()
{
  return analogRead(A0);   // 0 = oscuro, 1023 = mucha luz
}

void controlFocos(float data)
{
  // Fuera de llamada todo apagado; en llamada, igual que antes según la luz.
  digitalWrite(D1, luzPermitida && data < 770);   // LED1 se prende con poca luz
  digitalWrite(D2, luzPermitida && data < 500);   // LED2 con menos luz
  digitalWrite(D5, luzPermitida && data < 220);   // LED3 casi a oscuras
}

void logData(float t)
{
  /**************************************************/
  /*                 CREACION JSON                  */
  /**************************************************/
  char json[96];
  snprintf(json, sizeof(json),
           "{\"type\":\"telemetry\",\"sensor\":\"light_level\",\"value\":%d}", (int)t);

  /**************************************************/
  /*        ENVIO A JARVIS POR EL WEBSOCKET         */
  /**************************************************/
  if (!helloAck)
  {
    Serial.print("Sin conexion con Jarvis, no se envia: ");
    Serial.println(json);
    return;
  }
  ws.sendTXT(json);
  Serial.print("Enviado: ");
  Serial.println(json);
}
