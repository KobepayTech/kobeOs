import { socialReply } from '../src/ai/assistant-conversation';
import { KobeAgentService } from '../src/ai/agent.service';

describe('Ask Kobe conversational replies', () => {
  it.each([
    ['Hello, Kobe!', 'Hi! What can I help you with?'],
    ['  HABARI Kobe? ', 'Habari! Nikusaidie nini leo?'],
    ['Hujambo?', 'Sijambo! Nikusaidie nini leo?'],
    ['Thank you!', 'You’re welcome!'],
    ['Asante sana.', 'Karibu!'],
  ])('responds naturally to %s', async (message, expected) => {
    // No model, retrieval or tool dependencies: invoking one would fail this test.
    const agent: KobeAgentService = Object.create(KobeAgentService.prototype);
    const token = jest.fn();
    expect(await agent.run('synthetic-test-owner', message, [], 'quality', token))
      .toEqual({ reply: expected, citations: [], needsVerification: false, pendingAction: null });
    expect(token).toHaveBeenCalledTimes(1);
    expect(token).toHaveBeenCalledWith(expected);
  });

  it.each([
    'Hi, what are sales today?', 'Hello! Check stock', 'Asante, angalia mauzo ya leo',
    'Thanks, but that number is wrong', 'The second one', 'Hiyo ya pili', 'Yes', 'Can you help?',
  ])('keeps %s on the normal grounded/contextual route', message => {
    expect(socialReply(message)).toBeNull();
  });
});
