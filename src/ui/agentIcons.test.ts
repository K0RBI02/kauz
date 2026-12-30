import { expect, it } from 'vitest';
import { agentIcon, whiteIcon } from './agentIcons';

it('turns an icon of any colour white', () => {
  expect(whiteIcon('<svg viewBox="0 0 2 2"><path d="M0 0h2v2z"/></svg>')).toBe('<svg fill="#F2F3F1" viewBox="0 0 2 2"><path d="M0 0h2v2z"/></svg>');
  expect(whiteIcon('<?xml version="1.0"?><svg fill="none"><path fill="#123456" stroke="currentColor"/></svg>')).toBe('<svg fill="none"><path fill="#F2F3F1" stroke="#F2F3F1"/></svg>');
});

it('keeps the initial without a file', () => {
  expect(agentIcon('claude', {})).toBeNull();
  expect(agentIcon('claude', { '../assets/agents/claude.svg': '<svg/>' })).toMatch(/^url\("data:image\/svg\+xml,/);
});
