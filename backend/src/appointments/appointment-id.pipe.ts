import { Injectable, NotFoundException, PipeTransform } from '@nestjs/common';

export const APPOINTMENT_NOT_FOUND = 'Không tìm thấy lịch hẹn';

const MAX_INT = 2_147_483_647;

// id trên URL không phải số nguyên dương hợp lệ → 404 (như lịch không tồn tại).
@Injectable()
export class ParseAppointmentIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    if (!/^\d{1,10}$/.test(value)) {
      throw new NotFoundException(APPOINTMENT_NOT_FOUND);
    }
    const id = Number(value);
    if (id < 1 || id > MAX_INT) {
      throw new NotFoundException(APPOINTMENT_NOT_FOUND);
    }
    return id;
  }
}
