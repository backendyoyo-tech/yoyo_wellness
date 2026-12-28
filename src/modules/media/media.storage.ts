import { HttpError } from '../../common/errors/http-error.js';

export function createHostedMediaStorage(origins: readonly string[]) {
  return {
    register(input: string) {
      const url = new URL(input);
      if (origins.length === 0) throw new HttpError('NOT_READY');
      if (
        url.protocol !== 'https:' ||
        !origins.includes(url.origin) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw new HttpError('INVALID_REQUEST');
      }
      return url.href;
    },
  };
}
