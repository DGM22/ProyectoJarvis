import {
  AutoIncrement,
  Column,
  DataType,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

/**
 * Alerta de seguridad: alguien amenazó en la puerta. Distinta del anillo del
 * timbre: no espera decisión, avisa de inmediato con foto y lo que dijo.
 */
@Table({ tableName: 'security_alerts', underscored: true, timestamps: false })
export class SecurityAlert extends Model {
  @PrimaryKey
  @AutoIncrement
  @Column({ type: DataType.INTEGER })
  declare id: number;

  @Column({ type: DataType.DATE, allowNull: false, defaultValue: DataType.NOW })
  declare occurredAt: Date;

  /** `weapon` | `violence` | `break_in` | `other` (ver threat-detector). */
  @Column({ type: DataType.STRING(32), allowNull: false })
  declare kind: string;

  /** Lo que dijo el visitante (o lo que lo delató). */
  @Column({ type: DataType.TEXT, allowNull: false })
  declare quote: string;

  /** Descripción de Jarvis: quién es, qué hace, qué trae. */
  @Column({ type: DataType.TEXT, allowNull: true })
  declare description: string | null;

  /** `jarvis` (lo reportó el agente) o `keyword` (lo detectó el servidor). */
  @Column({ type: DataType.STRING(16), allowNull: false })
  declare source: string;

  /** Sesión del timbre donde pasó (para no repetir alertas). */
  @Column({ type: DataType.STRING(64), allowNull: true })
  declare sessionKey: string | null;

  /** Foto de la cámara de la puerta (JPEG) tomada al detectar la amenaza. */
  @Column({ type: DataType.BLOB, allowNull: true })
  declare photo: Buffer | null;

  @Column({ type: DataType.DATE, allowNull: true })
  declare acknowledgedAt: Date | null;

  @Column({ type: DataType.INTEGER, allowNull: true })
  declare acknowledgedByPersonId: number | null;
}
