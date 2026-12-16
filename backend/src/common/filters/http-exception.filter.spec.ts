import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown) {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }),
  } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0] as number, body: res.json.mock.calls[0][0] };
}

describe('HttpExceptionFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('404 → { code: NOT_FOUND, message }', () => {
    const { status, body } = run(new NotFoundException('Cannot GET /khong-co'));
    expect(status).toBe(404);
    expect(body).toEqual({ code: 'NOT_FOUND', message: 'Cannot GET /khong-co' });
  });

  it('400 → VALIDATION, gộp danh sách message thành một câu', () => {
    const { status, body } = run(new BadRequestException(['name is empty', 'code is too long']));
    expect(status).toBe(400);
    expect(body).toEqual({ code: 'VALIDATION', message: 'name is empty, code is too long' });
  });

  it('401 → UNAUTHORIZED, 403 → FORBIDDEN', () => {
    expect(run(new UnauthorizedException()).body.code).toBe('UNAUTHORIZED');
    expect(run(new ForbiddenException()).body.code).toBe('FORBIDDEN');
  });

  it('503 → SERVICE_UNAVAILABLE giữ nguyên message', () => {
    const { status, body } = run(new ServiceUnavailableException('Database unavailable'));
    expect(status).toBe(503);
    expect(body).toEqual({ code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' });
  });

  it('HttpException mã khác (vd 409) → INTERNAL, giữ mã HTTP', () => {
    const { status, body } = run(new HttpException('Conflict', 409));
    expect(status).toBe(409);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Conflict' });
  });

  it('lỗi thường → 500 INTERNAL, không lộ stack hay message gốc', () => {
    const { status, body } = run(new Error('secret db password in stack'));
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error' });
    expect(body).not.toHaveProperty('stack');
  });
});
