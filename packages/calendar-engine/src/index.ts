import { CalendarEngine, type CalendarEngineOptions } from './engine';
import { GoogleCalendarProvider, type GoogleProviderConfig } from './providers/google';
import { MicrosoftGraphProvider, type MicrosoftProviderConfig } from './providers/microsoft';
import { MockCalendarProvider } from './providers/mock';
import { D1CalendarRepository } from './storage/d1-repository';
import { MemoryCalendarRepository } from './storage/memory-repository';
import type { D1Database } from '@cloudflare/workers-types';

export * from './core/types';
export * from './core/interfaces';
export * from './crypto/token-crypto';
export * from './providers/google';
export * from './providers/microsoft';
export * from './providers/mock';
export * from './storage/d1-repository';
export * from './storage/memory-repository';
export * from './availability/slot-calculator';
export * from './meetings/agenda-engine';
export * from './webhooks/handlers';
export * from './router/hono-router';
export * from './engine';

export interface CreateEngineConfig {
  d1Database?: D1Database;
  encryptionSecret: string;
  google?: GoogleProviderConfig;
  microsoft?: MicrosoftProviderConfig;
  enableMock?: boolean;
}

/**
 * Convenient factory function to instantiate a fully-configured CalendarEngine
 * for Cloudflare Workers or local Bun development in one line of code.
 */
export function createCalendarEngine(config: CreateEngineConfig): CalendarEngine {
  const repository = config.d1Database
    ? new D1CalendarRepository(config.d1Database, config.encryptionSecret)
    : new MemoryCalendarRepository(config.encryptionSecret);

  const providers: CalendarEngineOptions['providers'] = {};

  if (config.google) {
    providers.google = new GoogleCalendarProvider(config.google);
  }
  if (config.microsoft) {
    providers.microsoft = new MicrosoftGraphProvider(config.microsoft);
  }
  if (config.enableMock || (!config.google && !config.microsoft)) {
    providers.mock = new MockCalendarProvider();
  }

  return new CalendarEngine({
    repository,
    providers,
  });
}
