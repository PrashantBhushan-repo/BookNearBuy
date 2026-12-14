import { describe, expect, it } from 'vitest';
import {
  loggablePath,
  loggableUrl,
  redactSpanAttributes,
  redactSpanName,
  REQUEST_ID_PATTERN,
} from '../src/telemetry.js';

describe('what logs and traces may say', () => {
  it('drops query strings and PIN codes from paths and URLs', () => {
    expect(loggablePath('/api/v1/search?q=matilda&lat=21.1')).toBe('/api/v1/search');
    expect(loggablePath('/api/v1/locations/pincode/440012')).toBe(
      '/api/v1/locations/pincode/:pincode',
    );
    expect(
      loggableUrl('http://127.0.0.1:3001/api/v1/recommendations/home?lat=21.1&lng=79.0#x'),
    ).toBe('http://127.0.0.1:3001/api/v1/recommendations/home');
    expect(loggableUrl('not a url?q=1')).toBe('not a url');
  });

  it('takes addresses, browsers and queries out of span attributes and keeps the rest', () => {
    const clean = redactSpanAttributes({
      'client.address': '203.0.113.9',
      'network.peer.address': '10.0.0.4',
      'user_agent.original': 'Mozilla/5.0',
      'url.query': 'q=matilda',
      'url.full': 'http://api/api/v1/search?q=matilda',
      'url.path': '/api/v1/locations/pincode/440012',
      'http.target': '/api/v1/search?q=matilda',
      'http.response.status_code': 200,
      'http.route': '/api/v1/search',
      'next.span_name': 'fetch GET http://127.0.0.1:3001/api/v1/locations/pincode/440012',
    });
    expect(clean).toEqual({
      'next.span_name': 'fetch GET http://127.0.0.1:3001/api/v1/locations/pincode/:pincode',
      'url.full': 'http://api/api/v1/search',
      'url.path': '/api/v1/locations/pincode/:pincode',
      'http.target': '/api/v1/search',
      'http.response.status_code': 200,
      'http.route': '/api/v1/search',
    });
  });

  it('cleans URLs inside span names', () => {
    expect(redactSpanName('fetch GET http://127.0.0.1:3001/api/v1/search?q=gruffalo')).toBe(
      'fetch GET http://127.0.0.1:3001/api/v1/search',
    );
    expect(redactSpanName('GET /books/[id]')).toBe('GET /books/[id]');
  });

  it('accepts only plain request ids from a proxy', () => {
    expect(REQUEST_ID_PATTERN.test('3f1c2a9e-7b6d-4e1a-9c2b-5d8e7f6a1b2c')).toBe(true);
    expect(REQUEST_ID_PATTERN.test('short')).toBe(false);
    expect(REQUEST_ID_PATTERN.test('id with spaces and "quotes"')).toBe(false);
    expect(REQUEST_ID_PATTERN.test('x'.repeat(65))).toBe(false);
  });
});
