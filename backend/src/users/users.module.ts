import { Module } from '@nestjs/common';
import { UsersService } from './users.service';

/** Chưa có API HTTP (màn quản trị làm ở ticket sau); UsersService dùng cho các module sau. */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
