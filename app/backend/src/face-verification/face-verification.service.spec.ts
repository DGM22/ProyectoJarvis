import type { ConfigService } from '@nestjs/config';
import type {
  CameraHubService,
  CapturedFrame,
} from '../devices/camera-hub.service';
import type {
  HouseholdService,
  MemberFacePhoto,
} from '../household/household.service';
import type {
  FaceAnalysis,
  FaceComparer,
  FrameAnalysis,
} from './face-comparer';
import { FaceVerificationService } from './face-verification.service';

const BURST: CapturedFrame[] = [0, 1, 2, 3].map((i) => ({
  deviceId: 7,
  jpeg: Buffer.from([0xff, 0xd8, i]),
  at: Date.parse('2026-10-14T18:00:00Z') + i * 400,
}));

function person(
  memberId: number,
  name: string,
  role: MemberFacePhoto['role'] = 'owner',
): MemberFacePhoto {
  return { memberId, name, role, photo: Buffer.from(`ref-${memberId}`) };
}

/** Un frame con una cara: similitud contra cada referencia y giro. */
function face(similarities: number[], yaw: number, width = 110): FrameAnalysis {
  return { faces: 1, width, widths: [width], yaw, similarities };
}

/** La persona 0 de frente y luego girando la cabeza (pasa la prueba de vida). */
const LIVE_OWNER: FrameAnalysis[] = [
  face([80], 0),
  face([78], 0.05),
  face([62], 0.25),
  face([55], 0.4),
];

function setup(options: {
  configured?: boolean;
  supportsLiveness?: boolean;
  people?: MemberFacePhoto[];
  burst?: CapturedFrame[];
  frames?: FrameAnalysis[] | Error;
  referencesWithFace?: boolean[];
}) {
  const people = options.people ?? [person(1, 'Daniel')];
  const analyze = jest.fn((): Promise<FaceAnalysis> => {
    if (options.frames instanceof Error) {
      return Promise.reject(options.frames);
    }
    return Promise.resolve({
      referencesWithFace: options.referencesWithFace ?? people.map(() => true),
      frames: options.frames ?? LIVE_OWNER,
    });
  });
  const comparer: FaceComparer = {
    configured: options.configured ?? true,
    threshold: 50,
    supportsLiveness: options.supportsLiveness ?? true,
    analyze,
  };
  const captureBurst = jest.fn(() => Promise.resolve(options.burst ?? BURST));
  const service = new FaceVerificationService(
    comparer,
    { captureBurst } as unknown as CameraHubService,
    {
      listFacePhotos: () => Promise.resolve(people),
    } as unknown as HouseholdService,
    { get: () => undefined } as unknown as ConfigService,
  );
  return { service, analyze, captureBurst };
}

