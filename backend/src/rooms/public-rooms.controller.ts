import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { OptionalJwtGuard } from '../auth/optional-jwt.guard';
import { User } from '../users/user.entity';
import {
  parseSearchQuery,
  RoomDetailDto,
  SearchRoomsResult,
} from './dto/search-rooms.dto';
import { ParseRoomIdPipe } from './room-id.pipe';
import { RoomSearchService } from './room-search.service';

// API công khai: ai cũng gọi được, không cần đăng nhập.
@Controller('rooms')
export class PublicRoomsController {
  constructor(private readonly search: RoomSearchService) {}

  @Get()
  list(@Query() raw: Record<string, unknown>): Promise<SearchRoomsResult> {
    return this.search.search(parseSearchQuery(raw));
  }

  // Token hợp lệ thì biết người xem (chủ phòng/admin xem được phòng bị ẩn,
  // tenant có canBook); không có/hỏng/tài khoản bị khoá thì coi như khách.
  @Get(':id')
  @UseGuards(OptionalJwtGuard)
  detail(
    @Param('id', ParseRoomIdPipe) id: number,
    @CurrentUser() viewer: User | undefined,
  ): Promise<RoomDetailDto> {
    return this.search.detail(id, viewer ?? null);
  }
}
