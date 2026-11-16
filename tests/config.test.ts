import { afterEach, describe, expect, it, vi } from 'vitest';

// The environment is read once when the config module loads, so each case loads a fresh copy
const load = async (env: Record<string, string | undefined>) => {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import('../src/app/config/index.js')).config;
};

afterEach(() => vi.unstubAllEnvs());

describe('server settings', () => {
  it('lets a production API reach an AI service on the same machine over http, and nothing else', async () => {
    const secret = 'x'.repeat(32);
    await expect(load({ NODE_ENV: 'production', AGENT_URL: 'http://127.0.0.1:8000', AGENT_SHARED_SECRET: secret })).resolves.toMatchObject({ agent: { url: 'http://127.0.0.1:8000' } });
    await expect(load({ NODE_ENV: 'production', AGENT_URL: 'http://localhost:8000/', AGENT_SHARED_SECRET: secret })).resolves.toMatchObject({ agent: { url: 'http://localhost:8000' } });
    await expect(load({ NODE_ENV: 'production', AGENT_URL: 'https://agent.example.com', AGENT_SHARED_SECRET: secret })).resolves.toBeTruthy();
    for (const url of ['http://agent.example.com', 'http://127.0.0.1.example.com', 'http://10.0.0.5:8000']) {
      await expect(load({ NODE_ENV: 'production', AGENT_URL: url, AGENT_SHARED_SECRET: secret })).rejects.toThrow(/AGENT_URL/);
    }
  });

  it('gives a long-running server a real database pool and Vercel a single connection', async () => {
    expect((await load({ VERCEL: undefined, DATABASE_CONNECTION_LIMIT: undefined })).DATABASE_CONNECTION_LIMIT).toBe(10);
    expect((await load({ VERCEL: '1', DATABASE_CONNECTION_LIMIT: undefined })).DATABASE_CONNECTION_LIMIT).toBe(1);
    expect((await load({ VERCEL: '1', DATABASE_CONNECTION_LIMIT: '4' })).DATABASE_CONNECTION_LIMIT).toBe(4);
  });
});
