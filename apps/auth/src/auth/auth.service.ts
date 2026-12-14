import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { isAPIError } from "better-auth/api";
import { decodeJwt } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { AccessTokenService } from "src/better-auth/access-token.service";
import { BETTER_AUTH, JWKS_KEY } from "src/better-auth/auth";
import { readAuthEnv } from "src/better-auth/auth-env";
import type { Auth } from "src/better-auth/auth";
import { verifyAccessToken } from "src/better-auth/verify-access-token";
import { LoginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";
import * as bcrypt from "bcrypt";
import { UsersService } from "src/users/users.service";
import { ForgetPasswordDto } from "./dto/forget_password.dto";
import { Role, User } from "@prisma/client";
import { DoctorRegisterDto } from "./dto/DoctorRegister.dto";
import { DoctorService } from "src/doctor/doctor.service";
import { PrismaService } from "src/prisma/prisma.service";
import { RabbitMqService } from "src/rabbitmq/rabbitmq.service";
import { CloudinaryService } from "src/cloudinary/cloudinary.service";

@Injectable()
export class AuthService {
  constructor(
    private UserService: UsersService,
    private readonly doctorService: DoctorService,
    private readonly prisma: PrismaService,
    private readonly rabbitMqService: RabbitMqService,
    private readonly cloudinaryService: CloudinaryService,
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(JWKS_KEY) private readonly jwks: JWTVerifyGetKey,
    private readonly accessTokens: AccessTokenService,
  ) {}

  private get frontendBaseUrl() {
    return process.env.FRONTEND_URL ?? "http://localhost:3000";
  }

  private emitEvent(pattern: string, data: unknown) {
    this.rabbitMqService.emit(pattern, data).subscribe();
  }

  private ensurePasswordStrength(password: string) {
    if (password.length < 8) {
      throw new BadRequestException("Password must be at least 8 characters");
    }
  }
  async hashPassword(password: string) {
    return await bcrypt.hash(password, 10);
  }
  async compare(password: string, hashed: string) {
    return await bcrypt.compare(password, hashed);
  }
  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }
  private toUserResponse(user: User) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone,
      role: String(user.role),
      verified: user.verified,
    };
  }

  /**
   * Signs up through Better Auth (which also signs in). The side effects (audit
   * log, stats, welcome notification, user.created) run in its
   * databaseHooks.user.create.after.
   */
  async register(body: RegisterDto, headers: Headers) {
    this.ensurePasswordStrength(body.password);
    const email = this.normalizeEmail(body.email);
    if (await this.UserService.findByEmail(email)) {
      throw new BadRequestException("Email already exists");
    }
    let result: { headers: Headers; response: { user: { id: string } } };
    try {
      result = await this.auth.api.signUpEmail({
        body: {
          email,
          password: body.password,
          name: body.name,
          phone: body.phone,
        },
        headers,
        returnHeaders: true,
      });
    } catch (error) {
      if (
        isAPIError(error) &&
        String(error.body?.code ?? "").startsWith("USER_ALREADY_EXISTS")
      ) {
        throw new BadRequestException("Email already exists");
      }
      if (isAPIError(error)) {
        throw new BadRequestException(error.body?.message ?? error.message);
      }
      throw error;
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: result.response.user.id },
    });
    const token = await this.accessTokens.issueFor(user.id);
    return {
      headers: result.headers,
      token,
      user: this.toUserResponse(user),
    };
  }

  /** Signs in through Better Auth; every failure is the same generic 401. */
  async login(body: LoginDto, headers: Headers) {
    const email = this.normalizeEmail(body.email);
    let result: { headers: Headers; response: { user: { id: string } } };
    let token: string;
    try {
      result = await this.auth.api.signInEmail({
        body: { email, password: body.password },
        headers,
        returnHeaders: true,
      });
      token = await this.accessTokens.issueFor(result.response.user.id);
    } catch (error) {
      // Better Auth's rejections (bad password, unknown email, bad input) and
      // issueFor's banned/missing user all look the same; real failures
      // (e.g. the DB) stay 5xx.
      if (isAPIError(error) || error instanceof UnauthorizedException) {
        throw new UnauthorizedException("Invalid email or password");
      }
      throw error;
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: result.response.user.id },
    });

    const stats = await this.prisma.stats.findFirst();
    if (!stats) {
      await this.prisma.stats.create({
        data: {
          activeSessions: 1,
        },
      });
    } else {
      await this.prisma.stats.update({
        where: { id: stats.id },
        data: {
          activeSessions: {
            increment: 1,
          },
        },
      });
    }

    return { headers: result.headers, token, user: this.toUserResponse(user) };
  }

  /** A fresh access_token for the Better Auth session in `headers`, or 401. */
  async refresh(headers: Headers) {
    let result: Awaited<ReturnType<typeof this.getSessionWithHeaders>>;
    try {
      result = await this.getSessionWithHeaders(headers);
    } catch (error) {
      if (isAPIError(error)) throw new UnauthorizedException("No session");
      throw error;
    }
    if (!result.response) {
      throw new UnauthorizedException("No session");
    }
    const token = await this.accessTokens.issueFor(result.response.user.id);
    return { headers: result.headers, token };
  }

  private getSessionWithHeaders(headers: Headers) {
    return this.auth.api.getSession({ headers, returnHeaders: true });
  }

  /**
   * Revokes the Better Auth session in `headers`. Returns the headers that
   * clear the session cookie, or null when there was no session to revoke
   * (Better Auth's own rejection). Any other failure propagates, so logout
   * never reports success while the session may still be alive.
   */
  async logout(headers: Headers): Promise<Headers | null> {
    try {
      const result = await this.auth.api.signOut({
        headers,
        returnHeaders: true,
      });
      return result.headers;
    } catch (error) {
      if (isAPIError(error)) return null;
      throw error;
    }
  }

  /**
   * Asks Better Auth for a reset token; it emits user.forget_password through
   * sendResetPassword. Unknown emails get the same answer and no event.
   */
  async forget_password(ForgetPasswordDto: ForgetPasswordDto) {
    const email = this.normalizeEmail(ForgetPasswordDto.email);
    try {
      await this.auth.api.requestPasswordReset({ body: { email } });
    } catch (error) {
      if (isAPIError(error)) {
        throw new BadRequestException(error.body?.message ?? error.message);
      }
      throw error;
    }
    return {
      statusCode: 200,
      message: "If an account exists, a reset link has been sent to your email",
    };
  }

  /**
   * Resets the password with a Better Auth one-time token (other sessions are
   * revoked), then signs the user in with the new password for a fresh session.
   */
  async reset_password(token: string, new_password: string) {
    this.ensurePasswordStrength(new_password);
    const ctx = await this.auth.$context;
    const verification = await ctx.internalAdapter.findVerificationValue(
      `reset-password:${token}`,
    );
    const owner =
      verification && verification.expiresAt > new Date()
        ? await this.prisma.user.findUnique({
            where: { id: verification.value },
          })
        : null;
    if (!owner) {
      throw new ForbiddenException("Invalid or expired token");
    }
    try {
      await this.auth.api.resetPassword({
        body: { newPassword: new_password, token },
      });
    } catch (error) {
      if (isAPIError(error)) {
        const code = String(error.body?.code ?? "");
        if (code === "INVALID_TOKEN" || code === "USER_NOT_FOUND") {
          throw new ForbiddenException("Invalid or expired token");
        }
        throw new BadRequestException(error.body?.message ?? error.message);
      }
      throw error;
    }
    // The reset link proves ownership of the mailbox.
    const user = await this.prisma.user.update({
      where: { id: owner.id },
      data: { verified: true },
    });
    let result: { headers: Headers };
    try {
      result = await this.auth.api.signInEmail({
        body: { email: user.email, password: new_password },
        returnHeaders: true,
      });
    } catch (error) {
      // Better Auth refuses a session to a BANNED user (session.create.before).
      if (isAPIError(error)) throw new UnauthorizedException("User not found");
      throw error;
    }
    const accessToken = await this.accessTokens.issueFor(user.id);
    return {
      statusCode: 200,
      message: "Password reset successful",
      headers: result.headers,
      token: accessToken,
      user: this.toUserResponse(user),
    };
  }

  /**
   * Verifies the caller's own email with a Better Auth token. The token must
   * belong to the caller (checked before it is consumed); the caller keeps
   * their session and gets a fresh access_token with `verified: true`. A
   * repeat by the owner once verified is a 200 with no token.
   */
  async verify_email(token: string, callerId: string) {
    let email: unknown;
    try {
      email = decodeJwt(token).email;
    } catch {
      throw new ForbiddenException("Invalid or expired token");
    }
    const user =
      typeof email === "string"
        ? await this.UserService.findByEmail(email)
        : null;
    if (!user || user.id !== callerId) {
      throw new ForbiddenException("Invalid or expired token");
    }
    let accessToken: string | null = null;
    if (!user.verified) {
      try {
        await this.auth.api.verifyEmail({ query: { token } });
      } catch (error) {
        if (isAPIError(error)) {
          throw new ForbiddenException("Invalid or expired token");
        }
        throw error;
      }
      accessToken = await this.accessTokens.issueFor(user.id);
    }
    return {
      statusCode: 200,
      message: "Email verified successfully",
      token: accessToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        image: user.image,
        verified: true,
      },
    };
  }

  /**
   * Changes the password of the caller's Better Auth session and revokes the
   * other sessions. Returns the headers carrying the refreshed session cookie.
   */
  async change_password(
    userId: string,
    headers: Headers,
    old_password: string,
    new_password: string,
  ) {
    this.ensurePasswordStrength(new_password);
    const user = await this.UserService.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }
    let result: Awaited<ReturnType<typeof this.changeWithHeaders>>;
    try {
      result = await this.changeWithHeaders(
        headers,
        old_password,
        new_password,
      );
    } catch (error) {
      if (isAPIError(error)) {
        if (error.body?.code === "INVALID_PASSWORD") {
          throw new UnauthorizedException("Wrong password");
        }
        if (error.statusCode === 401) {
          throw new UnauthorizedException("No session");
        }
        throw new BadRequestException(error.body?.message ?? error.message);
      }
      throw error;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.auditlog.create({
        data: {
          user_id: user.id,
          action: "User changed their password",
        },
      });
      await tx.notification.create({
        data: {
          user_id: user.id,
          message: `Your password has been changed successfully.`,
          title: "Password Changed",
          isRead: false,
        },
      });
    });
    return {
      headers: result.headers,
      body: {
        statusCode: 200,
        message: "Password changed successfully",
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          phone: user.phone,
          role: String(user.role),
        },
      },
    };
  }

  private changeWithHeaders(
    headers: Headers,
    currentPassword: string,
    newPassword: string,
  ) {
    return this.auth.api.changePassword({
      body: { currentPassword, newPassword, revokeOtherSessions: true },
      headers,
      returnHeaders: true,
    });
  }
  /**
   * Better Auth's Google authorization URL plus the headers carrying its state
   * cookie. Google returns to Better Auth's callback, which creates or links
   * the user, sets the session cookie and redirects to /auth/google/done.
   */
  async googleSignIn(headers: Headers) {
    // Absolute, through the public prefix (e.g. /api) the Nest API is
    // reached under; Better Auth itself is at the origin (/auth/ba).
    const callbackURL = `${readAuthEnv().publicApiUrl}/auth/google/done`;
    const result = await this.auth.api.signInSocial({
      body: {
        provider: "google",
        callbackURL,
        errorCallbackURL: `${this.frontendBaseUrl}/login?error=google`,
      },
      headers,
      returnHeaders: true,
    });
    if (!result.response.url) {
      throw new Error("Better Auth returned no Google authorization URL");
    }
    return { headers: result.headers, url: result.response.url };
  }

  /** Files a doctor application for the logged-in caller (`userId`). */
  async doctor_register(
    userId: string,
    body: DoctorRegisterDto,
    file: Express.Multer.File,
  ) {
    // location arrives as a JSON string from multipart/form-data
    if (typeof body.location === "string") {
      try {
        body.location = JSON.parse(body.location) as typeof body.location;
      } catch {
        throw new BadRequestException("Invalid location format");
      }
    }

    const user = await this.UserService.findById(userId);

    if (!user) {
      throw new BadRequestException("User not found");
    }

    if (!user.verified) {
      throw new BadRequestException("The email is not verified");
    }

    if (user.role !== Role.USER) {
      throw new BadRequestException(
        "The user is already a doctor or has a pending doctor request",
      );
    }

    if (!file) {
      throw new BadRequestException("Medical license is required");
    }

    const uploadedLicense = await this.cloudinaryService.uploadImage(
      file.buffer,
    );

    const doctorRetrun = await this.prisma.$transaction(async (tx) => {
      await this.UserService.update(user.id, {
        role: Role.PENDING_DOCTOR,
      });

      const doctor = await this.doctorService.create(
        {
          ...body,
          medical_license_url: uploadedLicense,
        },
        user.id,
      );
      await tx.auditlog.create({
        data: {
          user_id: user.id,
          action: `New medical license verification pending for Dr. ${user.name}`,
        },
      });

      await tx.notification.create({
        data: {
          user_id: user.id,
          message: `Your doctor registration request has been submitted successfully. Our team will review your application and notify you once it's approved.`,
          title: "Doctor Registration Request Submitted",
          isRead: false,
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          hide_doctor_button: true,
        },
      });
      return doctor;
    });
    const AdminEmail = await this.prisma.user.findFirst({
      where: {
        role: Role.ADMIN,
      },
    });

    if (AdminEmail) {
      this.emitEvent("doctor.registered", {
        email: AdminEmail.email,
        name: AdminEmail.name,
        doctorName: user.name,
        doctorEmail: user.email,
        licenseNumber: body.license_number,
        licenseUrl: uploadedLicense,
        speciality: body.speciality,
        userId: user.id,
      });
    }
    return {
      statusCode: 200,
      message: "Doctor registration request submitted successfully",
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        role: Role.PENDING_DOCTOR,
      },
      doctorRetrun,
    };
  }
  async verifyJwtToken(token: string): Promise<boolean> {
    try {
      await verifyAccessToken(token, this.jwks);
      return true;
    } catch {
      return false;
    }
  }

  async hideDoctorButton(userId: string) {
    const user: User | null = await this.UserService.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }
    return {
      statusCode: 200,
      message: "Doctor button hidden successfully",
      hide_doctor_button: user.hide_doctor_button,
    };
  }

  async updateHideDoctorButton(userId: string) {
    const user = await this.UserService.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }
    await this.UserService.update(userId, {
      hide_doctor_button: !user.hide_doctor_button,
    });
    return {
      statusCode: 200,
      message: "Hide doctor button updated successfully",
      hide_doctor_button: !user.hide_doctor_button,
    };
  }
}
