import { LightService } from './light.service';

describe('LightService', () => {
  it('sends the current state when a light connects', () => {
    const service = new LightService();
    const sent: boolean[] = [];
    service.attach(3, (on) => sent.push(on) > 0);
    expect(sent).toEqual([false]);
  });

  it('turns on with the first call and off after the last one', () => {
    const service = new LightService();
    const sent: boolean[] = [];
    service.attach(3, (on) => sent.push(on) > 0);

    service.callStarted('dev-1-1');
    service.callStarted('dev-2-2');
    service.callEnded('dev-1-1');
    expect(service.isOn()).toBe(true);
    service.callEnded('dev-2-2');

    expect(sent).toEqual([false, true, false]);
    expect(service.isOn()).toBe(false);
  });

  it('ignores the end of a call it never saw', () => {
    const service = new LightService();
    const sent: boolean[] = [];
    service.attach(3, (on) => sent.push(on) > 0);
    service.callEnded('dev-9-9');
    expect(sent).toEqual([false]);
  });

  it('does not drop a newer connection when an old one detaches', () => {
    const service = new LightService();
    const old = jest.fn(() => true);
    const current = jest.fn(() => true);
    service.attach(3, old);
    service.attach(3, current);
    service.detach(3, old);

    service.callStarted('dev-1-1');
    expect(current).toHaveBeenLastCalledWith(true);
    expect(old).not.toHaveBeenCalledWith(true);
  });
});
