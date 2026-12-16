import { Module } from '@nestjs/common';
import { PermissionsModule } from '../permissions/permissions.module';
import { UsersService } from './users.service';

/** Chưa có API HTTP (màn quản trị làm ở ticket sau); UsersService dùng cho các module sau. */
@Module({
  imports: [PermissionsModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
