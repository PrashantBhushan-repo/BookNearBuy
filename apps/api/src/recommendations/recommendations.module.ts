import { Module } from '@nestjs/common';
import { SessionGuard } from '../auth/guards.js';
import { RecommendationsController } from './recommendations.controller.js';

@Module({ controllers: [RecommendationsController], providers: [SessionGuard] })
export class RecommendationsModule {}
