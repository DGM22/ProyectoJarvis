#include "door.h"

#include <Arduino.h>
#include "driver/gpio.h"
#include "driver/ledc.h"

// TIMER_0/CHANNEL_0 los usa la cámara para XCLK.
static constexpr ledc_mode_t SERVO_MODE = LEDC_LOW_SPEED_MODE;
static constexpr ledc_timer_t SERVO_TIMER = LEDC_TIMER_1;
static constexpr ledc_channel_t SERVO_CHANNEL = LEDC_CHANNEL_1;
static constexpr uint32_t SERVO_HZ = 50;
static constexpr uint32_t SERVO_RES_BITS = 14;
static constexpr uint32_t SERVO_PERIOD_US = 1000000 / SERVO_HZ;

/** SG90: 500 µs = 0°, 2500 µs = 180°. Ajusta si tu servo no llega a los topes. */
static constexpr uint32_t SERVO_MIN_US = 500;
static constexpr uint32_t SERVO_MAX_US = 2500;
/** Montado al revés: cerrada en 90°, abre girando a 0°. */
static constexpr int DOOR_CLOSED_DEG = 90;
static constexpr int DOOR_OPEN_DEG = 0;
/**
 * Velocidad del servo: en vez de saltar al ángulo (y azotar la puerta) avanza
 * poco a poco. Más = más rápido. Abre más rápido (120°/s = 0.75 s para los
 * 90°) y cierra suave (60°/s = 1.5 s) para no azotar la puerta.
 */
static constexpr float SERVO_OPEN_DEG_PER_SEC = 120.0f;
static constexpr float SERVO_CLOSE_DEG_PER_SEC = 60.0f;
/** Cada cuánto se mueve un paso (un periodo del PWM de 50 Hz). */
static constexpr uint32_t SERVO_STEP_MS = 20;
/** Tras llegar a "cerrado", espera esto antes de soltar el PWM. */
static constexpr uint32_t SERVO_SETTLE_MS = 800;
/**
 * Timer de cierre: la puerta se queda abierta como máximo 5 s (contando desde
 * que termina de abrir) y se cierra sola, pida lo que pida el backend.
 */
static constexpr uint32_t DOOR_MAX_HOLD_MS = 5000;

enum class DoorState { Idle, Open, Closing };

static bool ready = false;
static DoorState state = DoorState::Idle;
static uint32_t deadlineMs = 0;
/** Hay un cambio que el backend todavía no sabe (ver `doorTakeStateChange`). */
static bool reportPending = false;

/** Ángulo actual (va cambiando en la rampa) y hacia dónde va. */
static float currentDeg = DOOR_CLOSED_DEG;
static int targetDeg = DOOR_CLOSED_DEG;
static uint32_t lastStepMs = 0;
/** En Closing: ya llegó al tope y está esperando `SERVO_SETTLE_MS`. */
static bool settling = false;

static uint32_t dutyForDegrees(float deg)
{
    const float us = SERVO_MIN_US + (SERVO_MAX_US - SERVO_MIN_US) * deg / 180.0f;
    return (uint32_t)(us * ((1u << SERVO_RES_BITS) - 1) / SERVO_PERIOD_US);
}

static void setDuty(uint32_t duty)
{
    ledc_set_duty(SERVO_MODE, SERVO_CHANNEL, duty);
    ledc_update_duty(SERVO_MODE, SERVO_CHANNEL);
}

/** Empieza a moverse (en rampa) hacia `deg`. */
static void moveTo(int deg)
{
    targetDeg = deg;
    lastStepMs = millis();
}

/** Velocidad según hacia dónde va: abrir o cerrar. */
static float speed()
{
    return targetDeg == DOOR_OPEN_DEG ? SERVO_OPEN_DEG_PER_SEC : SERVO_CLOSE_DEG_PER_SEC;
}

static bool atTarget()
{
    return currentDeg == (float)targetDeg;
}

/** Lo que tarda la rampa en llegar desde donde está. */
static uint32_t rampMs()
{
    return (uint32_t)(fabsf(targetDeg - currentDeg) * 1000.0f / speed());
}

/** Avanza la rampa un paso según el tiempo que pasó. */
static void stepServo(uint32_t now)
{
    if (atTarget()) {
        return;
    }
    const uint32_t elapsed = now - lastStepMs;
    if (elapsed < SERVO_STEP_MS) {
        return;
    }
    lastStepMs = now;
    const float step = speed() * elapsed / 1000.0f;
    if (fabsf(targetDeg - currentDeg) <= step) {
        currentDeg = targetDeg;
    } else {
        currentDeg += targetDeg > currentDeg ? step : -step;
    }
    setDuty(dutyForDegrees(currentDeg));
}

