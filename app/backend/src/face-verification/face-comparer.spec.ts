import type { ConfigService } from '@nestjs/config';
import {
  createFaceComparer,
  LocalFaceComparer,
  RekognitionFaceComparer,
} from './face-comparer';

function config(values: Record<string, unknown>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('createFaceComparer', () => {
  it('uses the local faceid service by default', () => {
    const comparer = createFaceComparer(config({ 'face.localThreshold': 42 }));
    expect(comparer).toBeInstanceOf(LocalFaceComparer);
    expect(comparer.threshold).toBe(42);
  });

  it('uses Rekognition with its own threshold when asked', () => {
    const comparer = createFaceComparer(
      config({ 'face.provider': 'rekognition', 'aws.faceMatchThreshold': 92 }),
    );
    expect(comparer).toBeInstanceOf(RekognitionFaceComparer);
    expect(comparer.threshold).toBe(92);
    expect(comparer.supportsLiveness).toBe(false);
  });
});

describe('LocalFaceComparer', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('posts references and frames to /analyze and maps the response', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          references: [{ faceFound: true }],
          frames: [
            {
              faces: 1,
              width: 110,
              widths: [110],
              yaw: 0.2,
              similarities: [67.97],
            },
          ],
        }),
    });
    global.fetch = fetchMock;
    const comparer = new LocalFaceComparer(
      config({ 'face.serviceUrl': 'http://faceid:8766/', 'face.token': 't0k' }),
    );

    const result = await comparer.analyze(
      [Buffer.from('ref')],
      [Buffer.from('f1'), Buffer.from('f2')],
    );

    expect(comparer.supportsLiveness).toBe(true);
    expect(result).toEqual({
      referencesWithFace: [true],
      frames: [
        {
          faces: 1,
          width: 110,
          widths: [110],
          yaw: 0.2,
          similarities: [67.97],
        },
      ],
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://faceid:8766/analyze');
    expect(init.headers).toEqual({ Authorization: 'Bearer t0k' });
    const body = init.body as FormData;
    expect(body.getAll('reference')).toHaveLength(1);
    expect(body.getAll('frame')).toHaveLength(2);
  });

  it('throws when the service fails, so verification reports unavailable', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.resolve('models not loaded'),
    });
    const comparer = new LocalFaceComparer(config({}));

    await expect(
      comparer.analyze([Buffer.from('a')], [Buffer.from('b')]),
    ).rejects.toThrow('faceid responded 503');
  });
});
