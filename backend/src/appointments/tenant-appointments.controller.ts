import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { User } from '../users/user.entity';
import { ParseAppointmentIdPipe } from './appointment-id.pipe';
import { AppointmentsService } from './appointments.service';
import { CreateAppointmentDto, TenantAppointmentDto } from './dto/appointment.dto';

// API của người thuê: đặt lịch, xem "Lịch hẹn của tôi", huỷ / trả lời giờ mới.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('tenant')
export class TenantAppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Post('appointments')
  create(
    @CurrentUser() user: User,
    @Body() dto: CreateAppointmentDto,
  ): Promise<TenantAppointmentDto> {
    return this.appointments.create(user.id, dto);
  }

  @Get('my/appointments')
  list(@CurrentUser() user: User): Promise<TenantAppointmentDto[]> {
    return this.appointments.listForTenant(user.id);
  }

  @Post('appointments/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
  ): Promise<TenantAppointmentDto> {
    return this.appointments.tenantAction(user.id, id, 'cancel');
  }

  @Post('appointments/:id/accept-reschedule')
  @HttpCode(HttpStatus.OK)
  acceptReschedule(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
  ): Promise<TenantAppointmentDto> {
    return this.appointments.tenantAction(user.id, id, 'acceptReschedule');
  }

  @Post('appointments/:id/decline-reschedule')
  @HttpCode(HttpStatus.OK)
  declineReschedule(
    @CurrentUser() user: User,
    @Param('id', ParseAppointmentIdPipe) id: number,
  ): Promise<TenantAppointmentDto> {
    return this.appointments.tenantAction(user.id, id, 'declineReschedule');
  }
}
