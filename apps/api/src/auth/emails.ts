import type { SendEmailJob } from '@booknearbuy/shared';

/** Plain-text emails: they read well everywhere and are easy to check in tests. */
const greeting = (name: string | null) => (name ? `Hello ${name},` : 'Hello,');
const sign = '\n\nBookNearBuy\nBooks for children aged 6 to 14, from the nearest shelf.';

export function verifyEmail(to: string, name: string | null, link: string): SendEmailJob {
  return {
    to,
    subject: 'Confirm your email for BookNearBuy',
    text:
      `${greeting(name)}\n\nPlease confirm this is your email address by opening this link:\n\n${link}\n\n` +
      `The link works once and for 24 hours. If you did not create an account, you can ignore this email.` +
      sign,
  };
}

export function alreadyRegistered(
  to: string,
  name: string | null,
  loginLink: string,
  resetLink: string,
): SendEmailJob {
  return {
    to,
    subject: 'You already have a BookNearBuy account',
    text:
      `${greeting(name)}\n\nSomeone, probably you, tried to create a BookNearBuy account with this email address. ` +
      `You already have one.\n\nSign in: ${loginLink}\nForgot your password? ${resetLink}\n\n` +
      `If it was not you, nothing has changed and you can ignore this email.` +
      sign,
  };
}

export function resetPassword(to: string, name: string | null, link: string): SendEmailJob {
  return {
    to,
    subject: 'Set a new password for BookNearBuy',
    text:
      `${greeting(name)}\n\nTo set a new password, open this link:\n\n${link}\n\n` +
      `It works once and for 30 minutes. Setting a new password signs you out on every device. ` +
      `If you did not ask for this, ignore this email: your password stays the same.` +
      sign,
  };
}

export function passwordChanged(to: string, name: string | null): SendEmailJob {
  return {
    to,
    subject: 'Your BookNearBuy password was changed',
    text:
      `${greeting(name)}\n\nYour password was just changed and you were signed out on every device. ` +
      `If this was not you, reset your password straight away and write to us.` +
      sign,
  };
}

export function accountDeleted(to: string, name: string | null): SendEmailJob {
  return {
    to,
    subject: 'Your BookNearBuy account is deleted',
    text:
      `${greeting(name)}\n\nYour account has been deleted, together with your children's profiles and ` +
      `everything else we kept. This is the last email we will send you.` +
      sign,
  };
}
