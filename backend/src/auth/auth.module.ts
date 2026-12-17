import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Auth0PasswordVerifier, FETCH, PASSWORD_VERIFIER } from './password-verifier';
import { SessionsModule } from './sessions.module';

@Module({
  imports: [AuditModule, PermissionsModule, SessionsModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    { provide: FETCH, useValue: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init) },
    { provide: PASSWORD_VERIFIER, useClass: Auth0PasswordVerifier },
  ],
})
export class AuthModule {}
