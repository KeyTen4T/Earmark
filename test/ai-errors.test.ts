import test from 'node:test';
import assert from 'node:assert/strict';
import { pickModel } from '../src/recommend';

const answer = (status: number, body: unknown) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;

test('an AI service refusing a request is not reported as a bad key unless it says so', async () => {
  await assert.rejects(pickModel('gsk_test', answer(401, { error: { message: 'Invalid API Key' } })), /Groq says that API key isn’t valid/);
  await assert.rejects(pickModel('gsk_test', answer(403, { error: { message: 'The model `x` is blocked at the organization level.' } })), /Groq refused the request\. The model `x` is blocked/);
  await assert.rejects(pickModel('gsk_test', answer(403, '<html>no</html>')), /refused the request\. A VPN/);
  await assert.rejects(pickModel('AIzaTest', answer(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })), /Gemini says that API key isn’t valid/);
});
