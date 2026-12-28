import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  Header,
  UploadedFile,
  UseInterceptors,
  HttpCode,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response, Request } from "express";
import { AuthService } from "./auth.service";
import { LoginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";
import { ForgetPasswordDto } from "./dto/forget_password.dto";
import { ChangePasswordDto } from "./dto/ChangePassword.dto";
import { DoctorRegisterDto } from "./dto/DoctorRegister.dto";
import { Role } from "@prisma/client";
import { MetricsService } from "src/metrics/metrics.service";
import { Public } from "src/auth/decorator/public.decorator";
import { FileInterceptor } from "@nestjs/platform-express/multer/interceptors/file.interceptor";
import { DoctorLocation } from "src/doctor-location/type";
import { isAPIError } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import { AccessTokenService } from "src/better-auth/access-token.service";

interface UserAuth {
  sub: string;
  id: string;
  email: string;
  verified: boolean;
  name: string;
  role: Role;
  token: string;
  image: string;
  doctor?: {
    id: number;
    specialty: string;
    locations: DoctorLocation[];
    experience: number;
    bio: string;
    rating: number;
    totalPatients: number;
    languages: string[];
    reviewsCount: number;
    profileImage: string;
    speciality: string;
  };
}
interface RequestWithUser extends Request {
  user: UserAuth;
}

@Controller("auth")
export class AuthController {
  constructor(
    private Authservice: AuthService,
    private MetricsService: MetricsService,
    private accessTokens: AccessTokenService,
  ) {}

  @Get("hide_doctor_button")
  hideDoctorButton(@Req() req: RequestWithUser) {
    return this.Authservice.hideDoctorButton(req.user.sub);
  }

  @Patch("update_hide_doctor_button")
  updateHideDoctorButton(@Req() req: RequestWithUser) {
    return this.Authservice.updateHideDoctorButton(req.user.sub);
  }
  @Public()
  @Get("test")
  test() {
    return "test";
  }
  /** Starts Google sign-in through Better Auth. */
  @Public()
  @Get("google")
  async googleAuth(@Req() req: Request, @Res() res: Response) {
    let result: Awaited<ReturnType<AuthService["googleSignIn"]>>;
    try {
      result = await this.Authservice.googleSignIn(
        fromNodeHeaders(req.headers),
      );
    } catch (error) {
      if (!isAPIError(error)) throw error;
      return res.redirect(this.googleFailureUrl);
    }
    for (const cookie of result.headers.getSetCookie()) {
      res.append("Set-Cookie", cookie);
    }
    res.redirect(result.url);
  }

  /**
   * Where Better Auth's Google callback lands, with the new session cookie.
   * Issues access_token from that session and hands over to the frontend.
   * Without a usable session (none, expired, or a banned user) the session is
   * ended and the browser goes back to login.
   */
  @Public()
  @Get("google/done")
  async googleDone(@Req() req: Request, @Res() res: Response) {
    const headers = fromNodeHeaders(req.headers);
    let result: Awaited<ReturnType<AuthService["refresh"]>>;
    try {
      result = await this.Authservice.refresh(headers);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      const cleared = await this.Authservice.logout(headers);
      for (const cookie of cleared?.getSetCookie() ?? []) {
        res.append("Set-Cookie", cookie);
      }
      this.accessTokens.clear(res);
      this.accessTokens.clearSession(res);
      return res.redirect(this.googleFailureUrl);
    }
    this.accessTokens.setCookies(res, result.headers, result.token);
    await this.MetricsService.incrementSession();
    res.redirect(`${process.env.FRONTEND_URL}/google-callback`);
  }

  private get googleFailureUrl() {
    return `${process.env.FRONTEND_URL}/login?error=google`;
  }

  @Public()
  @Get("verify/:token")
  async verifyToken(@Param("token") token: string) {
    const isValid = await this.Authservice.verifyJwtToken(token);
    if (isValid) {
      return { valid: true };
    } else {
      return { valid: false };
    }
  }
  @Public()
  @Post("register")
  async register(
    @Body() body: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.Authservice.register(
      body,
      fromNodeHeaders(req.headers),
    );
    this.accessTokens.setCookies(res, result.headers, result.token);
    await this.MetricsService.incrementSession();
    return { user: result.user };
  }
  @Public()
  @Post("login")
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.Authservice.login(
      body,
      fromNodeHeaders(req.headers),
    );
    this.accessTokens.setCookies(res, result.headers, result.token);

    await this.MetricsService.incrementSession();
    return {
      user: result.user,
    };
  }
  /** A new access_token from the Better Auth session cookie; 401 without one. */
  @Public()
  @Post("refresh")
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.Authservice.refresh(fromNodeHeaders(req.headers));
    this.accessTokens.setCookies(res, result.headers, result.token);
    return { ok: true };
  }
  @Public()
  @Post("forgot-password")
  async forget(@Body() body: ForgetPasswordDto) {
    await this.MetricsService.incrementSession();
    return await this.Authservice.forget_password(body);
  }
  @Get("verify_email/token=:token")
  async verifyEmail(
    @Param("token") token: string,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.Authservice.verify_email(token, req.user.sub);
    if (result.token) {
      this.accessTokens.setCookies(res, new Headers(), result.token);
    }
    return {
      statusCode: result.statusCode,
      message: result.message,
      user: result.user,
    };
  }
  @Public()
  @Patch("reset-password/token=:token")
  async reset_password(
    @Param("token") token: string,
    @Body("new_password") new_password: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.Authservice.reset_password(token, new_password);
    this.accessTokens.setCookies(res, result.headers, result.token);
    return {
      statusCode: result.statusCode,
      message: result.message,
      user: result.user,
    };
  }
  @Patch("change-password")
  async change_password(
    @Body() ChangePassword: ChangePasswordDto,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { old_password, new_password } = ChangePassword;
    const result = await this.Authservice.change_password(
      String(req.user.sub),
      fromNodeHeaders(req.headers),
      old_password,
      new_password,
    );
    // Revoking the other sessions replaced this one; keep the new cookie.
    for (const cookie of result.headers.getSetCookie()) {
      res.append("Set-Cookie", cookie);
    }
    return result.body;
  }
  @Get("me")
  @Header("Cache-Control", "no-store")
  @Header("Pragma", "no-cache")
  @Header("Expires", "0")
  getMe(@Req() req: RequestWithUser): UserAuth {
    return req.user;
  }
  @Post("doctor-register")
  @UseInterceptors(FileInterceptor("medical_license"))
  async doctor_register(
    @Body() body: DoctorRegisterDto,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: RequestWithUser,
  ) {
    return await this.Authservice.doctor_register(req.user.sub, body, file);
  }
  // Public so a user whose access_token already expired can still end the
  // session; without a session cookie this only clears cookies.
  @Public()
  @Post("logout")
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cleared = await this.Authservice.logout(fromNodeHeaders(req.headers));
    for (const cookie of cleared?.getSetCookie() ?? []) {
      res.append("Set-Cookie", cookie);
    }
    this.accessTokens.clear(res);
    this.accessTokens.clearSession(res);
    if (cleared) {
      await this.MetricsService.decrementSession();
    }
    return {
      message: "Logged out successfully",
      success: true,
    };
  }
}