/** `millis()` da la vuelta cada ~49 días: comparar por resta. */
static bool reached(uint32_t now, uint32_t deadline)
{
    return (int32_t)(now - deadline) >= 0;
}

bool doorBegin(int pin)
{
    // En GPIO19/20 esto también suelta el pad del USB nativo para usarlo como GPIO.
    gpio_reset_pin((gpio_num_t)pin);

    ledc_timer_config_t timer = {};
    timer.speed_mode = SERVO_MODE;
    timer.duty_resolution = (ledc_timer_bit_t)SERVO_RES_BITS;
    timer.timer_num = SERVO_TIMER;
    timer.freq_hz = SERVO_HZ;
    timer.clk_cfg = LEDC_AUTO_CLK;
    if (ledc_timer_config(&timer) != ESP_OK) {
        Serial.println("puerta: !!! no se pudo configurar el timer del servo");
        return false;
    }

    ledc_channel_config_t channel = {};
    channel.gpio_num = pin;
    channel.speed_mode = SERVO_MODE;
    channel.channel = SERVO_CHANNEL;
    channel.intr_type = LEDC_INTR_DISABLE;
    channel.timer_sel = SERVO_TIMER;
    // Sin pulso al arrancar: si el servo se mueve aquí y jala mucha corriente,
    // la placa se apaga y entra en un ciclo de reinicios.
    channel.duty = 0;
    channel.hpoint = 0;
    if (ledc_channel_config(&channel) != ESP_OK) {
        Serial.println("puerta: !!! no se pudo configurar el canal del servo");
        return false;
    }

    // Al arrancar se asume cerrada y el servo queda suelto (sin moverse).
    currentDeg = DOOR_CLOSED_DEG;
    targetDeg = DOOR_CLOSED_DEG;
    ready = true;
    state = DoorState::Idle;
    reportPending = true;
    Serial.printf("puerta: servo listo en GPIO %d (cerrada)\n", pin);
    return true;
}

void doorOpen(uint32_t holdMs)
{
    if (!ready) {
        Serial.println("puerta: !!! door.open sin servo configurado");
        return;
    }
    if (holdMs == 0 || holdMs > DOOR_MAX_HOLD_MS) {
        holdMs = DOOR_MAX_HOLD_MS;
    }
    moveTo(DOOR_OPEN_DEG);
    if (state != DoorState::Open) {
        reportPending = true;
    }
    state = DoorState::Open;
    // El tiempo abierta cuenta desde que termina de abrir.
    deadlineMs = millis() + rampMs() + holdMs;
    Serial.printf("puerta: >>> ABRIENDO (%lu ms)\n", (unsigned long)holdMs);
}

void doorClose()
{
    if (!ready) {
        Serial.println("puerta: !!! door.close sin servo configurado");
        return;
    }
    if (state == DoorState::Open) {
        moveTo(DOOR_CLOSED_DEG);
        state = DoorState::Closing;
        settling = false;
        Serial.println("puerta: cerrando (door.close)");
    } else if (state == DoorState::Idle) {
        // Ya estaba cerrada: el backend pidió confirmación, se la damos.
        reportPending = true;
    }
    // En Closing el reporte sale solo al llegar a reposo.
}

void doorLoop()
{
    if (!ready || state == DoorState::Idle) {
        return;
    }
    const uint32_t now = millis();
    stepServo(now);
    if (state == DoorState::Closing) {
        if (!atTarget()) {
            return;
        }
        if (!settling) {
            settling = true;
            deadlineMs = now + SERVO_SETTLE_MS;
        }
    }
    if (!reached(now, deadlineMs)) {
        return;
    }
    if (state == DoorState::Open) {
        moveTo(DOOR_CLOSED_DEG);
        state = DoorState::Closing;
        settling = false;
        Serial.println("puerta: cerrando");
    } else {
        // Sin pulso el servo no zumba ni tiembla en reposo.
        setDuty(0);
        state = DoorState::Idle;
        reportPending = true;
        Serial.println("puerta: cerrada");
    }
}

bool doorIsOpen()
{
    return state == DoorState::Open;
}

bool doorIsClosed()
{
    return ready && state == DoorState::Idle;
}

bool doorTakeStateChange(bool *open)
{
    // A medio cerrar no se reporta nada: se espera a que llegue al tope.
    if (!reportPending || state == DoorState::Closing) {
        return false;
    }
    reportPending = false;
    *open = state == DoorState::Open;
    return true;
}
