import {
  CLOSE_CONFIRM_MS,
  CLOSE_GRACE_MS,
  DoorService,
  type DoorCommand,
} from './door.service';

function setup(options: { online?: boolean } = {}) {
  const service = new DoorService();
  const sent: DoorCommand[] = [];
  service.attach(1, 'dev-1-1', (command) => {
    sent.push(command);
    return options.online ?? true;
  });
  const alerts = jest.fn();
  service.addAlertListener(alerts);
  return { service, sent, alerts };
}

describe('DoorService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends door.open and marks the door open', () => {
    const { service, sent } = setup();

    expect(service.open(1, 4000)).toBe(true);

    expect(sent).toEqual([{ type: 'door.open', holdMs: 4000 }]);
    expect(service.status(1)).toMatchObject({
      state: 'open',
      lastOpenedAt: expect.any(String),
    });
  });

  it('accepts the close reported by the firmware without alerting', async () => {
    const { service, sent, alerts } = setup();
    service.report(1, 'closed', 'servo');
    service.open(1, 4000);
    service.report(1, 'open', 'servo');

    service.report(1, 'closed', 'servo');
    await jest.advanceTimersByTimeAsync(
      4000 + CLOSE_GRACE_MS + CLOSE_CONFIRM_MS,
    );

    expect(sent).toEqual([{ type: 'door.open', holdMs: 4000 }]);
    expect(alerts).not.toHaveBeenCalled();
    expect(service.status(1)).toMatchObject({
      state: 'closed',
      confirmed: true,
    });
  });

  it('forces door.close and alerts when the door never confirms the close', async () => {
    const { service, sent, alerts } = setup();
    service.report(1, 'open', 'servo');
    service.open(1, 4000);

    await jest.advanceTimersByTimeAsync(
      4000 + CLOSE_GRACE_MS + CLOSE_CONFIRM_MS,
    );

    expect(sent.at(-1)).toEqual({ type: 'door.close' });
    expect(alerts).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'not_closed', deviceId: 1 }),
    );
  });

  it('secure() verifies when the device reports the close', async () => {
    const { service, sent } = setup();
    service.report(1, 'open', 'servo');

    const pending = service.secure(1);
    service.report(1, 'closed', 'servo');

    await expect(pending).resolves.toMatchObject({
      closeSent: true,
      verifiedClosed: true,
    });
    expect(sent).toEqual([{ type: 'door.close' }]);
  });

  it('secure() does nothing when the door is already confirmed closed', async () => {
    const { service, sent } = setup();
    service.report(1, 'closed', 'servo');

    await expect(service.secure(1)).resolves.toMatchObject({
      closeSent: false,
      verifiedClosed: true,
    });
    expect(sent).toEqual([]);
  });

  it('never claims a verified close for firmware that does not report state', async () => {
    const { service } = setup();

    const pending = service.secure(1);
    await jest.advanceTimersByTimeAsync(CLOSE_CONFIRM_MS);

    await expect(pending).resolves.toMatchObject({
      closeSent: true,
      verifiedClosed: false,
      status: { state: 'closed', confirmed: false },
    });
  });

  it('prefers the contact sensor over the servo position', () => {
    const { service } = setup();
    service.report(1, 'open', 'contact');
    service.report(1, 'closed', 'servo');

    expect(service.status(1)).toMatchObject({
      state: 'open',
      source: 'contact',
    });
  });

  it('only routes to the dedicated door detector', () => {
    const { service } = setup();
    // La placa del timbre (id 1) está registrada pero no es el detector.
    expect(service.resolveDeviceId('dev-1-1')).toBeNull();

    service.attach(5, 'dev-5-9', () => true, true);

    expect(service.resolveDeviceId('dev-1-1')).toBe(5);
    expect(service.resolveDeviceId(null)).toBe(5);
    service.detach(5, 'dev-5-9');
    expect(service.resolveDeviceId(null)).toBeNull();
  });

  it('ignores a detach from a replaced connection', () => {
    const { service } = setup();
    service.attach(1, 'dev-1-2', () => true);

    service.detach(1, 'dev-1-1');

    expect(service.status(1)).not.toBeNull();
  });
});
