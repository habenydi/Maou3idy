import { Module, forwardRef } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtGuard } from "./guards/jwt.guard";
import { PrismaModule } from "src/prisma/prisma.module";
import { DoctorModule } from "src/doctor/doctor.module";
import { RolesGuard } from "./guards/roles.guard";
import { MetricsService } from "src/metrics/metrics.service";

import { UsersModule } from "src/users/users.module";
import { RabbitMqModule } from "src/rabbitmq/rabbitmq.module";
import { CloudinaryService } from "src/cloudinary/cloudinary.service";

@Module({
  imports: [PrismaModule, UsersModule, forwardRef(() => DoctorModule)],
  controllers: [AuthController],
  providers: [
    {
      provide: "APP_GUARD",
      useClass: JwtGuard,
    },
    RabbitMqModule,
    AuthService,
    JwtGuard,
    RolesGuard,
    MetricsService,
    CloudinaryService,
  ],
  exports: [JwtGuard, RolesGuard, RabbitMqModule],
})
export class AuthModule {}
