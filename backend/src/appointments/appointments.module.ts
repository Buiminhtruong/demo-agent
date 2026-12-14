import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RoomPhoto } from '../rooms/room-photo.entity';
import { Room } from '../rooms/room.entity';
import { AppointmentsCoreModule } from './appointments-core.module';
import { AppointmentsService } from './appointments.service';
import { LandlordAppointmentsController } from './landlord-appointments.controller';
import { TenantAppointmentsController } from './tenant-appointments.controller';

@Module({
  imports: [AppointmentsCoreModule, TypeOrmModule.forFeature([Room, RoomPhoto])],
  controllers: [TenantAppointmentsController, LandlordAppointmentsController],
  providers: [AppointmentsService],
})
export class AppointmentsModule {}
