import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from './appointments/appointments.module';
import { AuthModule } from './auth/auth.module';
import { ClockModule } from './common/clock';
import { typeOrmOptions } from './database.config';
import { HealthController } from './health.controller';
import { LocationsModule } from './locations/locations.module';
import { RoomsModule } from './rooms/rooms.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: typeOrmOptions }),
    ClockModule,
    LocationsModule,
    UsersModule,
    AuthModule,
    RoomsModule,
    AppointmentsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