describe('FaceVerificationService', () => {
  it('is unavailable when the provider is not configured', async () => {
    const { service, captureBurst } = setup({ configured: false });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'unavailable',
    });
    expect(captureBurst).not.toHaveBeenCalled();
  });

  it('needs at least one reference photo', async () => {
    const { service, captureBurst } = setup({ people: [] });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'no_reference',
    });
    expect(captureBurst).not.toHaveBeenCalled();
  });

  it('reports no_camera when the burst is empty', async () => {
    const { service, analyze } = setup({ burst: [] });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'no_camera',
    });
    expect(analyze).not.toHaveBeenCalled();
  });

  it('matches a live person with several frames over the threshold', async () => {
    const { service } = setup({
      people: [person(1, 'Daniel'), person(2, 'Ana', 'resident')],
      frames: [
        face([20, 81], 0),
        face([22, 79], 0.1),
        face([18, 60], 0.35),
        face([15, 45], 0.45),
      ],
    });

    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'match',
      personName: 'Ana',
      personId: 2,
      role: 'resident',
      similarity: 81,
      liveness: 'passed',
      cameraDeviceId: 7,
    });
  });

  it('flags a photo: the face matches but never turns', async () => {
    const { service } = setup({
      frames: [
        face([80], 0),
        face([81], 0.04),
        face([79], -0.06),
        face([80], 0.08),
      ],
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'liveness_failed',
    });
  });

  it('ignores head turns from someone else (photo + own head trick)', async () => {
    const { service } = setup({
      // Foto del dueño de frente, luego otra persona gira la cabeza.
      frames: [
        face([82], 0),
        face([80], 0.02),
        face([12], 0.4),
        face([8], -0.4),
      ],
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'liveness_failed',
    });
  });

  it('never opens for a single matching frame', async () => {
    const { service } = setup({
      frames: [
        face([80], 0),
        face([30], 0.3),
        face([20], 0.4),
        face([25], -0.2),
      ],
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'no_match',
    });
  });

  it('refuses when more than one face appears (tailgating)', async () => {
    const { service } = setup({
      // Alguien justo detrás: su cara mide 70% de la principal.
      frames: [
        ...LIVE_OWNER.slice(0, 3),
        { ...face([70], 0.3), faces: 2, widths: [110, 77] },
      ],
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'multiple_faces',
    });
  });

  it('ignores a small face far behind (passer-by on the street)', async () => {
    const { service } = setup({
      frames: LIVE_OWNER.map((frame) => ({
        ...frame,
        faces: 2,
        widths: [110, 25],
      })),
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'match',
    });
  });

  it('asks to come closer when the face is too small', async () => {
    const { service } = setup({
      frames: LIVE_OWNER.map((frame) => ({ ...frame, width: 40 })),
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'no_face',
    });
  });

  it('rejects a face below the threshold without naming anyone', async () => {
    const { service } = setup({
      frames: [face([40], 0), face([45], 0.3), face([42], -0.2), face([44], 0)],
    });
    const result = await service.verifyPerson('s1');
    expect(result).toMatchObject({ status: 'no_match', similarity: 45 });
    expect(result.personName).toBeUndefined();
  });

  it('reports unsupported liveness for providers that cannot measure it', async () => {
    const { service } = setup({
      supportsLiveness: false,
      frames: [
        { faces: 1, width: null, widths: [], yaw: null, similarities: [95] },
        { faces: 1, width: null, widths: [], yaw: null, similarities: [94] },
      ],
    });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'match',
      liveness: 'unsupported',
    });
  });

  it('is unavailable when the analysis fails', async () => {
    const { service } = setup({ frames: new Error('faceid down') });
    await expect(service.verifyPerson('s1')).resolves.toMatchObject({
      status: 'unavailable',
    });
  });

  it('has no attempt limit: it keeps scanning after many rejections', async () => {
    const { service } = setup({
      frames: [face([20], 0), face([22], 0.3)],
    });
    for (let i = 0; i < 25; i += 1) {
      await expect(service.verifyPerson('s1')).resolves.toMatchObject({
        status: 'no_match',
      });
    }
  });

  describe('verifyAppUser (abrir desde el celular)', () => {
    const PHONE = [Buffer.from([0xff, 0xd8, 1]), Buffer.from([0xff, 0xd8, 2])];

    it('compares only against the session user and never uses the door camera', async () => {
      const { service, analyze, captureBurst } = setup({
        people: [person(1, 'Daniel'), person(2, 'María', 'resident')],
      });
      await expect(
        service.verifyAppUser('app:1', 2, PHONE),
      ).resolves.toMatchObject({ status: 'match', personId: 2 });
      expect(captureBurst).not.toHaveBeenCalled();
      expect(analyze).toHaveBeenCalledWith([Buffer.from('ref-2')], PHONE);
    });

    it('opens with a still, frontal face: no head turn needed in the app', async () => {
      const { service } = setup({
        frames: [face([80], 0), face([81], 0.02), face([79], -0.01)],
      });
      await expect(
        service.verifyAppUser('app:1', 1, PHONE),
      ).resolves.toMatchObject({ status: 'match', liveness: 'unsupported' });
    });

    it('refuses when the session user has no reference photo', async () => {
      const { service, analyze } = setup({ people: [person(1, 'Daniel')] });
      await expect(
        service.verifyAppUser('app:9', 9, PHONE),
      ).resolves.toMatchObject({ status: 'no_reference' });
      expect(analyze).not.toHaveBeenCalled();
    });

    it('refuses another face than the session user', async () => {
      const { service } = setup({
        frames: [face([20], 0), face([25], 0.3), face([22], 0.5)],
      });
      await expect(
        service.verifyAppUser('app:1', 1, PHONE),
      ).resolves.toMatchObject({ status: 'no_match' });
    });

    it('has no attempt limit in the app either', async () => {
      const { service } = setup({ frames: [face([10], 0), face([10], 0.4)] });
      for (let i = 0; i < 25; i += 1) {
        await expect(
          service.verifyAppUser('app:1', 1, PHONE),
        ).resolves.toMatchObject({ status: 'no_match' });
      }
    });
  });
});
