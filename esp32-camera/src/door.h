#pragma once

#include <stdint.h>

/**
 * Servo de la puerta (SG90 o similar). El backend manda `door.open` cuando se
 * concede acceso (rostro reconocido o desde la app): el servo gira a
 * "abierto", espera `holdMs` y regresa a "cerrado". `door.close` lo cierra ya.
 * Cada cambio se reporta al backend (`door.state`) para validar el cierre.
 * Todo sin bloquear el loop.
 *
 * El servo se alimenta de 5 V aparte (no del 3V3 de la placa) con GND común.
 */

/** Configura el PWM de 50 Hz en `pin` y deja el servo en "cerrado". */
bool doorBegin(int pin);

/** Abre la puerta `holdMs` ms; si ya estaba abierta, extiende el tiempo. */
void doorOpen(uint32_t holdMs);

/** Llamar en cada `loop()`: cierra al terminar el tiempo y suelta el PWM. */
void doorLoop();

/** Cierra ya; si ya estaba cerrada, vuelve a reportar "cerrada". */
void doorClose();

/** True mientras el servo está en "abierto". */
bool doorIsOpen();

/** True con el servo en reposo en "cerrado" (ya llegó al tope). */
bool doorIsClosed();

/**
 * Cambio de estado pendiente de reportar: devuelve true una sola vez por
 * cambio y deja en `open` si quedó abierta o cerrada.
 */
bool doorTakeStateChange(bool *open);
