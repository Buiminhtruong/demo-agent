import { decodeEntries, planReplay } from './event-log';

describe('planReplay', () => {
  it('no lastEventId (first connection) → nothing to replay', () => {
    expect(planReplay({ lastEventId: undefined, latest: 5, oldest: 1 })).toEqual({ kind: 'none' });
  });

  it('up to date → nothing to replay', () => {
    expect(planReplay({ lastEventId: 5, latest: 5, oldest: 1 })).toEqual({ kind: 'none' });
    expect(planReplay({ lastEventId: 0, latest: 0, oldest: null })).toEqual({ kind: 'none' });
  });

  it('behind, next event still kept → replay from lastEventId + 1', () => {
    expect(planReplay({ lastEventId: 2, latest: 5, oldest: 1 })).toEqual({
      kind: 'replay',
      from: 3,
    });
  });

  it('boundary: the oldest kept event is exactly the next one → replay', () => {
    expect(planReplay({ lastEventId: 2, latest: 5, oldest: 3 })).toEqual({
      kind: 'replay',
      from: 3,
    });
  });

  it('boundary: the next event was trimmed (oldest = lastEventId + 2) → reset', () => {
    expect(planReplay({ lastEventId: 2, latest: 5, oldest: 4 })).toEqual({ kind: 'reset' });
  });

  it('log expired (no entries left) while behind → reset', () => {
    expect(planReplay({ lastEventId: 2, latest: 5, oldest: null })).toEqual({ kind: 'reset' });
  });

  it('lastEventId ahead of the server (counter lost or expired) → reset', () => {
    expect(planReplay({ lastEventId: 9, latest: 5, oldest: 1 })).toEqual({ kind: 'reset' });
    expect(planReplay({ lastEventId: 3, latest: 0, oldest: null })).toEqual({ kind: 'reset' });
  });
});

describe('decodeEntries', () => {
  it('turns stream entries into envelopes in order', () => {
    expect(
      decodeEntries([
        ['3-0', ['e', 'message:new', 'd', '{"a":1}', 't', '2026-12-18T00:00:00.000Z']],
        ['4-0', ['e', 'post:new', 'd', '{}', 't', '2026-12-18T00:00:01.000Z']],
      ]),
    ).toEqual([
      { id: 3, event: 'message:new', data: { a: 1 }, at: '2026-12-18T00:00:00.000Z' },
      { id: 4, event: 'post:new', data: {}, at: '2026-12-18T00:00:01.000Z' },
    ]);
  });

  it('skips a malformed entry instead of failing the whole replay', () => {
    expect(
      decodeEntries([
        ['3-0', ['e', 'message:new', 'd', 'not json', 't', 'x']],
        ['4-0', ['e', 'unknown:event', 'd', '{}', 't', 'x']],
        ['5-0', ['e', 'message:new', 'd', '{}', 't', 'x']],
      ]).map((e) => e.id),
    ).toEqual([5]);
  });

  it('empty list → empty', () => {
    expect(decodeEntries([])).toEqual([]);
  });
});
