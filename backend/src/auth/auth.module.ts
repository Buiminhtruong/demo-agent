import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { MailModule } from '../mail/mail.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginChallengesService } from './login-challenges.service';
import { Auth0PasswordManager, PASSWORD_MANAGER } from './password-manager';
import { Auth0PasswordVerifier, FETCH, PASSWORD_VERIFIER } from './password-verifier';
import { PasswordController } from './password.controller';
import { PasswordService } from './password.service';
import { SessionsModule } from './sessions.module';

@Module({
  imports: [AuditModule, PermissionsModule, SessionsModule, MailModule, RealtimeModule],
  controllers: [AuthController, PasswordController],
  providers: [
    AuthService,
    PasswordService,
    LoginChallengesService,
    {
      provide: FETCH,
      useValue: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
    },
    { provide: PASSWORD_VERIFIER, useClass: Auth0PasswordVerifier },
    { provide: PASSWORD_MANAGER, useClass: Auth0PasswordManager },
  ],
})
export class AuthModule {}
