import type { SendEmailJob } from '@booknearbuy/shared';
import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { Mailer } from '../src/notify/mailer.js';
import { NotifyProcessor } from '../src/notify/notify.processor.js';

const job = (name: string, data: unknown) => ({ name, data, id: '1' }) as unknown as Job;

describe('NotifyProcessor', () => {
  const sent: SendEmailJob[] = [];
  const mailer: Mailer = { send: async (email) => void sent.push(email) };
  const processor = new NotifyProcessor(mailer);

  it('sends a queued email', async () => {
    await processor.process(
      job('send-email', { to: 'meera@example.com', subject: 'Confirm your email', text: 'Link' }),
    );
    expect(sent).toEqual([
      { to: 'meera@example.com', subject: 'Confirm your email', text: 'Link' },
    ]);
  });

  it('refuses a job with a bad address or an unknown name, so it lands in failed jobs', async () => {
    await expect(
      processor.process(job('send-email', { to: 'nope', subject: 's', text: 't' })),
    ).rejects.toThrow();
    await expect(processor.process(job('send-sms', {}))).rejects.toThrow(/Unknown/);
  });

  it('passes on a mail server error, so BullMQ retries the job', async () => {
    const failing = new NotifyProcessor({
      send: async () => Promise.reject(new Error('SMTP down')),
    });
    await expect(
      failing.process(job('send-email', { to: 'a@example.com', subject: 's', text: 't' })),
    ).rejects.toThrow('SMTP down');
  });
});
