import { Global, Module } from "@nestjs/common";
import { createRemoteJWKSet } from "jose";
import { JwtGuard } from "./guards/jwt.guard";
import { JWKS_KEY } from "./jwks";
import { readJwksUrl } from "./jwks-url";
import { PrismaModule } from "src/prisma/prisma.module";

import { UsersModule } from "src/users/users.module";

// Global: JwtGuard is also provided by UsersModule and used via @UseGuards in
// other modules, so JWKS_KEY must resolve everywhere.
@Global()
@Module({
  imports: [PrismaModule, UsersModule],
  providers: [
    {
      provide: JWKS_KEY,
      // Throws at boot when AUTH_JWKS_URL is missing or invalid.
      useFactory: () => createRemoteJWKSet(readJwksUrl()),
    },
    {
      provide: "APP_GUARD",
      useClass: JwtGuard,
    },
    JwtGuard,
  ],
  exports: [JWKS_KEY, JwtGuard],
})
export class AuthModule {}
