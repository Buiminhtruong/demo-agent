import { loadConfig } from './app-config';

describe('loadConfig', () => {
  it('dùng giá trị mặc định cho dev khi thiếu biến môi trường', () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      databaseUrl: 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu',
      corsOrigins: ['http://localhost:8081'],
    });
  });

  it('đọc PORT, DATABASE_URL, CORS_ORIGINS (nhiều origin cách nhau dấu phẩy)', () => {
    const config = loadConfig({
      PORT: '4000',
      DATABASE_URL: 'postgresql://u:p@db:5432/x',
      CORS_ORIGINS: 'http://localhost:8081, http://localhost:19006',
    });
    expect(config).toEqual({
      port: 4000,
      databaseUrl: 'postgresql://u:p@db:5432/x',
      corsOrigins: ['http://localhost:8081', 'http://localhost:19006'],
    });
  });

  it('báo lỗi khi PORT không phải số hợp lệ', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });

  it('báo lỗi khi DATABASE_URL không phải postgresql://', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });
});
