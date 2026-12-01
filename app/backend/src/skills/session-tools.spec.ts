import { isToolAllowedInMode, OWNER_TOOL_NAMES } from './session-tools';

describe('isToolAllowedInMode', () => {
  it('never gives the doorbell visitor an owner tool', () => {
    for (const tool of OWNER_TOOL_NAMES) {
      expect(isToolAllowedInMode(tool, 'doorbell')).toBe(false);
    }
  });

  it('keeps doorbell-only tools away from the app', () => {
    expect(isToolAllowedInMode('call_owner', 'assistant')).toBe(false);
    expect(isToolAllowedInMode('verify_face', 'security')).toBe(false);
  });

  it('gives threat reporting and hang-up only to the doorbell', () => {
    expect(isToolAllowedInMode('report_threat', 'doorbell')).toBe(true);
    expect(isToolAllowedInMode('end_call', 'doorbell')).toBe(true);
    expect(isToolAllowedInMode('report_threat', 'assistant')).toBe(false);
    expect(isToolAllowedInMode('end_call', 'security')).toBe(false);
  });

  it('never lets the visitor look through the camera', () => {
    expect(isToolAllowedInMode('look_at_door', 'assistant')).toBe(true);
    expect(isToolAllowedInMode('look_at_door', 'doorbell')).toBe(false);
  });

  it('rejects tools that are not on any list', () => {
    expect(isToolAllowedInMode('kb_save_fact', 'assistant')).toBe(false);
    expect(isToolAllowedInMode('kb_save_fact', 'doorbell')).toBe(false);
  });
});
