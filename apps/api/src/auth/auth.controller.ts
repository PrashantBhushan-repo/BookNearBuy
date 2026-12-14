import type { ApiEnv } from '@booknearbuy/server';
import {
  emailRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
  SESSION_COOKIE,
  signupRequestSchema,
  tokenRequestSchema,
  type Account,
} from '@booknearbuy/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { validate } from '../common/validate.js';
import { API_ENV } from '../infrastructure/infrastructure.module.js';
import { AuthService, type SignedIn } from './auth.service.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from './guards.js';

const accepted = (message: string) => ({ message });

/** Parent accounts. Every route that changes something must come from our own website. */
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(ClientAddresses) private readonly addresses: ClientAddresses,
  ) {}

  @Post('signup')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async signup(@Body() body: unknown, @Req() request: FastifyRequest) {
    const input = validate(signupRequestSchema, body);
    await this.auth.signup(input, await this.addresses.keyFor(request));
    return accepted('Check your email for a link to confirm your address.');
  }

  @Post('verify-email')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    return this.signIn(
      reply,
      await this.auth.verifyEmail(validate(tokenRequestSchema, body).token),
    );
  }

  @Post('resend-verification')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async resend(@Body() body: unknown) {
    await this.auth.resendVerification(validate(emailRequestSchema, body).email);
    return accepted('If that address is waiting to be confirmed, a new link is on its way.');
  }

  @Post('login')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { email, password } = validate(loginRequestSchema, body);
    return this.signIn(reply, await this.auth.login(email, password));
  }

  @Post('logout')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    await this.auth.logout(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Post('forgot-password')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async forgot(@Body() body: unknown) {
    await this.auth.forgotPassword(validate(emailRequestSchema, body).email);
    return accepted('If that address has an account, a link to set a new password is on its way.');
  }

  @Post('reset-password')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.OK)
  async reset(@Body() body: unknown, @Res({ passthrough: true }) reply: FastifyReply) {
    const { token, password } = validate(resetPasswordRequestSchema, body);
    return this.signIn(reply, await this.auth.resetPassword(token, password));
  }

  @Get('me')
  @UseGuards(SessionGuard)
  me(@Req() request: RequestWithAccount): { account: Account } {
    if (!request.account) throw new UnauthorizedException();
    return { account: request.account };
  }

  /** HTTP-only (page scripts cannot read it), SameSite=Lax, Secure in production. */
  private signIn(reply: FastifyReply, signedIn: SignedIn): { account: Account } {
    reply.setCookie(SESSION_COOKIE, signedIn.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.NODE_ENV === 'production',
      path: '/',
      expires: signedIn.expiresAt,
    });
    return { account: signedIn.account };
  }
}
