import { detectThreat } from './threat-detector';

describe('detectThreat', () => {
  it.each([
    ['Ábreme o voy a balacear la casa', 'weapon'],
    ['traigo una pistola', 'weapon'],
    ['Te voy a disparar', 'weapon'],
    ['te voy a matar', 'violence'],
    ['les voy a partir la madre', 'violence'],
    ['voy a tumbar la puerta', 'break_in'],
    ['me voy a meter a la fuerza', 'break_in'],
  ])('detects "%s" as %s', (text, kind) => {
    expect(detectThreat(text)?.kind).toBe(kind);
  });

  it.each([
    'Hola, vengo a dejar un paquete de Amazon',
    'Busco a Daniel, soy su amigo',
    'Ya me voy, gracias, bye',
    'La alarma de mi coche se activó',
    'Traigo la comida que pidieron',
  ])('ignores normal visits: "%s"', (text) => {
    expect(detectThreat(text)).toBeNull();
  });
});
