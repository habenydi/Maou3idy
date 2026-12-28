import { Global, Module } from "@nestjs/common";
import { createRemoteJWKSet } from "jose";
import { PrismaModule } from "src/prisma/prisma.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RabbitMqModule } from "src/rabbitmq/rabbitmq.module";
import { RabbitMqService } from "src/rabbitmq/rabbitmq.service";
import { AccessTokenService } from "./access-token.service";
import { BETTER_AUTH, createAuth, JWKS_KEY } from "./auth";
import { readAuthEnv } from "./auth-env";

// Global: the JwtGuard (APP_GUARD, also provided by UsersModule) and the seed
// need BETTER_AUTH / JWKS_KEY / AccessTokenService from any module.
@Global()
@Module({
  imports: [PrismaModule, RabbitMqModule],
  providers: [
    {
      provide: BETTER_AUTH,
      inject: [PrismaService, RabbitMqService],
      useFactory: (prisma: PrismaService, rabbitMq: RabbitMqService) =>
        createAuth(prisma, (pattern, data) => {
          rabbitMq.emit(pattern, data).subscribe();
        }),
    },
    {
      provide: JWKS_KEY,
      useFactory: () => createRemoteJWKSet(new URL(readAuthEnv().jwksUrl)),
    },
    AccessTokenService,
  ],
  exports: [BETTER_AUTH, JWKS_KEY, AccessTokenService],
})
export class BetterAuthModule {}
