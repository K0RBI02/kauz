import { expect, it } from 'vitest';
import { agentOf, agentOfClient, AGENTS, agentsIn } from './agents';

it('knows who is there', () => {
  const names = (mask: number | null | undefined) => agentsIn(mask).map((a) => a.name);
  expect([null, undefined, 0, 1, 2, 3].map(names)).toEqual([[], [], [], ['Claude'], ['ChatGPT'], ['Claude', 'ChatGPT']]);
  expect(agentOf(AGENTS[1].user_id)?.name).toBe('ChatGPT');
  expect(agentOf('somebody')).toBeUndefined();
});

it('tells the agent from the connection', () => {
  expect(agentOfClient('https://chatgpt.com/oauth/client.json').name).toBe('ChatGPT');
  expect(agentOfClient('https://claude.ai/oauth/mcp-oauth-client-metadata').name).toBe('Claude');
  expect(agentOfClient('https://chatgpt.com.example.org/x').name).toBe('Claude');
});
