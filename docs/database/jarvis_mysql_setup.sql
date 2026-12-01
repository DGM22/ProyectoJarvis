-- =============================================================================
-- JARVIS | Script de instalacion y ajuste de la base (MySQL 8.x)
--
-- Sirve para cualquier compañero, este como este su base:
--   * Si no tiene la base jarvis -> la crea completa con los datos iniciales.
--   * Si ya la tiene -> solo crea lo que falta (tabla puerta) y sube los datos.
--   * Si probo la version con trigger -> quita el trigger y las columnas
--     sensor.tipo e interaccion.atendida, que ya no se usan.
-- No borra tablas ni registros. Se puede correr las veces que quieran.
--
-- Como correrlo:
--   Terminal:  mysql -u root -p < docs/database/jarvis_mysql_setup.sql
--   DBeaver / Workbench: abrir el archivo y ejecutar todo el script
--   (DBeaver: Alt+X, Workbench: el rayo sin seleccionar nada).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- PASO 1. Base y tablas (solo crea las que falten).
-- -----------------------------------------------------------------------------
CREATE DATABASE IF NOT EXISTS jarvis
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE jarvis;

CREATE TABLE IF NOT EXISTS dispositivo (
    id_dispositivo INT NOT NULL AUTO_INCREMENT,
    nombre VARCHAR(50) NOT NULL,
    ip VARCHAR(45) NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (id_dispositivo),
    CONSTRAINT uq_dispositivo_nombre UNIQUE (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS persona (
    id_persona INT NOT NULL AUTO_INCREMENT,
    nombre VARCHAR(80) NOT NULL,
    rol VARCHAR(20) NOT NULL DEFAULT 'residente',
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (id_persona),
    CONSTRAINT ck_persona_rol CHECK (rol IN ('dueno', 'residente', 'invitado'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS usuario (
    id_usuario INT NOT NULL AUTO_INCREMENT,
    id_persona INT NOT NULL,
    contrasena_hash VARCHAR(255) NOT NULL,
    salt VARCHAR(64) NOT NULL,
    PRIMARY KEY (id_usuario),
    KEY ix_usuario_persona (id_persona),
    CONSTRAINT fk_usuario_persona FOREIGN KEY (id_persona)
        REFERENCES persona (id_persona)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sensor (
    id_sensor INT NOT NULL AUTO_INCREMENT,
    id_dispositivo INT NOT NULL,
    nombre VARCHAR(50) NOT NULL,
    descripcion VARCHAR(100) NULL,
    PRIMARY KEY (id_sensor),
    CONSTRAINT uq_sensor_por_dispositivo UNIQUE (id_dispositivo, nombre),
    CONSTRAINT fk_sensor_dispositivo FOREIGN KEY (id_dispositivo)
        REFERENCES dispositivo (id_dispositivo)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS actuador (
    id_actuador INT NOT NULL AUTO_INCREMENT,
    id_dispositivo INT NOT NULL,
    id_sensor_par INT NULL,
    tipo VARCHAR(20) NOT NULL,
    PRIMARY KEY (id_actuador),
    KEY ix_actuador_dispositivo (id_dispositivo),
    KEY ix_actuador_sensor_par (id_sensor_par),
    CONSTRAINT ck_actuador_tipo
        CHECK (tipo IN ('bocina', 'led_entrada', 'foco', 'servo', 'buzzer')),
    CONSTRAINT fk_actuador_dispositivo FOREIGN KEY (id_dispositivo)
        REFERENCES dispositivo (id_dispositivo)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_actuador_sensor FOREIGN KEY (id_sensor_par)
        REFERENCES sensor (id_sensor)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS interaccion (
    id_interaccion INT NOT NULL AUTO_INCREMENT,
    id_sensor INT NOT NULL,
    fecha_hora TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    motivo VARCHAR(100) NULL,
    gestionada_por_ia BOOLEAN NOT NULL DEFAULT FALSE,
    transcripcion TEXT NULL,
    PRIMARY KEY (id_interaccion),
    KEY ix_interaccion_fecha (fecha_hora),
    KEY ix_interaccion_sensor (id_sensor),
    CONSTRAINT fk_interaccion_sensor FOREIGN KEY (id_sensor)
        REFERENCES sensor (id_sensor)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lectura_sensor (
    id_lectura INT NOT NULL AUTO_INCREMENT,
    id_sensor INT NOT NULL,
    fecha_hora TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    valor DOUBLE NOT NULL,
    unidad VARCHAR(10) NULL,
    PRIMARY KEY (id_lectura),
    KEY ix_lectura_sensor_fecha (id_sensor, fecha_hora),
    CONSTRAINT fk_lectura_sensor FOREIGN KEY (id_sensor)
        REFERENCES sensor (id_sensor)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reconocimiento (
    id_reconocimiento INT NOT NULL AUTO_INCREMENT,
    id_interaccion INT NOT NULL,
    id_persona INT NULL,
    reconocido BOOLEAN NOT NULL,
    confianza DECIMAL(4,3) NULL,
    PRIMARY KEY (id_reconocimiento),
    KEY ix_reconocimiento_inter (id_interaccion),
    KEY ix_reconocimiento_persona (id_persona),
    CONSTRAINT ck_reconocimiento_confianza CHECK (confianza BETWEEN 0 AND 1),
    CONSTRAINT fk_reconocimiento_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_reconocimiento_persona FOREIGN KEY (id_persona)
        REFERENCES persona (id_persona)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS respuesta_ia (
    id_respuesta INT NOT NULL AUTO_INCREMENT,
    id_interaccion INT NOT NULL,
    id_actuador INT NOT NULL,
    texto_respuesta TEXT NOT NULL,
    fecha_hora TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id_respuesta),
    KEY ix_respuesta_ia_inter (id_interaccion),
    KEY ix_respuesta_ia_actuador (id_actuador),
    CONSTRAINT fk_respuesta_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_respuesta_actuador FOREIGN KEY (id_actuador)
        REFERENCES actuador (id_actuador)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS acceso (
    id_acceso INT NOT NULL AUTO_INCREMENT,
    id_interaccion INT NOT NULL,
    id_persona INT NULL,
    segundos_abierta INT NOT NULL DEFAULT 0,
    acceso_concedido BOOLEAN NOT NULL,
    completo BOOLEAN NOT NULL DEFAULT FALSE,
    cierre_exitoso BOOLEAN NOT NULL DEFAULT FALSE,
    hubo_error BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (id_acceso),
    KEY ix_acceso_inter (id_interaccion),
    KEY ix_acceso_persona (id_persona),
    CONSTRAINT ck_acceso_segundos CHECK (segundos_abierta >= 0),
    CONSTRAINT fk_acceso_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_acceso_persona FOREIGN KEY (id_persona)
        REFERENCES persona (id_persona)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activacion_actuador (
    id_activacion INT NOT NULL AUTO_INCREMENT,
    id_actuador INT NOT NULL,
    id_interaccion INT NULL,
    inicio TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fin TIMESTAMP NULL DEFAULT NULL,
    duracion_s INT GENERATED ALWAYS AS (TIMESTAMPDIFF(SECOND, inicio, fin)) STORED,
    PRIMARY KEY (id_activacion),
    KEY ix_activacion_actuador (id_actuador, inicio),
    KEY ix_activacion_interaccion (id_interaccion),
    CONSTRAINT ck_activacion_fechas CHECK (fin IS NULL OR fin >= inicio),
    CONSTRAINT fk_activacion_actuador FOREIGN KEY (id_actuador)
        REFERENCES actuador (id_actuador)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_activacion_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notificacion (
    id_notificacion INT NOT NULL AUTO_INCREMENT,
    id_interaccion INT NOT NULL,
    id_persona INT NOT NULL,
    enviada_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    respuesta VARCHAR(10) NULL,
    respondida_en TIMESTAMP NULL DEFAULT NULL,
    PRIMARY KEY (id_notificacion),
    KEY ix_notificacion_inter (id_interaccion),
    KEY ix_notificacion_persona (id_persona),
    CONSTRAINT ck_notificacion_respuesta
        CHECK (respuesta IN ('abrir', 'ignorar', 'expirado')),
    CONSTRAINT ck_notificacion_fechas
        CHECK (respondida_en IS NULL OR respondida_en >= enviada_en),
    CONSTRAINT fk_notificacion_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_notificacion_persona FOREIGN KEY (id_persona)
        REFERENCES persona (id_persona)
        ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS error_pipeline (
    id_error INT NOT NULL AUTO_INCREMENT,
    id_dispositivo INT NOT NULL,
    id_interaccion INT NULL,
    fecha_hora TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    codigo VARCHAR(20) NOT NULL,
    descripcion TEXT NULL,
    PRIMARY KEY (id_error),
    KEY ix_error_dispositivo (id_dispositivo),
    KEY ix_error_interaccion (id_interaccion),
    KEY ix_error_pipeline_fecha (fecha_hora),
    CONSTRAINT fk_error_dispositivo FOREIGN KEY (id_dispositivo)
        REFERENCES dispositivo (id_dispositivo)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_error_interaccion FOREIGN KEY (id_interaccion)
        REFERENCES interaccion (id_interaccion)
        ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Estado de la puerta que manda el sensor magnetico.
-- El ESP32 inserta una fila cada vez que cambia: abierta = 1 (abierta) o 0 (cerrada).
-- El estado actual es la fila mas reciente:
--   SELECT abierta, fecha_hora FROM puerta ORDER BY fecha_hora DESC, id_puerta DESC LIMIT 1;
CREATE TABLE IF NOT EXISTS puerta (
    id_puerta INT NOT NULL AUTO_INCREMENT,
    id_sensor INT NOT NULL,
    abierta BOOLEAN NOT NULL,
    fecha_hora TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id_puerta),
    KEY ix_puerta_sensor_fecha (id_sensor, fecha_hora),
    CONSTRAINT fk_puerta_sensor FOREIGN KEY (id_sensor)
        REFERENCES sensor (id_sensor)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- PASO 2. Limpieza de la version con trigger (si no existe, no hace nada).
-- Cada cambio se revisa antes de aplicarse, por eso no marca error.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_puerta_abierta;

SET @q = IF(EXISTS (SELECT 1 FROM information_schema.CHECK_CONSTRAINTS
                    WHERE CONSTRAINT_SCHEMA = DATABASE()
                      AND CONSTRAINT_NAME = 'ck_sensor_tipo'),
            'ALTER TABLE sensor DROP CHECK ck_sensor_tipo', 'DO 0');
PREPARE st FROM @q; EXECUTE st; DEALLOCATE PREPARE st;

SET @q = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sensor'
                      AND COLUMN_NAME = 'tipo'),
            'ALTER TABLE sensor DROP COLUMN tipo', 'DO 0');
PREPARE st FROM @q; EXECUTE st; DEALLOCATE PREPARE st;

SET @q = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'interaccion'
                      AND INDEX_NAME = 'ix_interaccion_pendiente'),
            'ALTER TABLE interaccion DROP INDEX ix_interaccion_pendiente', 'DO 0');
PREPARE st FROM @q; EXECUTE st; DEALLOCATE PREPARE st;

SET @q = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'interaccion'
                      AND COLUMN_NAME = 'atendida'),
            'ALTER TABLE interaccion DROP COLUMN atendida', 'DO 0');
PREPARE st FROM @q; EXECUTE st; DEALLOCATE PREPARE st;

-- CHECK viejo que chocaba con la FK de reconocimiento.
SET @q = IF(EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
                    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'reconocimiento'
                      AND CONSTRAINT_NAME = 'ck_reconocimiento_persona'),
            'ALTER TABLE reconocimiento DROP CHECK ck_reconocimiento_persona', 'DO 0');
PREPARE st FROM @q; EXECUTE st; DEALLOCATE PREPARE st;

-- -----------------------------------------------------------------------------
-- PASO 3. Datos iniciales: 4 dispositivos, sus sensores y actuadores.
-- No duplica nada si se corre otra vez.
-- -----------------------------------------------------------------------------
INSERT IGNORE INTO dispositivo (nombre, activo) VALUES
    ('esp32_luz', TRUE),
    ('esp32_voz', TRUE),
    ('esp32_camara', TRUE),
    ('esp32_puerta', TRUE);

INSERT IGNORE INTO sensor (id_dispositivo, nombre, descripcion)
SELECT d.id_dispositivo, s.nombre, s.descripcion
FROM (
    SELECT 'esp32_luz' AS disp, 'luz' AS nombre, 'Fotoresistencia LDR' AS descripcion
    UNION ALL SELECT 'esp32_voz', 'microfono', 'Microfono para platica con el chat'
    UNION ALL SELECT 'esp32_camara', 'camara', 'Camara para deteccion facial'
    UNION ALL SELECT 'esp32_puerta', 'reed_puerta', 'Sensor magnetico de puerta'
) s
JOIN dispositivo d ON d.nombre = s.disp;

INSERT INTO actuador (id_dispositivo, id_sensor_par, tipo)
SELECT d.id_dispositivo, se.id_sensor, a.tipo
FROM (
    SELECT 'esp32_luz' AS disp, 'luz' AS sensor, 'foco' AS tipo
    UNION ALL SELECT 'esp32_voz', 'microfono', 'bocina'
    UNION ALL SELECT 'esp32_camara', 'camara', 'servo'
) a
JOIN dispositivo d ON d.nombre = a.disp
JOIN sensor se ON se.id_dispositivo = d.id_dispositivo AND se.nombre = a.sensor
WHERE NOT EXISTS (
    SELECT 1 FROM actuador x
    WHERE x.id_dispositivo = d.id_dispositivo AND x.tipo = a.tipo
);

-- -----------------------------------------------------------------------------
-- PASO 4. Verificacion: deben salir 14 tablas (incluida puerta) y
-- dispositivos = 4, sensores = 4, actuadores = 3 (o mas si ya tenian datos).
-- -----------------------------------------------------------------------------
SHOW TABLES FROM jarvis;

SELECT
    (SELECT COUNT(*) FROM dispositivo) AS dispositivos,
    (SELECT COUNT(*) FROM sensor)      AS sensores,
    (SELECT COUNT(*) FROM actuador)    AS actuadores;
