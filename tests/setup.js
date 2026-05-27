import { jest } from '@jest/globals';
import { TextDecoder, TextEncoder } from 'util';

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

if (!global.btoa) {
  global.btoa = (value) => Buffer.from(value, 'binary').toString('base64');
}

if (!global.atob) {
  global.atob = (value) => Buffer.from(value, 'base64').toString('binary');
}

beforeEach(() => {
  jest.restoreAllMocks();
  delete global.chrome;
});
