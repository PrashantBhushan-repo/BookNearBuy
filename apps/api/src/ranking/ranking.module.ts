import { Module } from '@nestjs/common';
import { CompareController } from './compare.controller.js';

/** Ranking offers for families (N6): every way to get a book, nearest first, then cheapest. */
@Module({ controllers: [CompareController] })
export class RankingModule {}
