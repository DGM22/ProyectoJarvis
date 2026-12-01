import { BadRequestException } from '@nestjs/common';
import { VisitorRulesService } from './visitor-rules.service';
import type { AppSetting } from './models/app-setting.model';

function service(stored?: unknown): VisitorRulesService {
  const model = {
    findByPk: jest
      .fn()
      .mockResolvedValue(stored === undefined ? null : { value: stored }),
    upsert: jest.fn().mockResolvedValue(undefined),
  };
  return new VisitorRulesService(model as unknown as typeof AppSetting);
}

describe('VisitorRulesService', () => {
  it('requires reason and instruction', () => {
    expect(() =>
      service().validate([{ reason: 'Paquete', instruction: '' }]),
    ).toThrow(BadRequestException);
  });

  it('builds doorbell instructions only from enabled rules', async () => {
    const rules = service([
      {
        id: 'a',
        reason: 'Dejar un paquete de Amazon',
        instruction: 'Que lo deje en la caja',
        enabled: true,
      },
      {
        id: 'b',
        reason: 'Vender algo',
        instruction: 'Que no gracias',
        enabled: false,
      },
    ]);
    const text = await rules.buildDoorbellInstructions();
    expect(text).toContain('Dejar un paquete de Amazon');
    expect(text).toContain('Que lo deje en la caja');
    expect(text).not.toContain('Vender algo');
    expect(text).toContain('nunca te autorizan a abrir la puerta');
  });

  it('returns nothing when there are no active rules', async () => {
    expect(await service([]).buildDoorbellInstructions()).toBeUndefined();
  });

  it('survives a corrupt stored value', async () => {
    expect(await service('basura').list()).toEqual([]);
  });
});
