import { Module } from '@nestjs/common';
import { RedirectController } from './redirect.controller.js';

/** Sending families to the place they picked, and counting it as a daily total (N7). */
@Module({ controllers: [RedirectController] })
export class RedirectModule {}
