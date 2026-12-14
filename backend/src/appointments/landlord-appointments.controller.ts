import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { User } from '../users/user.entity';
import { ParseAppointmentIdPipe } from './appointment-id.pipe';
import { AppointmentsService } from './appointments.service';
import {
  AcceptAppointmentResult,
  DeclineAppointmentDto,
  LandlordAppointmentDto,
  RescheduleAppointmentDto,
} from './dto/appointment.dto';

// API của chủ trọ: chỉ lịch hẹn của phòng mình.
@Controller('landlord/appointments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('landlord')
export class LandlordAppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  list(
    @CurrentUser() user: User,
    @Query('tab') tab: unknown,
  ): Promise<LandlordAppointmentDto[]> {
    return this.appointments.listForLandlord(user.id, tab);
  }

  @Get('pending-count')
  pendingCount(@CurrentUser() user: User): Promise<{ count: number }> {
    return this.appointments.pendingCount(user.id);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
  ): Promise<AcceptAppointmentResult> {
    return this.appointments.accept(user.id, id);
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  decline(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
    @Body() dto: DeclineAppointmentDto,
  ): Promise<LandlordAppointmentDto> {
    return this.appointments.decline(user.id, id, dto.reason);
  }

  @Post(':id/reschedule')
  @HttpCode(HttpStatus.OK)
  reschedule(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
    @Body() dto: RescheduleAppointmentDto,
  ): Promise<LandlordAppointmentDto> {
    return this.appointments.reschedule(user.id, id, dto.proposedAt);
  }
}
