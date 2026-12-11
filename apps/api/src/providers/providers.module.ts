import { Module } from '@nestjs/common';
import { LocationsController, ProvidersController } from './providers.controller.js';

@Module({ controllers: [ProvidersController, LocationsController] })
export class ProvidersModule {}
