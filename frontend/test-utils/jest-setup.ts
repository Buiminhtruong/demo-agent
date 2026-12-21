// No network in tests: every realtime connection goes to the in-memory fake socket.
jest.mock('socket.io-client', () => ({
  io: jest.requireActual('./fake-socket').fakeIo,
}));
