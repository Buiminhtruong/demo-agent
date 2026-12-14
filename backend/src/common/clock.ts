import { Global, Injectable, Module } from '@nestjs/common';

// Nguồn "bây giờ" duy nhất cho nghiệp vụ có giờ (lịch hẹn). Test thay bằng giờ cố
// định qua overrideProvider(Clock), không phụ thuộc giờ thật của máy.
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

@Global()
@Module({ providers: [Clock], exports: [Clock] })
export class ClockModule {}
