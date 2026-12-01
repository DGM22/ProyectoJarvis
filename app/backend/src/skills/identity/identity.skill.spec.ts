import type { ConfigService } from '@nestjs/config';
import type { DoorService } from '../../door/door.service';
import type {
  FaceVerificationService,
  FaceVerificationResult,
} from '../../face-verification/face-verification.service';
import type { InteractionsService } from '../../home/interactions.service';
import type { ToolExecutionContext } from '../skill.interface';
import { IdentitySkill } from './identity.skill';

function setup(
  result: FaceVerificationResult,
  door: { deviceId?: number | null; opens?: boolean } = {},
) {
  const verifyPerson = jest.fn(() => Promise.resolve(result));
  const recordRecognition = jest.fn(() => Promise.resolve());
  const recordDoorOpened = jest.fn(() => Promise.resolve());
  const open = jest.fn(() => door.opens ?? true);
  const skill = new IdentitySkill(
    { verifyPerson } as unknown as FaceVerificationService,
    { recordRecognition, recordDoorOpened } as unknown as InteractionsService,
    {
      resolveDeviceId: () => (door.deviceId === undefined ? 1 : door.deviceId),
      open,
    } as unknown as DoorService,
    {
      get: (key: string) => (key === 'door.openMs' ? 4000 : undefined),
    } as unknown as ConfigService,
  );
  return { skill, recordDoorOpened, open };
}

const DOORBELL: ToolExecutionContext = {
  channel: 'device',
  sessionKey: 'dev-1-1',
  mode: 'doorbell',
};

const MATCH: FaceVerificationResult = {
  status: 'match',
  personName: 'Ana',
  personId: 2,
  role: 'resident',
  similarity: 97.5,
  threshold: 90,
  liveness: 'passed',
};

describe('IdentitySkill', () => {
  it('opens the door when a resident face matches', async () => {
    const { skill, recordDoorOpened, open } = setup(MATCH);

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(open).toHaveBeenCalledWith(1, 4000);
    expect(recordDoorOpened).toHaveBeenCalledWith('dev-1-1', 2, 4000, 1);
    expect(output).toMatchObject({
      status: 'match',
      accessGranted: true,
      doorOpened: true,
    });
  });

  it('never tells the model the similarity or the threshold', async () => {
    const { skill } = setup(MATCH);
    const output = await skill.execute('verify_face', {}, DOORBELL);
    expect(output).not.toHaveProperty('similarity');
    expect(output).not.toHaveProperty('threshold');
    expect(output).not.toHaveProperty('personId');
  });

  it('does not open for a match without liveness (e.g. Rekognition)', async () => {
    const { skill, open } = setup({ ...MATCH, liveness: 'unsupported' });

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(open).not.toHaveBeenCalled();
    expect(output).toMatchObject({ accessGranted: false, doorOpened: false });
  });

  it('does not open when liveness fails', async () => {
    const { skill, open } = setup({
      status: 'liveness_failed',
      similarity: 80,
      threshold: 50,
      liveness: 'failed',
    });

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(open).not.toHaveBeenCalled();
    expect(output).toMatchObject({
      status: 'liveness_failed',
      doorOpened: false,
    });
  });

  it('does not open the door for a recognized guest', async () => {
    const { skill, open } = setup({ ...MATCH, role: 'guest' });

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(open).not.toHaveBeenCalled();
    expect(output).toMatchObject({ accessGranted: false, doorOpened: false });
  });

  it('does not open the door without a match', async () => {
    const { skill, recordDoorOpened, open } = setup({
      status: 'no_match',
      similarity: 60,
      threshold: 90,
    });

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(open).not.toHaveBeenCalled();
    expect(recordDoorOpened).not.toHaveBeenCalled();
    expect(output).toMatchObject({ status: 'no_match', doorOpened: false });
  });

  it('reports doorOpened false when the device is gone', async () => {
    const { skill, recordDoorOpened } = setup(MATCH, { deviceId: null });

    const output = await skill.execute('verify_face', {}, DOORBELL);

    expect(recordDoorOpened).not.toHaveBeenCalled();
    expect(output).toMatchObject({ status: 'match', doorOpened: false });
  });

  it('refuses to run outside the doorbell', async () => {
    const { skill } = setup(MATCH);
    await expect(
      skill.execute(
        'verify_face',
        {},
        { ...DOORBELL, channel: 'web', mode: 'assistant' },
      ),
    ).rejects.toThrow('only available from the doorbell');
  });
});
