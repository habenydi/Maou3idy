import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ValidationPipe } from "@nestjs/common";
import { NestExpressApplication } from "@nestjs/platform-express";
import { toNodeHandler } from "better-auth/node";
import cookieParser from "cookie-parser";
import type { Request, Response } from "express";
import { MetricsInterceptor } from "./metrics/metrics.interceptor";
import { PrometheusInterceptor } from "./prometheus/prometheus.interceptor";
import { JwtGuard } from "./auth/guards/jwt.guard";
import { MicroserviceOptions, Transport } from "@nestjs/microservices";

import { v2 as cloudinary } from "cloudinary";
import { Logger } from "nestjs-pino";
import { Auth, BETTER_AUTH, BETTER_AUTH_BASE_PATH } from "./better-auth/auth";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

/**
 * The only Better Auth endpoints reachable over HTTP, relative to /auth/ba:
 * Google's redirect back (GET; Google's default response_mode is query) and
 * the JWKS the guards verify access tokens with. Everything else (sign-in,
 * sign-up, update-user, change-password, ...) goes through the Nest routes,
 * which call auth.api in-process with validation, audit and ban checks.
 */
const PUBLIC_BETTER_AUTH_ROUTES = new Set(["GET /callback/google", "GET /jwks"]);

/**
 * HTTP setup shared by bootstrap() and the e2e tests. The app is created with
 * `bodyParser: false` and Better Auth's handler is mounted before the
 * JSON/urlencoded parsers are added back, because Better Auth reads the raw
 * request body itself (today's public routes are body-less GETs).
 */
export function configureApp(app: NestExpressApplication) {
  app.enableCors({
    origin: [process.env.API_GATEWAY ?? "http://api-gateway:8080"],
  });
  app.use(cookieParser());
  const betterAuth = toNodeHandler(app.get<Auth>(BETTER_AUTH));
  app.use(BETTER_AUTH_BASE_PATH, (req: Request, res: Response) => {
    // req.path is relative to the mount point and has no query string.
    if (PUBLIC_BETTER_AUTH_ROUTES.has(`${req.method} ${req.path}`)) {
      return betterAuth(req, res);
    }
    res.status(404).json({ statusCode: 404, message: "Not Found" });
  });
  app.useBodyParser("json");
  app.useBodyParser("urlencoded", { extended: true });
  app.useGlobalGuards(app.get(JwtGuard));
  app.useGlobalInterceptors(app.get(MetricsInterceptor));
  app.useGlobalInterceptors(app.get(PrometheusInterceptor));
  app.useGlobalPipes(new ValidationPipe({ transform: true }));
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });
  app.useLogger(app.get(Logger));
  configureApp(app);

  if (!process.env.RABBITMQ_URL) {
    throw new Error("RABBITMQ_URL is not set — check your .env");
  }

  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [process.env.RABBITMQ_URL],
      queue: "auth_events",
      exchange: "domain_events",
      exchangeType: "topic",
      wildcards: true,
      queueOptions: {
        durable: true,
      },
    },
  });
  await app.startAllMicroservices();

  await app.listen(process.env.PORT ?? 8081);
}
if (require.main === module) {
  void bootstrap();
}
