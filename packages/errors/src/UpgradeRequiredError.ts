import { HttpServiceError } from './HttpServiceError.ts';

/**
 * 426 — the client must upgrade (a protocol, a client version) to use the resource.
 */
class UpgradeRequiredError extends HttpServiceError<'UpgradeRequired'> {
  constructor(message?: string) {
    super('UpgradeRequired', message);
  }
}

export { UpgradeRequiredError };
