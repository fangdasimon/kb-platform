import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // T-002 replaces the fixed port with typed configuration.
  await app.listen(3000);
}

void bootstrap();
