import { Module } from '@nestjs/common';
import { RateLimiter } from '../auth/rate-limiter.js';
import { ClientAddresses } from '../common/client-addresses.js';
import { RedirectController } from './redirect.controller.js';

/** Sending families to the place they picked, and counting it as a daily total (N7). */
@Module({ controllers: [RedirectController], providers: [RateLimiter, ClientAddresses] })
export class RedirectModule {}
