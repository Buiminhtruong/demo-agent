import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { AppointmentEvent } from '../appointments/appointment-event.entity';
import { Appointment } from '../appointments/appointment.entity';
import { hashPassword } from '../auth/password';
import { typeOrmOptions } from '../database.config';
import { District } from '../locations/district.entity';
import { Province } from '../locations/province.entity';
import { RoomPhoto } from '../rooms/room-photo.entity';
import { Room } from '../rooms/room.entity';
import { uploadDir } from '../rooms/photo-storage.service';
import { User } from '../users/user.entity';
import {
  buildDemoAppointments,
  DEMO_PASSWORD,
  DEMO_ROOMS,
  DEMO_USERS,
} from './demo-data';

// Chỉ DB: không cần JWT_SECRET hay HTTP để chạy seed.
@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: typeOrmOptions }),
    TypeOrmModule.forFeature([
      User,
      Room,
      RoomPhoto,
      Appointment,
      AppointmentEvent,
      Province,
      District,
    ]),
  ],
})
class SeedModule {}

// Tạo tài khoản, phòng và lịch hẹn mẫu:
//   npm run seed:locations   (chạy trước, một lần)
//   npm run seed:demo
// Chạy lại nhiều lần không tạo trùng: tài khoản/phòng cập nhật theo email/tiêu đề,
// lịch hẹn của phòng mẫu và của người thuê mẫu được xoá rồi tạo lại (đưa giờ về
// đúng so với hôm nay). Chỉ đụng dữ liệu của tài khoản mẫu, không đụng người khác.

async function requireLocations(m: EntityManager): Promise<void> {
  for (const room of DEMO_ROOMS) {
    const district = await m.findOneBy(District, {
      code: room.districtCode,
      provinceCode: room.provinceCode,
    });
    if (!district) {
      throw new Error(
        'Chưa có dữ liệu tỉnh/quận. Hãy chạy `npm run seed:locations` trước rồi chạy lại `npm run seed:demo`.',
      );
    }
  }
}

async function seed(ds: DataSource, now: Date) {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const dir = uploadDir();
  await mkdir(dir, { recursive: true });
  for (const photo of new Set(DEMO_ROOMS.map((r) => r.photo))) {
    // Cùng tên file mỗi lần chạy → ghi đè, không sinh thêm file.
    await writeFile(
      join(dir, photo),
      await readFile(join(__dirname, 'demo-photos', photo)),
    );
  }

  return ds.transaction(async (m) => {
    await requireLocations(m);

    // Tài khoản: theo email; có sẵn thì đặt lại thông tin + mật khẩu mẫu + mở khoá.
    const users = new Map<string, User>();
    for (const u of DEMO_USERS) {
      const existing = await m.findOneBy(User, { email: u.email });
      const saved = await m.save(
        User,
        Object.assign(existing ?? m.create(User), {
          email: u.email,
          passwordHash,
          fullName: u.fullName,
          phone: u.phone,
          role: u.role,
          isLocked: false,
        }),
      );
      users.set(u.key, saved);
    }

    // Phòng: theo (chủ trọ, tiêu đề); khôi phục nếu đã bị xoá/ẩn, ảnh tạo lại.
    const rooms = new Map<string, Room>();
    for (const r of DEMO_ROOMS) {
      const owner = users.get(r.owner)!;
      const existing = await m.findOneBy(Room, {
        ownerId: owner.id,
        title: r.title,
      });
      const saved = await m.save(
        Room,
        Object.assign(existing ?? m.create(Room), {
          ownerId: owner.id,
          title: r.title,
          description: r.description,
          price: r.price,
          area: r.area,
          provinceCode: r.provinceCode,
          districtCode: r.districtCode,
          address: r.address,
          status: 'available',
          hiddenByOwner: false,
          hiddenByAdmin: false,
          deletedAt: null,
        }),
      );
      rooms.set(r.key, saved);
      await m.delete(RoomPhoto, { roomId: saved.id });
      await m.insert(RoomPhoto, {
        roomId: saved.id,
        filename: r.photo,
        position: 0,
      });
    }

    // Lịch hẹn: xoá của phòng mẫu và của người thuê mẫu (sự kiện xoá theo), tạo lại.
    const roomIds = [...rooms.values()].map((r) => r.id);
    const tenantIds = DEMO_USERS.filter((u) => u.role === 'tenant').map(
      (u) => users.get(u.key)!.id,
    );
    await m.delete(Appointment, { roomId: In(roomIds) });
    await m.delete(Appointment, { tenantId: In(tenantIds) });

    const plan = buildDemoAppointments(now);
    for (const a of plan) {
      const tenant = users.get(a.tenant)!;
      const landlord = users.get(DEMO_ROOMS.find((r) => r.key === a.room)!.owner)!;
      const saved = await m.save(
        Appointment,
        m.create(Appointment, {
          roomId: rooms.get(a.room)!.id,
          tenantId: tenant.id,
          scheduledAt: a.scheduledAt,
          proposedAt: a.proposedAt,
          contactPhone: tenant.phone,
          message: a.message,
          status: a.status,
          declineReason: a.declineReason,
          cancelReason: a.cancelReason,
        }),
      );
      const events: Partial<AppointmentEvent>[] = [
        {
          appointmentId: saved.id,
          fromStatus: null,
          toStatus: 'pending',
          actorId: tenant.id,
          at: now,
        },
      ];
      if (a.status !== 'pending') {
        events.push({
          appointmentId: saved.id,
          fromStatus: 'pending',
          toStatus: a.status,
          actorId: a.status === 'cancelled' ? tenant.id : landlord.id,
          at: now,
        });
      }
      await m.insert(AppointmentEvent, events);
    }

    return {
      users: users.size,
      rooms: rooms.size,
      appointments: plan.length,
    };
  });
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');

  const app = await NestFactory.createApplicationContext(SeedModule, {
    logger: ['error', 'warn'],
  });
  try {
    const ds = app.get(DataSource);
    const result = await seed(ds, new Date());
    console.log(
      `Đã nạp dữ liệu mẫu: ${result.users} tài khoản, ${result.rooms} phòng, ${result.appointments} lịch hẹn`,
    );
    console.log(`Mật khẩu chung của tài khoản mẫu: ${DEMO_PASSWORD}`);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
