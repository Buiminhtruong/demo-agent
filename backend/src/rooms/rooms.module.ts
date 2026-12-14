import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsCoreModule } from '../appointments/appointments-core.module';
import { District } from '../locations/district.entity';
import { Province } from '../locations/province.entity';
import { MyRoomsController } from './my-rooms.controller';
import { MyRoomsService } from './my-rooms.service';
import { PhotoStorageService } from './photo-storage.service';
import { PublicRoomsController } from './public-rooms.controller';
import { RoomPhoto } from './room-photo.entity';
import { RoomSearchService } from './room-search.service';
import { Room } from './room.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Room, RoomPhoto, Province, District]),
    AppointmentsCoreModule,
  ],
  controllers: [MyRoomsController, PublicRoomsController],
  providers: [MyRoomsService, PhotoStorageService, RoomSearchService],
  exports: [MyRoomsService],
})
export class RoomsModule {}
