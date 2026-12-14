import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentEvent } from './appointment-event.entity';
import { AppointmentLifecycleService } from './appointment-lifecycle.service';
import { Appointment } from './appointment.entity';

// Bảng lịch hẹn + thao tác dùng chung (huỷ lịch mở, đếm lịch chờ). RoomsModule
// và AppointmentsModule đều import module này.
@Module({
  imports: [TypeOrmModule.forFeature([Appointment, AppointmentEvent])],
  providers: [AppointmentLifecycleService],
  exports: [AppointmentLifecycleService, TypeOrmModule],
})
export class AppointmentsCoreModule {}
